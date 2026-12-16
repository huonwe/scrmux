package vnc

import (
	"bufio"
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"scrmux/consts"
	"scrmux/sdriver"
	"scrmux/sdriver/comm"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const (
	minVideoBufferSize = 4 * 1024 * 1024
	maxVideoBufferSize = 32 * 1024 * 1024
	maxZlibPacketSize  = 64 * 1024 * 1024
	jellyfinFFmpegPath = "/usr/lib/jellyfin-ffmpeg/ffmpeg"
)

var annexBStartCode = []byte{0x00, 0x00, 0x00, 0x01}

type encoderKind string

const (
	encRKMPP      encoderKind = "rkmpp"
	encIntelQSV   encoderKind = "intel_qsv"
	encIntelVAAPI encoderKind = "intel_vaapi"
	encNvidia     encoderKind = "nvidia_nvenc"
	encAMDAMF     encoderKind = "amd_amf"
	encAMDVAAPI   encoderKind = "amd_vaapi"
	encSoftware   encoderKind = "software"
)

type encoderCandidate struct {
	kind    encoderKind
	name    string
	encoder string
}

func videoBufferSizeForBitrateKbps(bitrate int) int {
	if bitrate <= minVideoBufferSize/250 {
		return minVideoBufferSize
	}
	if bitrate > maxVideoBufferSize/250 {
		return maxVideoBufferSize
	}
	return bitrate * 250
}

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir() && info.Mode()&0111 != 0
}

func hasVAAPIDevice() bool {
	_, err := os.Stat("/dev/dri/renderD128")
	return err == nil
}

func probeFFmpegEncoders(ffmpegPath string) string {
	cmd := exec.Command(ffmpegPath, "-hide_banner", "-encoders")
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return string(out)
}

// resolveEncoderPlan 解析 ffmpeg 路径并构建硬件 -> 软件编码器优先级列表。
func resolveEncoderPlan(videoCodec string) (string, []encoderCandidate, error) {
	isH265 := videoCodec == consts.CODEC_TYPE_H265
	pick := func(h264Name, h265Name string) string {
		if isH265 {
			return h265Name
		}
		return h264Name
	}

	var ffmpegPath string
	var rawCandidates []encoderCandidate

	if isExecutableFile(jellyfinFFmpegPath) {
		ffmpegPath = jellyfinFFmpegPath
		rawCandidates = []encoderCandidate{
			{kind: encRKMPP, name: "RKMPP", encoder: pick("h264_rkmpp", "hevc_rkmpp")},
			{kind: encIntelQSV, name: "Intel QSV", encoder: pick("h264_qsv", "hevc_qsv")},
			{kind: encIntelVAAPI, name: "Intel VAAPI", encoder: pick("h264_vaapi", "hevc_vaapi")},
			{kind: encNvidia, name: "NVIDIA NVENC", encoder: pick("h264_nvenc", "hevc_nvenc")},
			{kind: encAMDAMF, name: "AMD AMF", encoder: pick("h264_amf", "hevc_amf")},
			{kind: encAMDVAAPI, name: "AMD VAAPI", encoder: pick("h264_vaapi", "hevc_vaapi")},
			{kind: encSoftware, name: "Software", encoder: pick("libx264", "libx265")},
		}
	} else {
		p, err := exec.LookPath("ffmpeg")
		if err != nil {
			return "", nil, fmt.Errorf("vnc: neither %s nor ffmpeg in PATH found: %w", jellyfinFFmpegPath, err)
		}
		ffmpegPath = p
		rawCandidates = []encoderCandidate{
			{kind: encIntelQSV, name: "Intel QSV", encoder: pick("h264_qsv", "hevc_qsv")},
			{kind: encIntelVAAPI, name: "Intel VAAPI", encoder: pick("h264_vaapi", "hevc_vaapi")},
			{kind: encNvidia, name: "NVIDIA NVENC", encoder: pick("h264_nvenc", "hevc_nvenc")},
			{kind: encAMDAMF, name: "AMD AMF", encoder: pick("h264_amf", "hevc_amf")},
			{kind: encAMDVAAPI, name: "AMD VAAPI", encoder: pick("h264_vaapi", "hevc_vaapi")},
			{kind: encSoftware, name: "Software", encoder: pick("libx264", "libx265")},
		}
	}

	supportedList := probeFFmpegEncoders(ffmpegPath)
	vaapiOK := hasVAAPIDevice()
	seenEncoder := make(map[string]bool)
	var filtered []encoderCandidate

	for _, c := range rawCandidates {
		if c.kind != encSoftware {
			if supportedList != "" && !strings.Contains(supportedList, c.encoder) {
				continue
			}
			if (c.kind == encIntelVAAPI || c.kind == encAMDVAAPI) && !vaapiOK {
				continue
			}
		}
		// 对同一 ffmpeg 编码器名称（如 h264_vaapi）去重，保留高优先级厂商顺序
		if seenEncoder[c.encoder] {
			continue
		}
		seenEncoder[c.encoder] = true
		filtered = append(filtered, c)
	}

	if len(filtered) == 0 {
		filtered = append(filtered, encoderCandidate{
			kind:    encSoftware,
			name:    "Software",
			encoder: pick("libx264", "libx265"),
		})
	}

	return ffmpegPath, filtered, nil
}

// zlibStreamDecoder 维护整个 RFB 会话共享的连续 Zlib 解压流与滑动字典。
type zlibStreamDecoder struct {
	buf    bytes.Buffer
	reader io.ReadCloser
}

func (z *zlibStreamDecoder) decodeRect(r io.Reader, compLen int, raw []byte) error {
	if compLen < 0 || compLen > maxZlibPacketSize {
		return fmt.Errorf("invalid zlib payload length %d", compLen)
	}
	if compLen > 0 {
		if _, err := io.CopyN(&z.buf, r, int64(compLen)); err != nil {
			return err
		}
	}
	if len(raw) == 0 {
		return nil
	}
	if z.reader == nil {
		zr, err := zlib.NewReader(&z.buf)
		if err != nil {
			return fmt.Errorf("init zlib reader: %w", err)
		}
		z.reader = zr
	}
	if _, err := io.ReadFull(z.reader, raw); err != nil {
		return fmt.Errorf("zlib decompress (%d bytes): %w", len(raw), err)
	}
	return nil
}

func (z *zlibStreamDecoder) close() {
	if z.reader != nil {
		_ = z.reader.Close()
		z.reader = nil
	}
}

func (d *Driver) rfbReadLoop() {
	var zdec zlibStreamDecoder
	defer zdec.close()

	var msgType [1]byte
	for {
		select {
		case <-d.done:
			return
		default:
		}

		if _, err := io.ReadFull(d.rfb.conn, msgType[:]); err != nil {
			select {
			case <-d.done:
			default:
				log.Printf("[vnc] read message header closed: %v", err)
			}
			return
		}

		switch msgType[0] {
		case rfbSrvFramebufferUpdate:
			if err := d.handleFramebufferUpdate(&zdec); err != nil {
				log.Printf("[vnc] handle FramebufferUpdate failed: %v", err)
				return
			}
		case rfbSrvSetColourMapEntries:
			var hdr [5]byte
			if _, err := io.ReadFull(d.rfb.conn, hdr[:]); err != nil {
				return
			}
			nColours := int(binary.BigEndian.Uint16(hdr[3:5]))
			if _, err := io.CopyN(io.Discard, d.rfb.conn, int64(nColours)*6); err != nil {
				return
			}
		case rfbSrvBell:
		case rfbSrvServerCutText:
			var hdr [7]byte
			if _, err := io.ReadFull(d.rfb.conn, hdr[:]); err != nil {
				return
			}
			textLen := int64(binary.BigEndian.Uint32(hdr[3:7]))
			if textLen > 0 {
				if _, err := io.CopyN(io.Discard, d.rfb.conn, textLen); err != nil {
					return
				}
			}
		default:
			log.Printf("[vnc] unknown server message type %d", msgType[0])
			return
		}
	}
}

func (d *Driver) handleFramebufferUpdate(zdec *zlibStreamDecoder) error {
	var hdr [3]byte
	if _, err := io.ReadFull(d.rfb.conn, hdr[:]); err != nil {
		return err
	}
	numRects := int(binary.BigEndian.Uint16(hdr[1:3]))

	var rectHdr [12]byte
	for i := 0; i < numRects; i++ {
		if _, err := io.ReadFull(d.rfb.conn, rectHdr[:]); err != nil {
			return err
		}
		rx := int(binary.BigEndian.Uint16(rectHdr[0:2]))
		ry := int(binary.BigEndian.Uint16(rectHdr[2:4]))
		rw := int(binary.BigEndian.Uint16(rectHdr[4:6]))
		rh := int(binary.BigEndian.Uint16(rectHdr[6:8]))
		enc := int32(binary.BigEndian.Uint32(rectHdr[8:12]))

		switch enc {
		case encodingRaw:
			byteLen := rw * rh * 4
			raw := make([]byte, byteLen)
			if _, err := io.ReadFull(d.rfb.conn, raw); err != nil {
				return err
			}
			d.applyRawRect(rx, ry, rw, rh, raw)

		case encodingZlib:
			var lenBuf [4]byte
			if _, err := io.ReadFull(d.rfb.conn, lenBuf[:]); err != nil {
				return err
			}
			compLen := int(binary.BigEndian.Uint32(lenBuf[:]))
			byteLen := rw * rh * 4
			raw := make([]byte, byteLen)
			if err := zdec.decodeRect(d.rfb.conn, compLen, raw); err != nil {
				return err
			}
			d.applyRawRect(rx, ry, rw, rh, raw)

		case encodingCopyRect:
			var srcBuf [4]byte
			if _, err := io.ReadFull(d.rfb.conn, srcBuf[:]); err != nil {
				return err
			}
			sx := int(binary.BigEndian.Uint16(srcBuf[0:2]))
			sy := int(binary.BigEndian.Uint16(srcBuf[2:4]))
			d.applyCopyRect(sx, sy, rx, ry, rw, rh)

		case encodingDesktopSize:
			if rw > 0 && rh > 0 {
				d.resizeFramebuffer(rw, rh)
			}

		default:
			return fmt.Errorf("unsupported encoding %d", enc)
		}
	}

	d.fbDirty.Store(true)

	d.fbMu.RLock()
	w, h := uint16(d.fbWidth), uint16(d.fbHeight)
	d.fbMu.RUnlock()
	return d.rfb.sendFramebufferUpdateRequest(true, 0, 0, w, h)
}

func (d *Driver) applyRawRect(rx, ry, rw, rh int, raw []byte) {
	d.fbMu.Lock()
	defer d.fbMu.Unlock()

	if rx < 0 || ry < 0 || rx+rw > d.fbWidth || ry+rh > d.fbHeight {
		return
	}
	stride := d.fbWidth * 4
	rowBytes := rw * 4
	for row := 0; row < rh; row++ {
		dstOff := (ry+row)*stride + rx*4
		srcOff := row * rowBytes
		copy(d.framebuffer[dstOff:dstOff+rowBytes], raw[srcOff:srcOff+rowBytes])
	}
}

func (d *Driver) applyCopyRect(sx, sy, dx, dy, rw, rh int) {
	d.fbMu.Lock()
	defer d.fbMu.Unlock()

	if sx < 0 || sy < 0 || sx+rw > d.fbWidth || sy+rh > d.fbHeight ||
		dx < 0 || dy < 0 || dx+rw > d.fbWidth || dy+rh > d.fbHeight {
		return
	}
	stride := d.fbWidth * 4
	rowBytes := rw * 4
	if dy > sy {
		for row := rh - 1; row >= 0; row-- {
			srcOff := (sy+row)*stride + sx*4
			dstOff := (dy+row)*stride + dx*4
			copy(d.framebuffer[dstOff:dstOff+rowBytes], d.framebuffer[srcOff:srcOff+rowBytes])
		}
	} else {
		for row := 0; row < rh; row++ {
			srcOff := (sy+row)*stride + sx*4
			dstOff := (dy+row)*stride + dx*4
			copy(d.framebuffer[dstOff:dstOff+rowBytes], d.framebuffer[srcOff:srcOff+rowBytes])
		}
	}
}

func (d *Driver) resizeFramebuffer(w, h int) {
	d.fbMu.Lock()
	d.fbWidth = w
	d.fbHeight = h
	d.framebuffer = make([]byte, w*h*4)
	d.meta.Width = uint32(w)
	d.meta.Height = uint32(h)
	d.fbMu.Unlock()

	d.codecMu.Lock()
	d.lastVPS = nil
	d.lastSPS = nil
	d.lastPPS = nil
	d.lastIDR = nil
	d.codecMu.Unlock()
	d.forceIDR.Store(true)

	select {
	case d.resizeCh <- struct{}{}:
	default:
	}
}

// videoEncodeLoop 按解析出的编码器优先级运行视频编码，硬件初始化失败时自动顺延降级。
func (d *Driver) videoEncodeLoop() {
	defer close(d.videoChan)
	defer close(d.audioChan)

	ffmpegPath, candidates, err := resolveEncoderPlan(d.cfg.video_codec)
	if err != nil {
		log.Printf("[vnc] %v", err)
		return
	}

	videoBufferSize := videoBufferSizeForBitrateKbps(d.cfg.bitrate)
	videoBuffer := comm.NewLinearBuffer(videoBufferSize)
	candIdx := 0

	log.Printf("[vnc] selected ffmpeg=%s codec=%s encoder=%s (%s)",
		ffmpegPath, d.cfg.video_codec, candidates[candIdx].encoder, candidates[candIdx].name)

	for {
		select {
		case <-d.done:
			return
		default:
		}

		d.fbMu.RLock()
		w, h := d.fbWidth, d.fbHeight
		snap := make([]byte, len(d.framebuffer))
		copy(snap, d.framebuffer)
		d.fbMu.RUnlock()

		cand := candidates[candIdx]
		framesOut, err := d.runEncoderSession(ffmpegPath, cand, w, h, snap, videoBuffer, videoBufferSize)
		select {
		case <-d.done:
			return
		default:
		}

		if err != nil {
			if framesOut == 0 && candIdx+1 < len(candidates) {
				next := candidates[candIdx+1]
				log.Printf("[vnc] %s (%s) unavailable (%v), falling back to %s (%s)",
					cand.name, cand.encoder, err, next.name, next.encoder)
				candIdx++
				continue
			}
			log.Printf("[vnc] encoder %s session ended (%v), restarting...", cand.encoder, err)
			time.Sleep(150 * time.Millisecond)
		}
	}
}

func (d *Driver) buildEncoderArgs(cand encoderCandidate, w, h int) []string {
	outFormat := "h264"
	if d.cfg.video_codec == consts.CODEC_TYPE_H265 {
		outFormat = "hevc"
	}

	args := []string{
		"-hide_banner", "-loglevel", "error",
		"-fflags", "nobuffer",
		"-flags", "low_delay",
	}
	if cand.kind == encIntelVAAPI || cand.kind == encAMDVAAPI {
		args = append(args, "-vaapi_device", "/dev/dri/renderD128")
	}

	args = append(args,
		"-f", "rawvideo",
		"-pix_fmt", "bgra",
		"-s", fmt.Sprintf("%dx%d", w, h),
		"-r", strconv.Itoa(d.cfg.fps),
		"-i", "pipe:0",
	)

	bitrate := fmt.Sprintf("%dk", d.cfg.bitrate)
	bufsize := fmt.Sprintf("%dk", d.cfg.bitrate/2)
	gop := strconv.Itoa(d.cfg.fps)

	switch cand.kind {
	case encRKMPP:
		args = append(args,
			"-c:v", cand.encoder,
			"-rc_mode", "CBR",
			"-pix_fmt", "nv12",
		)
	case encIntelQSV:
		args = append(args,
			"-c:v", cand.encoder,
			"-preset", "veryfast",
			"-look_ahead", "0",
			"-pix_fmt", "nv12",
		)
	case encIntelVAAPI, encAMDVAAPI:
		args = append(args,
			"-vf", "hwupload,scale_vaapi=format=nv12",
			"-c:v", cand.encoder,
			"-bf", "0",
		)
	case encNvidia:
		args = append(args,
			"-c:v", cand.encoder,
			"-preset", "p1",
			"-tune", "ull",
			"-rc", "cbr",
			"-zerolatency", "1",
			"-pix_fmt", "yuv420p",
		)
	case encAMDAMF:
		args = append(args,
			"-c:v", cand.encoder,
			"-usage", "ultralowlatency",
			"-rc", "cbr",
			"-pix_fmt", "yuv420p",
		)
	default: // encSoftware
		if d.cfg.video_codec == consts.CODEC_TYPE_H265 {
			args = append(args,
				"-c:v", "libx265",
				"-preset", "ultrafast",
				"-tune", "zerolatency",
				"-x265-params", "bframes=0:rc-lookahead=0:scenecut=0:repeat-headers=1:slices=1",
				"-pix_fmt", "yuv420p",
			)
		} else {
			args = append(args,
				"-c:v", "libx264",
				"-preset", "ultrafast",
				"-tune", "zerolatency",
				"-threads", "2",
				"-slices", "1",
				"-x264-params", "sliced-threads=0:sync-lookahead=0:rc-lookahead=0:bframes=0:repeat-headers=1",
				"-pix_fmt", "yuv420p",
			)
		}
	}

	args = append(args,
		"-b:v", bitrate,
		"-maxrate", bitrate,
		"-bufsize", bufsize,
		"-g", gop,
		"-flush_packets", "1",
		"-f", outFormat,
		"pipe:1",
	)
	return args
}

func (d *Driver) runEncoderSession(ffmpegPath string, cand encoderCandidate, w, h int, snap []byte, videoBuffer *comm.LinearBuffer, videoBufferSize int) (uint64, error) {
	cmd := exec.CommandContext(doneContext(d.done), ffmpegPath, d.buildEncoderArgs(cand, w, h)...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return 0, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return 0, err
	}
	var stderrBuf bytes.Buffer
	cmd.Stderr = &stderrBuf

	if err := cmd.Start(); err != nil {
		return 0, err
	}

	var framesOut atomic.Uint64
	readErrCh := make(chan error, 1)
	go func() {
		readErrCh <- d.readAnnexBStream(stdout, videoBuffer, videoBufferSize, &framesOut)
	}()

	defer func() {
		_ = stdin.Close()
		_ = cmd.Wait()
	}()

	interval := time.Second / time.Duration(d.cfg.fps)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	if _, err := stdin.Write(snap); err != nil {
		return framesOut.Load(), fmt.Errorf("%w (stderr: %s)", err, strings.TrimSpace(stderrBuf.String()))
	}

	for {
		select {
		case <-d.done:
			return framesOut.Load(), nil
		case <-d.resizeCh:
			return framesOut.Load(), nil
		case err := <-readErrCh:
			if stderrBuf.Len() > 0 {
				return framesOut.Load(), fmt.Errorf("%w (stderr: %s)", err, strings.TrimSpace(stderrBuf.String()))
			}
			return framesOut.Load(), err
		case <-ticker.C:
			if d.forceIDR.Swap(false) {
				return framesOut.Load(), nil
			}
			d.fbMu.RLock()
			if d.fbWidth != w || d.fbHeight != h {
				d.fbMu.RUnlock()
				return framesOut.Load(), nil
			}
			copy(snap, d.framebuffer)
			d.fbMu.RUnlock()

			if _, err := stdin.Write(snap); err != nil {
				return framesOut.Load(), fmt.Errorf("%w (stderr: %s)", err, strings.TrimSpace(stderrBuf.String()))
			}
		}
	}
}

func (d *Driver) readAnnexBStream(r io.Reader, videoBuffer *comm.LinearBuffer, videoBufferSize int, framesOut *atomic.Uint64) error {
	br := bufio.NewReaderSize(r, 256*1024)
	var pending []byte
	buf := make([]byte, 64*1024)

	for {
		n, err := br.Read(buf)
		if n > 0 {
			pending = append(pending, buf[:n]...)
			pending = d.drainAnnexBFrames(pending, false, videoBuffer, videoBufferSize, framesOut)
		}
		if err != nil {
			if len(pending) > 0 {
				d.drainAnnexBFrames(pending, true, videoBuffer, videoBufferSize, framesOut)
			}
			return err
		}
	}
}

func (d *Driver) drainAnnexBFrames(data []byte, flush bool, videoBuffer *comm.LinearBuffer, videoBufferSize int, framesOut *atomic.Uint64) []byte {
	isH265 := d.cfg.video_codec == consts.CODEC_TYPE_H265
	offset := 0

	for {
		idx, startLen := findStartCode(data[offset:])
		if idx < 0 {
			break
		}
		nalStart := offset + idx + startLen
		nextIdx, _ := findStartCode(data[nalStart:])
		if nextIdx < 0 && !flush {
			break
		}

		var nal []byte
		if nextIdx < 0 {
			nal = data[nalStart:]
			offset = len(data)
		} else {
			nal = data[nalStart : nalStart+nextIdx]
			offset = nalStart + nextIdx
		}

		if len(nal) == 0 {
			continue
		}

		if isH265 {
			if len(nal) < 2 {
				continue
			}
			nalType := (nal[0] >> 1) & 0x3F
			switch {
			case nalType == 32: // VPS
				d.codecMu.Lock()
				d.lastVPS = append([]byte(nil), nal...)
				d.codecMu.Unlock()
			case nalType == 33: // SPS
				d.codecMu.Lock()
				d.lastSPS = append([]byte(nil), nal...)
				d.codecMu.Unlock()
			case nalType == 34: // PPS
				d.codecMu.Lock()
				d.lastPPS = append([]byte(nil), nal...)
				d.codecMu.Unlock()
			case nalType >= 16 && nalType <= 21: // IRAP (IDR/CRA/BLA)
				d.emitEncodedFrame([][]byte{nal}, true, videoBuffer, videoBufferSize)
				framesOut.Add(1)
			case nalType <= 9: // Non-IDR VCL slice
				d.emitEncodedFrame([][]byte{nal}, false, videoBuffer, videoBufferSize)
				framesOut.Add(1)
			}
		} else {
			nalType := nal[0] & 0x1F
			switch nalType {
			case 7: // SPS
				d.codecMu.Lock()
				d.lastSPS = append([]byte(nil), nal...)
				d.codecMu.Unlock()
			case 8: // PPS
				d.codecMu.Lock()
				d.lastPPS = append([]byte(nil), nal...)
				d.codecMu.Unlock()
			case 5: // IDR
				d.emitEncodedFrame([][]byte{nal}, true, videoBuffer, videoBufferSize)
				framesOut.Add(1)
			case 1: // Non-IDR slice
				d.emitEncodedFrame([][]byte{nal}, false, videoBuffer, videoBufferSize)
				framesOut.Add(1)
			}
		}
	}

	if offset > 0 {
		return append(data[:0], data[offset:]...)
	}
	return data
}

func (d *Driver) emitEncodedFrame(vclNALs [][]byte, isIDR bool, videoBuffer *comm.LinearBuffer, videoBufferSize int) {
	ptsUs := uint64(time.Since(d.startTime).Microseconds())
	outSize := 0
	for _, nal := range vclNALs {
		outSize += len(annexBStartCode) + len(nal)
	}

	var out []byte
	if isIDR {
		d.codecMu.RLock()
		paramSets := [][]byte{d.lastSPS, d.lastPPS}
		if d.cfg.video_codec == consts.CODEC_TYPE_H265 {
			paramSets = [][]byte{d.lastVPS, d.lastSPS, d.lastPPS}
		}
		for _, cfg := range paramSets {
			if len(cfg) > 0 {
				outSize += len(annexBStartCode) + len(cfg)
			}
		}
		if outSize <= videoBufferSize {
			out = videoBuffer.Get(outSize)[:0:outSize]
		} else {
			out = make([]byte, 0, outSize)
		}
		for _, cfg := range paramSets {
			if len(cfg) > 0 {
				out = append(out, annexBStartCode...)
				out = append(out, cfg...)
			}
		}
		d.codecMu.RUnlock()
	} else if outSize <= videoBufferSize {
		out = videoBuffer.Get(outSize)[:0:outSize]
	} else {
		out = make([]byte, 0, outSize)
	}

	for _, nal := range vclNALs {
		out = append(out, annexBStartCode...)
		out = append(out, nal...)
	}

	if isIDR {
		d.codecMu.Lock()
		d.lastIDR = append([]byte(nil), out...)
		d.codecMu.Unlock()
	}

	select {
	case d.videoChan <- sdriver.AVBox{
		Data:       out,
		PTS:        ptsUs,
		Type:       0,
		IsKeyFrame: isIDR,
	}:
	case <-d.done:
	}
}

func findStartCode(data []byte) (int, int) {
	for i := 0; i+3 <= len(data); i++ {
		if data[i] == 0 && data[i+1] == 0 && data[i+2] == 1 {
			return i, 3
		}
		if i+4 <= len(data) && data[i] == 0 && data[i+1] == 0 && data[i+2] == 0 && data[i+3] == 1 {
			return i, 4
		}
	}
	return -1, 0
}

type doneCtx struct {
	done <-chan struct{}
}

func doneContext(done <-chan struct{}) *doneCtx { return &doneCtx{done: done} }
func (c *doneCtx) Deadline() (time.Time, bool)  { return time.Time{}, false }
func (c *doneCtx) Done() <-chan struct{}        { return c.done }
func (c *doneCtx) Value(any) any                { return nil }
func (c *doneCtx) Err() error {
	select {
	case <-c.done:
		return io.EOF
	default:
		return nil
	}
}
