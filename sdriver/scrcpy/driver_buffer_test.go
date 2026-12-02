package scrcpy

import (
	"bytes"
	"encoding/binary"
	"net"
	"scrmux/consts"
	"scrmux/sdriver"
	"sync"
	"testing"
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
