package scrcpy

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"os/exec"
	"sync"

	"scrmux/sdriver"
)

const (
	aacSamplesPerFrame  = 1024
	opusSamplesPerFrame = 960
	audioSampleRate     = 48000
	maxAACPacketSize    = 8191 - 7
	maxOggPacketSize    = 128 * 1024
)

type audioTimePoint struct {
	sample uint64
	pts    uint64
}

type audioTimeline struct {
	mu     sync.Mutex
	points []audioTimePoint
	input  uint64
	output uint64
}

func (t *audioTimeline) add(pts uint64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.points = append(t.points, audioTimePoint{sample: t.input, pts: pts})
	t.input += aacSamplesPerFrame
}

func (t *audioTimeline) next() (uint64, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.points) == 0 {
		return 0, fmt.Errorf("Opus packet received before AAC audio")
	}
	for len(t.points) > 1 && t.points[1].sample <= t.output {
		t.points = t.points[1:]
	}
	point := t.points[0]
	pts := point.pts + (t.output-point.sample)*1_000_000/audioSampleRate
	t.output += opusSamplesPerFrame
	return pts, nil
}

func aacADTSHeader(config []byte, payloadSize int) ([7]byte, error) {
	var header [7]byte
	if len(config) < 2 {
		return header, fmt.Errorf("short AAC AudioSpecificConfig")
	}
	objectType := config[0] >> 3
	sampleRateIndex := (config[0]&7)<<1 | config[1]>>7
	channels := (config[1] >> 3) & 15
	if objectType != 2 || sampleRateIndex != 3 || channels != 2 || config[1]&4 != 0 {
		return header, fmt.Errorf("unsupported AAC config: object type %d, sample rate index %d, channels %d", objectType, sampleRateIndex, channels)
	}
	if payloadSize <= 0 || payloadSize > maxAACPacketSize {
		return header, fmt.Errorf("invalid AAC packet size %d", payloadSize)
	}
	size := payloadSize + len(header)
	header[0], header[1] = 0xff, 0xf1
	header[2] = (objectType-1)<<6 | sampleRateIndex<<2 | channels>>2
	header[3] = (channels&3)<<6 | byte(size>>11)
	header[4] = byte(size >> 3)
	header[5] = byte(size&7)<<5 | 0x1f
	header[6] = 0xfc
	return header, nil
}

type oggPacketReader struct {
	reader  io.Reader
	pending []byte
	packets [][]byte
}

func (r *oggPacketReader) next() ([]byte, error) {
	for len(r.packets) == 0 {
		var header [27]byte
		if _, err := io.ReadFull(r.reader, header[:]); err != nil {
			if err == io.EOF && len(r.pending) != 0 {
				err = io.ErrUnexpectedEOF
			}
			return nil, err
		}
		if string(header[:4]) != "OggS" || header[4] != 0 || (header[5]&1 != 0) != (len(r.pending) != 0) {
			return nil, fmt.Errorf("invalid Ogg page header")
		}
		segments := make([]byte, int(header[26]))
		if _, err := io.ReadFull(r.reader, segments); err != nil {
			return nil, fmt.Errorf("read Ogg lacing: %w", err)
		}
		for _, size := range segments {
			if len(r.pending)+int(size) > maxOggPacketSize {
				return nil, fmt.Errorf("Ogg packet exceeds %d bytes", maxOggPacketSize)
			}
			start := len(r.pending)
			r.pending = append(r.pending, make([]byte, int(size))...)
			if _, err := io.ReadFull(r.reader, r.pending[start:]); err != nil {
				return nil, fmt.Errorf("read Ogg packet: %w", err)
			}
			if size < 255 {
				r.packets = append(r.packets, r.pending)
				r.pending = nil
			}
		}
	}
	packet := r.packets[0]
	r.packets = r.packets[1:]
	return packet, nil
}

func (sd *ScrcpyDriver) reportAudioError(err error) {
	if sd.ctx.Err() != nil {
		return
	}
	msg := fmt.Sprintf("[scrcpy] AAC to Opus transcoding stopped: %v", err)
	log.Print(msg)
	select {
	case sd.MsgChan <- sdriver.TextMsgEvent{Msg: msg}:
	default:
		log.Print("[scrcpy] audio error notification queue is full")
	}
}

func (sd *ScrcpyDriver) startAACTranscoder() error {
	cmd := exec.CommandContext(sd.ctx, sd.audioTranscoderPath,
		"-hide_banner", "-loglevel", "error",
		"-probesize", "32", "-analyzeduration", "0", "-f", "aac", "-i", "pipe:0",
		"-vn", "-ac", "2", "-ar", "48000", "-c:a", "libopus", "-application", "lowdelay",
		"-frame_duration", "20", "-b:a", "128k", "-flush_packets", "1",
		"-page_duration", "20000", "-f", "ogg", "pipe:1")
	cmd.Stderr = log.Writer()
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return fmt.Errorf("create ffmpeg input: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		stdin.Close()
		return fmt.Errorf("create ffmpeg output: %w", err)
	}
	if err := cmd.Start(); err != nil {
		stdin.Close()
		stdout.Close()
		return fmt.Errorf("start ffmpeg AAC transcoder: %w", err)
	}

	sd.audioTranscoderDone = make(chan struct{})
	timeline := &audioTimeline{}
	inputDone := make(chan struct{})
	go func() {
		defer close(inputDone)
		defer stdin.Close()
		if err := sd.writeAACFrames(stdin, timeline); err != nil {
			sd.reportAudioError(err)
		}
	}()
	go func() {
		defer close(sd.audioTranscoderDone)
		err := sd.readOpusFrames(stdout, timeline)
		if err != nil && err != io.EOF {
			_ = cmd.Process.Kill()
		}
		sd.audioConn.Close()
		stdin.Close()
		<-inputDone
		waitErr := cmd.Wait()
		if err != nil && err != io.EOF {
			sd.reportAudioError(err)
		}
		if waitErr != nil {
			sd.reportAudioError(fmt.Errorf("ffmpeg exited: %w", waitErr))
		} else if err == io.EOF {
			sd.reportAudioError(fmt.Errorf("ffmpeg output ended"))
		}
	}()
	return nil
}

func (sd *ScrcpyDriver) writeAACFrames(w io.Writer, timeline *audioTimeline) error {
	var rawHeader [12]byte
	var config []byte
	for {
		if _, err := io.ReadFull(sd.audioConn, rawHeader[:]); err != nil {
			return fmt.Errorf("read AAC frame header: %w", err)
		}
		var frame ScrcpyFrameHeader
		if err := readScrcpyFrameHeader(rawHeader[:], &frame); err != nil {
			return err
		}
		if frame.Size == 0 || frame.Size > maxAACPacketSize {
			return fmt.Errorf("invalid AAC frame size %d", frame.Size)
		}
		payload := make([]byte, int(frame.Size))
		if _, err := io.ReadFull(sd.audioConn, payload); err != nil {
			return fmt.Errorf("read AAC frame: %w", err)
		}
		if frame.IsConfig {
			if _, err := aacADTSHeader(payload, 1); err != nil {
				return err
			}
			if config != nil && !bytes.Equal(config, payload) {
				return fmt.Errorf("AAC configuration changed during streaming")
			}
			config = payload
			continue
		}
		if config == nil {
			return fmt.Errorf("AAC frame received before AudioSpecificConfig")
		}
		header, err := aacADTSHeader(config, len(payload))
		if err != nil {
			return err
		}
		packet := append(header[:], payload...)
		timeline.add(frame.PTS)
		if _, err := w.Write(packet); err != nil {
			return fmt.Errorf("write AAC to ffmpeg: %w", err)
		}
	}
}

func (sd *ScrcpyDriver) readOpusFrames(r io.Reader, timeline *audioTimeline) error {
	packets := &oggPacketReader{reader: r}
	for i := 0; ; i++ {
		packet, err := packets.next()
		if err != nil {
			if err == io.EOF && i < 2 {
				return fmt.Errorf("ffmpeg output ended before Opus headers")
			}
			return err
		}
		if i == 0 {
			if len(packet) < 19 || string(packet[:8]) != "OpusHead" || packet[9] != 2 || packet[18] != 0 {
				return fmt.Errorf("invalid Opus identification header")
			}
			continue
		}
		if i == 1 {
			if !bytes.HasPrefix(packet, []byte("OpusTags")) {
				return fmt.Errorf("invalid Opus comment header")
			}
			continue
		}
		if len(packet) == 0 {
			return fmt.Errorf("empty Opus packet")
		}
		pts, err := timeline.next()
		if err != nil {
			return err
		}
		select {
		case sd.AudioChan <- sdriver.AVBox{Data: packet, PTS: pts, Type: 1}:
		default:
		}
	}
}
