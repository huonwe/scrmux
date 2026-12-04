package scrcpy

import (
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"scrmux/sdriver"
)

func TestConfigureAudioWithoutFFmpeg(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	d := &ScrcpyDriver{MsgChan: make(chan sdriver.Event, 1)}
	config := map[string]string{"audio": "true"}
	if err := d.configureAudio(config, false); err != nil {
		t.Fatal(err)
	}
	if config["audio"] != "false" || d.audioTranscoderPath != "" || len(d.MsgChan) != 1 {
		t.Fatalf("config = %v, path = %q, messages = %d", config, d.audioTranscoderPath, len(d.MsgChan))
	}
	config["audio"] = "true"
	if err := d.configureAudio(config, true); err != nil || config["audio_codec"] != "opus" || config["audio"] != "true" {
		t.Fatalf("Opus should not need ffmpeg: config = %v, error = %v", config, err)
	}
}

func TestConfigureAudioWithFFmpeg(t *testing.T) {
	dir := t.TempDir()
	name := "ffmpeg"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("test"), 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	d := &ScrcpyDriver{MsgChan: make(chan sdriver.Event, 1)}
	config := map[string]string{"audio": "true", "audio_codec": "opus"}
	if err := d.configureAudio(config, false); err != nil {
		t.Fatal(err)
	}
	if d.audioTranscoderPath != path || config["audio"] != "true" || config["audio_codec"] != "opus" {
		t.Fatalf("config = %v, path = %q", config, d.audioTranscoderPath)
	}
}

func TestAACADTSHeader(t *testing.T) {
	header, err := aacADTSHeader([]byte{0x11, 0x90}, 100)
	if err != nil || header != [7]byte{0xff, 0xf1, 0x4c, 0x80, 0x0d, 0x7f, 0xfc} {
		t.Fatalf("ADTS header = %x, error = %v", header, err)
	}
	for _, config := range [][]byte{nil, {0x11}, {0x29, 0x90}, {0x12, 0x10}, {0x11, 0x88}, {0x11, 0x94}} {
		if _, err := aacADTSHeader(config, 100); err == nil {
			t.Errorf("config %x should be rejected", config)
		}
	}
	for _, size := range []int{0, maxAACPacketSize + 1} {
		if _, err := aacADTSHeader([]byte{0x11, 0x90}, size); err == nil {
			t.Errorf("packet size %d should be rejected", size)
		}
	}
}

func TestAudioTimelineDiscontinuity(t *testing.T) {
	var timeline audioTimeline
	timeline.add(1_000_000)
	timeline.add(2_000_000)
	for _, want := range []uint64{1_000_000, 1_020_000, 2_018_666} {
		got, err := timeline.next()
		if err != nil || got != want {
			t.Fatalf("timestamp = %d, error = %v, want %d", got, err, want)
		}
	}
}

func TestAACFrameErrors(t *testing.T) {
	frame := func(config bool, payload []byte) []byte {
		var header [12]byte
		if config {
			header[0] = 0x40
		}
		binary.BigEndian.PutUint32(header[8:], uint32(len(payload)))
		return append(header[:], payload...)
	}
	for _, tc := range []struct {
		name string
		data []byte
		want string
	}{
		{"missing config", frame(false, []byte{1}), "before AudioSpecificConfig"},
		{"invalid config", frame(true, []byte{1}), "short AAC"},
		{"changed config", append(frame(true, []byte{0x11, 0x90}), frame(true, []byte{0x11, 0x90, 0})...), "configuration changed"},
		{"truncated payload", frame(false, []byte{1})[:12], "read AAC frame"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client, server := net.Pipe()
			defer client.Close()
			go func() { _, _ = server.Write(tc.data); server.Close() }()
			d := &ScrcpyDriver{audioConn: client}
			err := d.writeAACFrames(io.Discard, &audioTimeline{})
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want %q", err, tc.want)
			}
		})
	}
}

func TestOggPacketReader(t *testing.T) {
	page := func(flags byte, laces []byte, payload []byte) []byte {
		h := make([]byte, 27)
		copy(h, "OggS")
		h[5], h[26] = flags, byte(len(laces))
		return append(append(h, laces...), payload...)
	}
	first := page(0, []byte{255}, bytes.Repeat([]byte{7}, 255))
	second := page(1, []byte{1, 2}, []byte{7, 8, 9})
	reader := oggPacketReader{reader: bytes.NewReader(append(first, second...))}
	packet, err := reader.next()
	if err != nil || !bytes.Equal(packet, bytes.Repeat([]byte{7}, 256)) {
		t.Fatalf("continued packet: %x, %v", packet, err)
	}
	packet, err = reader.next()
	if err != nil || !bytes.Equal(packet, []byte{8, 9}) {
		t.Fatalf("second packet: %x, %v", packet, err)
	}
	reader = oggPacketReader{reader: bytes.NewReader(first)}
	if _, err := reader.next(); err != io.ErrUnexpectedEOF {
		t.Fatalf("truncated continued packet: %v", err)
	}
	reader = oggPacketReader{reader: bytes.NewReader(page(1, []byte{1}, []byte{1}))}
	if _, err := reader.next(); err == nil {
		t.Fatal("unexpected continuation should fail")
	}
}

func TestAACToOpusFFmpegStreaming(t *testing.T) {
	ffmpeg := os.Getenv("SCRMUX_TEST_FFMPEG")
	if ffmpeg == "" {
		var err error
		ffmpeg, err = exec.LookPath("ffmpeg")
		if err != nil {
			t.Skip("ffmpeg not installed")
		}
	}
	generate := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi",
		"-i", "sine=frequency=1000:sample_rate=48000:duration=4", "-ac", "2",
		"-c:a", "aac", "-b:a", "128k", "-f", "adts", "pipe:1")
	adts, err := generate.Output()
	if err != nil {
		t.Fatalf("generate AAC: %v", err)
	}
	var frames [][]byte
	for len(adts) > 0 {
		if len(adts) < 7 || adts[0] != 0xff || adts[1]&0xf6 != 0xf0 {
			t.Fatal("invalid generated ADTS")
		}
		size := int(adts[3]&3)<<11 | int(adts[4])<<3 | int(adts[5]>>5)
		if size < 7 || size > len(adts) {
			t.Fatal("invalid generated ADTS frame size")
		}
		frames = append(frames, append([]byte(nil), adts[7:size]...))
		adts = adts[size:]
	}
	ctx, cancel := context.WithCancel(context.Background())
	client, server := net.Pipe()
	d := &ScrcpyDriver{
		ctx: ctx, audioConn: client, audioTranscoderPath: ffmpeg,
		AudioChan: make(chan sdriver.AVBox, 256), MsgChan: make(chan sdriver.Event, 10),
	}
	if err := d.startAACTranscoder(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); client.Close(); server.Close(); <-d.audioTranscoderDone })
	sent := atomic.Int32{}
	writeDone := make(chan error, 1)
	go func() {
		writeFrame := func(config bool, pts uint64, payload []byte) error {
			var header [12]byte
			binary.BigEndian.PutUint64(header[:8], pts)
			if config {
				header[0] |= 0x40
			}
			binary.BigEndian.PutUint32(header[8:], uint32(len(payload)))
			if _, err := server.Write(header[:]); err != nil {
				return err
			}
			_, err := server.Write(payload)
			return err
		}
		if err := writeFrame(true, 0, []byte{0x11, 0x90}); err != nil {
			writeDone <- err
			return
		}
		for i, frame := range frames {
			if err := writeFrame(false, 1_000_000+uint64(i)*1024*1_000_000/48000, frame); err != nil {
				writeDone <- err
				return
			}
			sent.Add(1)
			time.Sleep(21 * time.Millisecond)
		}
		writeDone <- nil
	}()
	var packets [][]byte
	var lastPTS uint64
	timeout := time.After(4 * time.Second)
	for len(packets) < 10 {
		select {
		case box := <-d.AudioChan:
			if len(packets) == 0 {
				t.Logf("first Opus packet after %d AAC frames", sent.Load())
			}
			if len(box.Data) == 0 || (lastPTS != 0 && (box.PTS < lastPTS+19999 || box.PTS > lastPTS+20001)) {
				t.Fatalf("invalid Opus packet or timestamp: %+v", box)
			}
			lastPTS = box.PTS
			packets = append(packets, box.Data)
		case err := <-writeDone:
			if err != nil {
				t.Fatalf("write AAC: %v", err)
			}
			t.Fatal("ffmpeg did not output Opus before AAC input ended")
		case <-timeout:
			t.Fatalf("timed out waiting for live Opus; sent %d AAC frames", sent.Load())
		}
	}

	// Remux the actual packets into Ogg and verify that FFmpeg decodes them.
	ogg := makeTestOpusOgg(packets)
	decode := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "ogg", "-i", "pipe:0", "-f", "s16le", "pipe:1")
	decode.Stdin = bytes.NewReader(ogg)
	pcm, err := decode.Output()
	if err != nil || len(pcm) < 960*2*2*len(packets) {
		t.Fatalf("decode transcoded Opus: %v, PCM bytes=%d", err, len(pcm))
	}
	if bytes.Count(pcm, []byte{0}) == len(pcm) {
		t.Fatal("decoded audio is silent")
	}
}

func makeTestOpusOgg(packets [][]byte) []byte {
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8], head[9] = 1, 2
	binary.LittleEndian.PutUint32(head[12:16], 48000)
	tags := append([]byte("OpusTags"), make([]byte, 8)...)
	all := append([][]byte{head, tags}, packets...)
	var output []byte
	for i, packet := range all {
		segments := make([]byte, 0, len(packet)/255+1)
		for remaining := len(packet); ; remaining -= 255 {
			if remaining < 255 {
				segments = append(segments, byte(remaining))
				break
			}
			segments = append(segments, 255)
		}
		page := make([]byte, 27+len(segments)+len(packet))
		copy(page, "OggS")
		if i == 0 {
			page[5] = 2
		} else if i == len(all)-1 {
			page[5] = 4
		}
		if i >= 2 {
			binary.LittleEndian.PutUint64(page[6:14], uint64(i-1)*960)
		}
		binary.LittleEndian.PutUint32(page[14:18], 1)
		binary.LittleEndian.PutUint32(page[18:22], uint32(i))
		page[26] = byte(len(segments))
		copy(page[27:], segments)
		copy(page[27+len(segments):], packet)
		var crc uint32
		for _, b := range page {
			crc ^= uint32(b) << 24
			for j := 0; j < 8; j++ {
				if crc&0x80000000 != 0 {
					crc = crc<<1 ^ 0x04c11db7
				} else {
					crc <<= 1
				}
			}
		}
		binary.LittleEndian.PutUint32(page[22:26], crc)
		output = append(output, page...)
	}
	return output
}
