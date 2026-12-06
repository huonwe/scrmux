package nexus

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os/exec"
	"strings"
	"time"

	"scrmux/consts"
)

const (
	captureTimeout  = 10 * time.Second
	maxCaptureBytes = 16 << 20
)


// encode2jpeg 纯内存版（无需 os.MkdirTemp 和 os.ReadFile）
func (v *ViewSession) encode2jpeg(gop [][]byte) ([]byte, error) {
	if len(gop) == 0 {
		return nil, errors.New("no keyframe received yet")
	}
	codec := strings.ToLower(v.ConnectionConfig.VideoCodec)
	var format string
	switch codec {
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

	scaleFilter := "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
	vf := scaleFilter
	if format == "h264" || format == "hevc" {
		if picCount := countAnnexBPictures(gop, codec); picCount > 0 {
			vf = fmt.Sprintf("select='eq(n\\,%d)',%s", picCount-1, scaleFilter)
		}
	}

	args := []string{
		"-hide_banner", "-loglevel", "error",
		"-threads", "2",
		"-f", format, "-i", "pipe:0", "-an",
		"-vf", vf,
		"-frames:v", "1",
		"-c:v", "mjpeg", "-q:v", "10",
		"-f", "mjpeg", "pipe:1", // 直接输出到 stdout 内存缓冲区
	}

	ctx, cancel := context.WithTimeout(context.Background(), captureTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Stdin = &gopReader{frames: gop}
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg decode failed: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	if stdout.Len() == 0 {
		return nil, errors.New("ffmpeg produced no frame")
	}
	return stdout.Bytes(), nil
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
	log.Println("[nexus] ViewSession PushingAVBox started, sessionID:", v.SessionID, "protocol: MCP, codec:", v.ConnectionConfig.VideoCodec)

	var (
		gop             [][]byte
		gopSize         int
		cachedVPS       []byte
		cachedSPS       []byte
		cachedPPS       []byte
		pendingCaptures []chan captureResult
		captureDone     = make(chan captureResult, 1)
	)
	codec := strings.ToLower(v.ConnectionConfig.VideoCodec)
	isAnnexBCodec := codec == consts.CODEC_TYPE_H264 || codec == consts.CODEC_TYPE_H265

	for {
		select {
		case <-v.done:
			log.Printf("[nexus] ViewSession %s done, exiting PushingAVMMCP goroutine", v.SessionID)
			return

		case resp := <-v.captureRequest:
			pendingCaptures = append(pendingCaptures, resp)
			if len(pendingCaptures) == 1 {
				frames := make([][]byte, len(gop))
				copy(frames, gop)
				go func() {
					jpg, err := v.encode2jpeg(frames)
					captureDone <- captureResult{jpg, err}
				}()
			}

		case res := <-captureDone:
			for _, ch := range pendingCaptures {
				ch <- res
			}
			pendingCaptures = nil

		case box := <-v.cacheVideoCh:
			var isKey bool
			if isAnnexBCodec {
				info := inspectAnnexBPacket(box.Data, codec)
				if len(info.vps) > 0 {
					cachedVPS = append([]byte(nil), info.vps...)
				}
				if len(info.sps) > 0 {
					cachedSPS = append([]byte(nil), info.sps...)
				}
				if len(info.pps) > 0 {
					cachedPPS = append([]byte(nil), info.pps...)
				}

				hasParamSet := info.hasVPS || info.hasSPS || info.hasPPS
				if !info.hasIDR && hasParamSet {
					// 纯 VPS/SPS/PPS 参数集包：仅更新缓存，绝不清空已有的 GOP（防止后续 IDR 包再次清空它）
					continue
				}
				isKey = info.hasIDR || box.IsKeyFrame

				if isKey {
					gop, gopSize = gop[:0:0], 0
					if codec == consts.CODEC_TYPE_H265 && !info.hasVPS && len(cachedVPS) > 0 {
						gop = append(gop, cachedVPS)
						gopSize += len(cachedVPS)
					}
					if !info.hasSPS && len(cachedSPS) > 0 {
						gop = append(gop, cachedSPS)
						gopSize += len(cachedSPS)
					}
					if !info.hasPPS && len(cachedPPS) > 0 {
						gop = append(gop, cachedPPS)
						gopSize += len(cachedPPS)
					}
				}
			} else {
				isKey = box.IsKeyFrame
				if isKey {
					gop, gopSize = gop[:0:0], 0
				}
			}

			if len(gop) == 0 && !isKey {
				continue
			}
			if gopSize+len(box.Data) > maxCaptureBytes {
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

type annexBPacketInfo struct {
	hasIDR bool
	hasVPS bool
	hasSPS bool
	hasPPS bool
	vps    []byte
	sps    []byte
	pps    []byte
}

// inspectAnnexBPacket scans Annex-B NAL units for H.264/H.265 IDR frames and parameter sets.
func inspectAnnexBPacket(data []byte, codec string) (info annexBPacketInfo) {
	type nalSpan struct {
		scStart int
		hdrIdx  int
	}
	var spans []nalSpan
	for i := 0; i+3 < len(data); i++ {
		if data[i] == 0 && data[i+1] == 0 && data[i+2] == 1 {
			scStart := i
			if i > 0 && data[i-1] == 0 {
				scStart = i - 1
			}
			spans = append(spans, nalSpan{scStart: scStart, hdrIdx: i + 3})
			i += 2
		}
	}
	for idx, sp := range spans {
		end := len(data)
		if idx+1 < len(spans) {
			end = spans[idx+1].scStart
		}
		b := data[sp.hdrIdx]
		switch codec {
		case consts.CODEC_TYPE_H264:
			switch b & 0x1f {
			case 5:
				info.hasIDR = true
			case 7:
				info.hasSPS = true
				info.sps = data[sp.scStart:end]
			case 8:
				info.hasPPS = true
				info.pps = data[sp.scStart:end]
			}
		case consts.CODEC_TYPE_H265:
			t := (b >> 1) & 0x3f
			switch {
			case t >= 16 && t <= 21:
				info.hasIDR = true
			case t == 32:
				info.hasVPS = true
				info.vps = data[sp.scStart:end]
			case t == 33:
				info.hasSPS = true
				info.sps = data[sp.scStart:end]
			case t == 34:
				info.hasPPS = true
				info.pps = data[sp.scStart:end]
			}
		}
	}
	return info
}

// countAnnexBPictures counts actual decoded pictures in an H.264 or H.265 Annex-B GOP.
func countAnnexBPictures(gop [][]byte, codec string) int {
	count := 0
	for _, pkt := range gop {
		for i := 0; i+4 < len(pkt); i++ {
			if pkt[i] != 0 || pkt[i+1] != 0 || pkt[i+2] != 1 {
				continue
			}
			b := pkt[i+3]
			switch codec {
			case consts.CODEC_TYPE_H264:
				nalType := b & 0x1f
				// VCL slice (1..5), MSB of next byte == 1 -> first_mb_in_slice == 0
				if nalType >= 1 && nalType <= 5 && (pkt[i+4]&0x80) != 0 {
					count++
				}
			case consts.CODEC_TYPE_H265:
				nalType := (b >> 1) & 0x3f
				// VCL slice (0..31), MSB of 2nd byte after 2-byte NAL header == 1 -> first_slice_segment_in_pic_flag == 1
				if nalType <= 31 && i+5 < len(pkt) && (pkt[i+5]&0x80) != 0 {
					count++
				}
			}
			i += 2
		}
	}
	return count
}

