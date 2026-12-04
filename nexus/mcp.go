package nexus

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"scrmux/consts"
)

const (
	captureTimeout  = 10 * time.Second
	maxCaptureBytes = 32 << 20
)

// encode2jpeg decodes a GOP (starting with a keyframe) with ffmpeg and returns the last frame as JPEG.
func (v *ViewSession) encode2jpeg(gop [][]byte) ([]byte, error) {
	if len(gop) == 0 {
		return nil, errors.New("no keyframe received yet")
	}
	var format string
	switch strings.ToLower(v.ConnectionConfig.VideoCodec) {
	case consts.CODEC_TYPE_H264:
		format = "h264"
	case consts.CODEC_TYPE_H265:
		format = "hevc"
	case consts.CODEC_TYPE_AV1:
		format = "obu"
	default:
		return nil, errors.New("unsupported video codec: " + v.ConnectionConfig.VideoCodec)
	}
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		return nil, errors.New("ffmpeg not found")
	}
	dir, err := os.MkdirTemp("", "scrmux-capture-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "frame.jpg")

	ctx, cancel := context.WithTimeout(context.Background(), captureTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-loglevel", "error",
		"-f", format, "-i", "pipe:0", "-an",
		"-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
		"-c:v", "mjpeg", "-q:v", "10",
		"-f", "image2", "-update", "1", out)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	cmd.Stdin = &gopReader{frames: gop}
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg decode failed: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	jpg, err := os.ReadFile(out)
	if err != nil || len(jpg) == 0 {
		return nil, errors.New("ffmpeg produced no frame")
	}
	return jpg, nil
}

type gopReader struct {
	frames [][]byte
}

func (r *gopReader) Read(p []byte) (int, error) {
	for len(r.frames) > 0 {
		if len(r.frames[0]) == 0 {
			r.frames = r.frames[1:]
			continue
		}
		n := copy(p, r.frames[0])
		r.frames[0] = r.frames[0][n:]
		return n, nil
	}
	return 0, io.EOF
}

type captureResult struct {
	jpeg []byte
	err  error
}

// Capture decodes the latest frame of the stream and returns it as JPEG.
func (v *ViewSession) Capture() ([]byte, error) {
	resp := make(chan captureResult, 1)
	select {
	case v.captureRequest <- resp:
	case <-v.done:
		return nil, errors.New("session closed")
	case <-time.After(captureTimeout):
		return nil, errors.New("capture request timed out")
	}
	select {
	case r := <-resp:
		return r.jpeg, r.err
	case <-v.done:
		return nil, errors.New("session closed")
	case <-time.After(captureTimeout * 2):
		return nil, errors.New("capture timed out")
	}
}

func (v *ViewSession) PushingAVMMCP() {
	if !v.isMCP {
		log.Printf("[nexus] ViewSession %s is not MCP, skipping PushingAVMMCP", v.SessionID)
		return
	}
	if v.cacheVideoCh == nil || v.cacheAudioCh == nil || v.cacheMsgCh == nil {
		log.Printf("[nexus] PushPacket: videoCh or audioCh is nil, reject to pushing")
		return
	}
	if v.Permission&PERMISSION_READ == 0 {
		log.Printf("[nexus] ViewSession %s does not have read permission, cannot push AV", v.SessionID)
		return
	}
	log.Println("[nexus] ViewSession PushingAVBox started, sessionID:", v.SessionID, "protocol: MCP")

	var gop [][]byte
	gopSize := 0
	for {
		select {
		case <-v.done:
			log.Printf("[nexus] ViewSession %s done, exiting PushingAVMMCP goroutine", v.SessionID)
			return
		case resp := <-v.captureRequest:
			frames := make([][]byte, len(gop))
			copy(frames, gop)
			go func() {
				jpg, err := v.encode2jpeg(frames)
				resp <- captureResult{jpg, err}
			}()
		case box := <-v.cacheVideoCh:
			isKey := box.IsKeyFrame || isAnnexBKeyFrame(box.Data, v.ConnectionConfig.VideoCodec)
			if isKey {
				gop, gopSize = gop[:0:0], 0
				// log.Printf("[nexus] ViewSession %s found keyframe, starting new GOP", v.SessionID)
			}
			if len(gop) == 0 && !isKey {
				continue
			}
			if gopSize+len(box.Data) > maxCaptureBytes {
				// Too large to keep decodable; wait for the next keyframe.
				gop, gopSize = nil, 0
				continue
			}
			// Drivers hand out slices of a reused ring buffer; retain a private copy.
			gop = append(gop, append([]byte(nil), box.Data...))
			gopSize += len(box.Data)
		case <-v.cacheAudioCh:
		case <-v.cacheMsgCh:
		}
	}
}

// isAnnexBKeyFrame scans Annex-B start codes for an IDR/IRAP NAL unit.
func isAnnexBKeyFrame(data []byte, codec string) bool {
	codec = strings.ToLower(codec)
	for i := 0; i+3 < len(data); i++ {
		if data[i] != 0 || data[i+1] != 0 || data[i+2] != 1 {
			continue
		}
		b := data[i+3]
		switch codec {
		case consts.CODEC_TYPE_H264:
			if b&0x1f == 5 {
				return true
			}
		case consts.CODEC_TYPE_H265:
			if t := (b >> 1) & 0x3f; t >= 16 && t <= 21 {
				return true
			}
		}
		i += 2
	}
	return false
}
