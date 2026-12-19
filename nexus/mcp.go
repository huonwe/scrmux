package nexus

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"scrmux/consts"
	"scrmux/sdriver"
)

const (
	captureTimeout     = 10 * time.Second
	maxCaptureBytes    = 16 << 20
	ffmpegRestartDelay = 1 * time.Second
	captureFPS         = 5 // 每秒最多编码 N 帧（例如 5 帧 = 200ms 间隔，10 帧 = 100ms 间隔）
	maxLength          = 1280
)

var (
	jpegSOI = []byte{0xFF, 0xD8}
	jpegEOI = []byte{0xFF, 0xD9}
)

type mcpCaptureState struct {
	latest atomic.Value // 存储最新的完整 JPEG ([]byte)
	ready  chan struct{}
	once   sync.Once
}

func (v *ViewSession) getMCPState() *mcpCaptureState {
	v.mcpStateOnce.Do(func() {
		v.mcpState = &mcpCaptureState{
			ready: make(chan struct{}),
		}
	})
	return v.mcpState
}

// Capture 直接从内存返回最近一次编码的 JPEG（冷启动首帧未就绪时短暂等待）。
func (v *ViewSession) Capture(grid bool) ([]byte, error) {
	if !v.isMCP {
		return nil, errors.New("session is not MCP")
	}
	if !v.needScreenshot {
		return nil, errors.New("You must set 'need_screenshot' to true to use 'screenshot'. Use 'scrmux_direct_screenshot' instead if you can.")
	}

	var jpg []byte
	state := v.getMCPState()
	if cached, ok := state.latest.Load().([]byte); ok && len(cached) > 0 {
		jpg = cached
	} else {
		select {
		case <-state.ready:
			if cached, ok := state.latest.Load().([]byte); ok && len(cached) > 0 {
				jpg = cached
			} else {
				return nil, errors.New("no frame available")
			}
		case <-v.done:
			return nil, errors.New("session closed")
		case <-time.After(captureTimeout):
			return nil, errors.New("capture timed out waiting for first frame")
		}
	}

	if grid {
		return overlayCoordinateGrid(jpg)
	}
	return jpg, nil
}

type residentFFmpeg struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	cancel context.CancelFunc
	done   chan struct{}
}

func (f *residentFFmpeg) close() {
	if f == nil {
		return
	}
	_ = f.stdin.Close()
	f.cancel()
	<-f.done
}

func startResidentFFmpeg(parentCtx context.Context, codec string, fps int, state *mcpCaptureState) (*residentFFmpeg, error) {
	if fps <= 0 {
		fps = captureFPS
	}

	var format string
	switch strings.ToLower(codec) {
	case consts.CODEC_TYPE_H264:
		format = "h264"
	case consts.CODEC_TYPE_H265:
		format = "hevc"
	case consts.CODEC_TYPE_AV1:
		format = "obu"
	default:
		return nil, errors.New("unsupported video codec: " + codec)
	}

	ffmpegPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		return nil, errors.New("ffmpeg not found")
	}

	minInterval := 1.0 / float64(fps)
	vf := fmt.Sprintf(
		"select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,%.4f)',scale='min(%d,iw)':'min(%d,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
		minInterval, maxLength, maxLength,
	)

	ctx, cancel := context.WithCancel(parentCtx)
	args := []string{
		"-hide_banner", "-loglevel", "error",
		"-threads", "1", // 关键：禁用多线程帧缓冲，解码一帧立即输出一帧
		"-fflags", "nobuffer",
		"-flags", "low_delay",
		"-probesize", "32768",
		"-analyzeduration", "0",
		"-use_wallclock_as_timestamps", "1",
		"-f", format, "-i", "pipe:0",
		"-an",
		"-fps_mode", "passthrough", // 关键：禁止 muxer 缓存或重排时间戳，有输出立即写入 pipe:1
		"-vf", vf,
		"-c:v", "mjpeg", "-q:v", "10",
		"-f", "image2pipe", "pipe:1",
	}

	cmd := exec.CommandContext(ctx, ffmpegPath, args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cancel()
		return nil, err
	}

	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}

	proc := &residentFFmpeg{
		cmd:    cmd,
		stdin:  stdin,
		cancel: cancel,
		done:   make(chan struct{}),
	}

	go func() {
		scanner := bufio.NewScanner(stderr)
		for scanner.Scan() {
			log.Printf("[nexus mcp ffmpeg] %s", scanner.Text())
		}
		if err := scanner.Err(); err != nil {
			log.Printf("[nexus mcp ffmpeg] stderr scanner error: %v", err)
		}
	}()

	go func() {
		defer close(proc.done)
		readJPEGStream(stdout, state)
		_ = cmd.Wait()
	}()

	return proc, nil
}

// readJPEGStream 从连续的 MJPEG 管道流中按 FF D8 ... FF D9 切分出单张 JPEG。
func readJPEGStream(r io.Reader, state *mcpCaptureState) {
	buf := make([]byte, 32*1024)
	var acc []byte

	for {
		n, err := r.Read(buf)
		if n > 0 {
			acc = append(acc, buf[:n]...)
			for {
				start := bytes.Index(acc, jpegSOI)
				if start < 0 {
					// 保留末尾可能半截的 0xFF
					if len(acc) > 0 && acc[len(acc)-1] == 0xFF {
						acc[0] = 0xFF
						acc = acc[:1]
					} else {
						acc = acc[:0]
					}
					break
				}
				if start > 0 {
					copy(acc, acc[start:])
					acc = acc[:len(acc)-start]
				}

				end := bytes.Index(acc[2:], jpegEOI)
				if end < 0 {
					if len(acc) > maxCaptureBytes {
						acc = acc[:0] // 异常数据保护
					}
					break
				}

				frameLen := 2 + end + 2
				frame := append([]byte(nil), acc[:frameLen]...)
				state.latest.Store(frame)
				state.once.Do(func() { close(state.ready) })

				// 原地前移剩余字节，避免底层数组持续扩张
				copy(acc, acc[frameLen:])
				acc = acc[:len(acc)-frameLen]
			}
		}
		if err != nil {
			return
		}
	}
}

func (v *ViewSession) ConnectToNexusMCP(n *Nexus) {
	if v.isMCP {
		n.Lock()
		n.sessions[v.SessionID] = v
		n.Unlock()
		log.Printf("[nexus] ViewSession %s is an MCP session. MCP session don't need to connect to Nexus", v.SessionID)
	} else {
		log.Fatal("NON-MCP SESSION")
	}
}

func (v *ViewSession) PushingAVMMCP(needScreenshot bool) {
	if !v.isMCP {
		log.Printf("[nexus] ViewSession %s is not MCP, skipping PushingAVMMCP", v.SessionID)
		return
	}
	if v.cacheVideoCh == nil || v.cacheAudioCh == nil || v.cacheMsgCh == nil {
		log.Printf("[nexus] PushPacket: videoCh or audioCh is nil, reject to pushing")
		return
	}
	if v.Permission&PERMISSION_VIEW == 0 {
		log.Printf("[nexus] ViewSession %s does not have view permission, cannot push AV", v.SessionID)
		return
	}
	if !needScreenshot {
		log.Printf("[nexus] ViewSession %s does not need screenshot, skipping video processing", v.SessionID)
		for {
			select {
			case <-v.done:
				return
			case <-v.cacheVideoCh:
			case <-v.cacheAudioCh:
			case <-v.cacheMsgCh:
			}
		}
	}

	log.Println("[nexus] ViewSession PushingAVBox started, sessionID:", v.SessionID, "protocol: MCP, codec:", v.ConnectionConfig.VideoCodec)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	state := v.getMCPState()
	codec := strings.ToLower(v.ConnectionConfig.VideoCodec)
	isAnnexBCodec := codec == consts.CODEC_TYPE_H264 || codec == consts.CODEC_TYPE_H265

	var (
		cachedVPS       []byte
		cachedSPS       []byte
		cachedPPS       []byte
		proc            *residentFFmpeg
		lastStartFailed time.Time
	)
	defer func() {
		if proc != nil {
			proc.close()
		}
	}()

	for {
		select {
		case <-v.done:
			log.Printf("[nexus] ViewSession %s done, exiting PushingAVMMCP goroutine", v.SessionID)
			return

		case box := <-v.cacheVideoCh:
			var (
				isKey  bool
				header []byte
			)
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
					// 纯参数集包仅更新缓存，等 IDR 到来时一起喂给解码器
					continue
				}
				isKey = info.hasIDR || box.IsKeyFrame
				if isKey {
					if codec == consts.CODEC_TYPE_H265 && !info.hasVPS && len(cachedVPS) > 0 {
						header = append(header, cachedVPS...)
					}
					if !info.hasSPS && len(cachedSPS) > 0 {
						header = append(header, cachedSPS...)
					}
					if !info.hasPPS && len(cachedPPS) > 0 {
						header = append(header, cachedPPS...)
					}
				}
			} else {
				isKey = box.IsKeyFrame
			}

			// 尚未启动 ffmpeg 时，必须等到第一个关键帧再拉起进程，避免解码器从半途 P 帧开始报花屏错误
			if proc == nil {
				if !isKey || time.Since(lastStartFailed) < ffmpegRestartDelay {
					continue
				}
				var err error
				proc, err = startResidentFFmpeg(ctx, codec, captureFPS, state)
				if err != nil {
					lastStartFailed = time.Now()
					log.Printf("[nexus] ViewSession %s failed to start resident ffmpeg: %v", v.SessionID, err)
					continue
				}
			}

			if len(header) > 0 {
				if _, err := proc.stdin.Write(header); err != nil {
					log.Printf("[nexus] ViewSession %s ffmpeg stdin header write failed: %v", v.SessionID, err)
					proc.close()
					proc = nil
					continue
				}
			}
			// 同步写入 OS 管道后即完成拷贝，不持有驱动底层 ring buffer 引用
			if _, err := proc.stdin.Write(box.Data); err != nil {
				log.Printf("[nexus] ViewSession %s ffmpeg stdin write failed: %v", v.SessionID, err)
				proc.close()
				proc = nil
			}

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

func wrapMCPInputEvent(event sdriver.Event, remoteUUID string) (sdriver.MCPInputEvent, bool) {
	eventWithUUID := sdriver.MCPInputEvent{
		RemoteUUID: remoteUUID,
	}
	switch event.Type() {
	case sdriver.EVENT_TYPE_MOUSE:
		if me, ok := event.(sdriver.MouseEvent); ok {
			eventWithUUID.InputType = sdriver.EVENT_TYPE_MOUSE
			eventWithUUID.Action = me.Action
			eventWithUUID.DX = me.DX
			eventWithUUID.DY = me.DY
			eventWithUUID.Buttons = me.Buttons
		}
		if me, ok := event.(sdriver.AbsMouseEvent); ok {
			eventWithUUID.InputType = sdriver.EVENT_TYPE_MOUSE
			eventWithUUID.Action = me.Action
			eventWithUUID.PosX = me.PosX
			eventWithUUID.PosY = me.PosY
			eventWithUUID.Buttons = me.Buttons
		}
	case sdriver.EVENT_TYPE_TOUCH:
		if te, ok := event.(sdriver.TouchEvent); ok {
			eventWithUUID.InputType = sdriver.EVENT_TYPE_TOUCH
			eventWithUUID.Action = te.Action
			eventWithUUID.PointerID = te.PointerID
			eventWithUUID.PosX = te.PosX
			eventWithUUID.PosY = te.PosY
			eventWithUUID.Pressure = te.Pressure
			eventWithUUID.Buttons = te.Buttons
		}
	case sdriver.EVENT_TYPE_KEY:
		if ke, ok := event.(sdriver.KeyEvent); ok {
			eventWithUUID.InputType = sdriver.EVENT_TYPE_KEY
			eventWithUUID.Action = ke.Action
			eventWithUUID.Key = ke.KeyCode
		}
	case sdriver.EVENT_TYPE_SCROLL:
		if se, ok := event.(sdriver.ScrollEvent); ok {
			eventWithUUID.InputType = sdriver.EVENT_TYPE_SCROLL
			eventWithUUID.PosX = se.PosX
			eventWithUUID.PosY = se.PosY
			eventWithUUID.Buttons = se.Buttons
		}
	default:
		// ONLY HANDLE EVENTS ABOVE.
		return eventWithUUID, false
	}
	return eventWithUUID, true
}

func (n *Nexus) broadcastMCPInputEvent() {
	for {
		select {
		case <-n.stopCh:
			return
		case event := <-n.mcpInputEventBus:
			mcpEvent := event.(sdriver.MCPInputEvent)
			remoteUUID := mcpEvent.RemoteUUID
			// log.Printf("Broadcasting MCP input event to remote UUID: %s", remoteUUID)
			// log.Println("Has bindings:", n.bindings)
			binding, ok := n.bindings[remoteUUID]
			if !ok {
				log.Printf("No binding found for remote UUID: %s", remoteUUID)
				continue
			}
			views := binding.viewersSnap.Load()
			if views != nil {
				for _, v := range *views {
					err := v.HandleMsg(mcpEvent)
					if err != nil {
						log.Printf("Error handling MCP input event: %v", err)
					}
				}
			}
		}
	}
}
