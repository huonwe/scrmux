package scrcpy

import (
	"bytes"
	"encoding/binary"
	"net"
	"scrmux/consts"
	"scrmux/sdriver"
	"sync"
	"testing"
	"time"
)

func TestParseVideoBitrate(t *testing.T) {
	for _, tc := range []struct {
		input string
		want  int
	}{
		{"1", 1_000_000},
		{"8", 8_000_000},
		{"58.2", 58_200_000},
		{"1.0000006", 1_000_001},
		{"100", 100_000_000},
		{"8M", 8_000_000},
		{"1500K", 1_500_000},
	} {
		got, err := parseVideoBitrate(tc.input)
		if err != nil || got != tc.want {
			t.Errorf("parseVideoBitrate(%q) = %d, %v; want %d", tc.input, got, err, tc.want)
		}
	}
	for _, input := range []string{"NaN", "Inf", "invalid", "9223372036854775807"} {
		if _, err := parseVideoBitrate(input); err == nil {
			t.Errorf("parseVideoBitrate(%q) should fail", input)
		}
	}
}

func TestUpdateBitrate(t *testing.T) {
	var d ScrcpyDriver
	for _, tt := range []struct {
		bitrate int
		size    int
	}{
		{1, 8 * 1024 * 1024},
		{4_000_000, 8 * 1024 * 1024},
		{8 * 1024 * 1024 * 4, 8 * 1024 * 1024},
		{8*1024*1024*4 + 1, 8*1024*1024 + 1},
		{40_000_000, 10_000_000},
		{int(^uint(0) >> 1), 64 * 1024 * 1024},
	} {
		if err := d.UpdateBitrate(tt.bitrate); err != nil {
			t.Fatal(err)
		}
		if got := d.videoBuffer.Load().size; got != tt.size {
			t.Errorf("bitrate %d: size = %d, want %d", tt.bitrate, got, tt.size)
		}
	}

	previous := d.videoBuffer.Load()
	for _, bitrate := range []int{0, -1} {
		if err := d.UpdateBitrate(bitrate); err == nil {
			t.Errorf("bitrate %d: expected an error", bitrate)
		}
		if d.videoBuffer.Load() != previous {
			t.Errorf("bitrate %d: buffer changed on error", bitrate)
		}
	}
}

func TestVideoBufferResizePreservesPreviousData(t *testing.T) {
	var d ScrcpyDriver
	if err := d.UpdateBitrate(40); err != nil {
		t.Fatal(err)
	}
	old := d.videoBuffer.Load().buffer.Get(5)
	copy(old, "frame")
	if err := d.UpdateBitrate(80); err != nil {
		t.Fatal(err)
	}
	copy(d.videoBuffer.Load().buffer.Get(5), "other")
	if string(old) != "frame" {
		t.Fatalf("previous buffer data changed: %q", old)
	}
}

func TestVideoFrameLargerThanBuffer(t *testing.T) {
	reader, writer := net.Pipe()
	d := &ScrcpyDriver{
		videoConn: reader,
		VideoChan: make(chan sdriver.AVBox, 2),
		mediaMeta: sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_H264},
	}
	if err := d.UpdateBitrate(4); err != nil {
		t.Fatal(err)
	}
	finished := make(chan struct{})
	go func() {
		d.convertVideoFrame()
		close(finished)
	}()

	frame := make([]byte, 8*1024*1024+1)
	copy(frame, []byte{0, 0, 0, 1, 0x41})
	var header [12]byte
	binary.BigEndian.PutUint32(header[8:], uint32(len(frame)))
	if _, err := writer.Write(header[:]); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write(frame); err != nil {
		t.Fatal(err)
	}
	box := <-d.VideoChan
	if !bytes.Equal(box.Data, frame) {
		t.Fatal("oversized frame differs from input")
	}
	writer.Close()
	<-finished
}

func TestAV1VideoFrames(t *testing.T) {
	reader, writer := net.Pipe()
	d := &ScrcpyDriver{
		videoConn: reader,
		VideoChan: make(chan sdriver.AVBox, 8),
		MsgChan:   make(chan sdriver.Event, 2),
		mediaMeta: sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_AV1},
	}
	if err := d.UpdateBitrate(4); err != nil {
		t.Fatal(err)
	}
	finished := make(chan struct{})
	go func() { d.convertVideoFrame(); close(finished) }()
	t.Cleanup(func() { writer.Close(); reader.Close(); <-finished })
	send := func(flags byte, pts uint64, payload []byte) {
		t.Helper()
		var header [12]byte
		binary.BigEndian.PutUint64(header[:8], pts)
		header[0] |= flags
		binary.BigEndian.PutUint32(header[8:], uint32(len(payload)))
		if _, err := writer.Write(header[:]); err != nil {
			t.Fatal(err)
		}
		if len(payload) > 0 {
			if _, err := writer.Write(payload); err != nil {
				t.Fatal(err)
			}
		}
	}
	check := func(want []byte, pts uint64, key bool) {
		t.Helper()
		select {
		case box := <-d.VideoChan:
			if !bytes.Equal(box.Data, want) || box.PTS != pts || box.IsKeyFrame != key || box.NoDuration {
				t.Fatalf("got %+v (%x), want %x pts=%d key=%v", box, box.Data, want, pts, key)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for AV1 frame")
		}
	}

	// Config contains a temporal delimiter followed by a sequence header.
	send(0x40, 0, []byte{0x12, 0, 0x0a, 1, 0x11})
	send(0x20, 1, []byte{0x12, 0, 0x32, 1, 0x21})
	check([]byte{0x12, 0, 0x0a, 1, 0x11, 0x32, 1, 0x21}, 1, true)
	send(0, 2, []byte{0x32, 1, 0x22})
	check([]byte{0x32, 1, 0x22}, 2, false)
	send(0x20, 3, []byte{0x0a, 1, 0x11, 0x32, 1, 0x23})
	check([]byte{0x0a, 1, 0x11, 0x32, 1, 0x23}, 3, true)
	send(0x20, 4, []byte{0x32, 1, 0x24})
	check([]byte{0x0a, 1, 0x11, 0x32, 1, 0x24}, 4, true)

	// A new capture session must not reuse the previous sequence header.
	var session [12]byte
	session[0] = 0x80
	binary.BigEndian.PutUint32(session[4:8], 640)
	binary.BigEndian.PutUint32(session[8:12], 480)
	if _, err := writer.Write(session[:]); err != nil {
		t.Fatal(err)
	}
	send(0x20, 5, []byte{0x32, 1, 0x25})
	// A size-less sequence header in config is made size-delimited before merging.
	send(0x40, 0, []byte{0x08, 0x44})
	send(0x20, 6, []byte{0x32, 1, 0x26})
	check([]byte{0x0a, 1, 0x44, 0x32, 1, 0x26}, 6, true)
	send(0x20, 7, []byte{0x0a, 1, 0x45, 0x32, 1, 0x27})
	check([]byte{0x0a, 1, 0x45, 0x32, 1, 0x27}, 7, true)
	send(0x20, 8, []byte{0x32, 1, 0x28})
	check([]byte{0x0a, 1, 0x45, 0x32, 1, 0x28}, 8, true)
}

func TestAV1SequenceFromKeyframeAndBadPackets(t *testing.T) {
	reader, writer := net.Pipe()
	d := &ScrcpyDriver{
		videoConn: reader,
		VideoChan: make(chan sdriver.AVBox, 4),
		mediaMeta: sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_AV1},
	}
	if err := d.UpdateBitrate(4); err != nil {
		t.Fatal(err)
	}
	finished := make(chan struct{})
	go func() { d.convertVideoFrame(); close(finished) }()
	t.Cleanup(func() { writer.Close(); reader.Close(); <-finished })
	send := func(flags byte, payload []byte) {
		t.Helper()
		var header [12]byte
		header[0] = flags
		binary.BigEndian.PutUint32(header[8:], uint32(len(payload)))
		if _, err := writer.Write(header[:]); err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write(payload); err != nil {
			t.Fatal(err)
		}
	}
	send(0x40, []byte{0x0a, 2, 1}) // Truncated OBU.
	send(0x20, []byte{0x32, 2, 1})
	send(0x20, []byte{0x0a, 1, 0x33, 0x32, 1, 0x55})
	send(0x20, []byte{0x32, 1, 0x66})
	for _, want := range [][]byte{
		{0x0a, 1, 0x33, 0x32, 1, 0x55},
		{0x0a, 1, 0x33, 0x32, 1, 0x66},
	} {
		select {
		case box := <-d.VideoChan:
			if !box.IsKeyFrame || !bytes.Equal(box.Data, want) {
				t.Fatalf("got AV1 frame %x key=%v, want %x", box.Data, box.IsKeyFrame, want)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for AV1 frame")
		}
	}
}

func TestReadAV1CodecID(t *testing.T) {
	reader, writer := net.Pipe()
	defer reader.Close()
	defer writer.Close()
	go func() { _, _ = writer.Write([]byte{0, 'a', 'v', '1'}) }()
	if got := readCodecID(reader); got != consts.CODEC_TYPE_AV1 {
		t.Fatalf("AV1 codec ID = %q", got)
	}
}

func TestAV1RequestIDRUsesFreshFrame(t *testing.T) {
	reader, writer := net.Pipe()
	defer reader.Close()
	defer writer.Close()
	d := &ScrcpyDriver{
		controlConn: writer,
		VideoChan:   make(chan sdriver.AVBox, 1),
		mediaMeta:   sdriver.MediaMeta{VideoCodec: consts.CODEC_TYPE_AV1},
		LastIDR:     []byte{1},
	}
	for _, first := range []bool{false, true} {
		done := make(chan struct{})
		go func() { d.RequestIDR(first); close(done) }()
		_ = reader.SetReadDeadline(time.Now().Add(3 * time.Second))
		var message [1]byte
		if _, err := reader.Read(message[:]); err != nil || message[0] != TYPE_REQUEST_IDR {
			t.Fatalf("keyframe request = %x, error %v", message, err)
		}
		<-done
	}
	suppressed := make(chan struct{})
	go func() { d.RequestIDR(false); close(suppressed) }()
	select {
	case <-suppressed:
	case <-time.After(3 * time.Second):
		t.Fatal("AV1 keyframe request was not throttled")
	}
	if len(d.VideoChan) != 0 {
		t.Fatal("AV1 requested a stale H.26x cached frame")
	}
}

func TestUpdateBitrateConcurrentWithVideoBufferUse(t *testing.T) {
	var d ScrcpyDriver
	if err := d.UpdateBitrate(4000); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for i := 0; i < 100; i++ {
			d.videoBuffer.Load().buffer.Get(1)[0] = 1
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 5; i++ {
			if err := d.UpdateBitrate(4000 + i); err != nil {
				t.Error(err)
			}
		}
	}()
	wg.Wait()
}
