package demo

import (
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"io"
	"math"
	"os/exec"
	"scrmux/sdriver"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
)

type DemoDevice struct {
	DeviceID   string `json:"device_id"`
	DeviceUUID string `json:"device_uuid"`
}

func (d DemoDevice) GetType() string       { return "demo" }
func (d DemoDevice) GetDeviceID() string   { return d.DeviceID }
func (d DemoDevice) GetDeviceUUID() string { return d.DeviceUUID }

// GetDevices reports the local HDMI RX on an RK3588 board.
func GetDemoDevice() DemoDevice {
	return DemoDevice{
		DeviceID:   "Scrmux Demo",
		DeviceUUID: "demo",
	}
}

const (
	demoWidth      = 960 // 540p：低 CPU 软编负载，且便于放大前端 WebGPU 超分效果
	demoHeight     = 540
	demoActiveFPS  = 30
	demoIdleFPS    = 2
	demoSampleRate = 48000
	demoChannels   = 1
	demoAudioFrame = 960 // 20ms @ 48kHz
)

var demoOCRPresets = []string{
	"HELLO WORLD OCR TEST",
	"SYSTEM STATUS: ONLINE",
	"REMOTE DESKTOP READY",
}

type clickRipple struct {
	x, y      int
	createdAt time.Time
	color     color.RGBA
}

type activeTone struct {
	freq       float64
	phase      float64
	samplesRem int
	totalSamp  int
}

type DemoDriver struct {
	ffmpegPath string

	videoCh chan sdriver.AVBox
	audioCh chan sdriver.AVBox
	msgCh   chan sdriver.Event // Device -> Browser (ReceiveClipboard / TextMsg)
	ctrlCh  chan sdriver.Event // Browser -> Device (Input / Clipboard / IDR)

	startTime time.Time
	stopCh    chan struct{}
	stopOnce  sync.Once
	wg        sync.WaitGroup

	idrRequested atomic.Bool
	lastInputNs  atomic.Int64
	frameSeq     atomic.Uint64

	baseCanvas *image.RGBA
	workCanvas *image.RGBA

	mu            sync.Mutex
	cursorX       int
	cursorY       int
	hasCursor     bool
	mouseButtons  uint32
	clickCount    int
	targetX       int
	targetY       int
	ocrPreset     int
	customOCRText string // 非空时优先在 OCR 卡片展示用户通过 SetClipboard 发送的文本
	activeNote    int
	lastKeyCode   uint32
	clipboard     []byte
	ripples       []clickRipple
	tones         []activeTone
}

func NewDemoDriver() *DemoDriver {
	d := &DemoDriver{
		videoCh:    make(chan sdriver.AVBox, 8),
		audioCh:    make(chan sdriver.AVBox, 16),
		msgCh:      make(chan sdriver.Event, 16),
		ctrlCh:     make(chan sdriver.Event, 64),
		stopCh:     make(chan struct{}),
		baseCanvas: image.NewRGBA(image.Rect(0, 0, demoWidth, demoHeight)),
		workCanvas: image.NewRGBA(image.Rect(0, 0, demoWidth, demoHeight)),
		cursorX:    demoWidth / 2,
		cursorY:    demoHeight / 2,
		targetX:    730,
		targetY:    395,
		activeNote: -1,
		clipboard:  []byte(demoOCRPresets[0]),
	}
	d.lastInputNs.Store(time.Now().UnixNano())
	d.renderStaticBase()
	return d
}

func (d *DemoDriver) GetReceivers() (<-chan sdriver.AVBox, <-chan sdriver.AVBox, chan sdriver.Event, chan sdriver.Event) {
	return d.videoCh, d.audioCh, d.msgCh, d.ctrlCh
}

func (d *DemoDriver) SendEvent(event sdriver.Event) error {
	if event == nil {
		return nil
	}
	switch event.Type() {
	case sdriver.EVENT_TYPE_MCP_INPUT, sdriver.EVENT_TYPE_TEXT_MSG:
		return nil
	}

	select {
	case <-d.stopCh:
		return fmt.Errorf("demo driver stopped")
	case d.ctrlCh <- event:
		return nil
	default:
		return nil
	}
}

func (d *DemoDriver) Start() error {
	path, err := exec.LookPath("ffmpeg")
	if err != nil {
		return fmt.Errorf("demo driver requires ffmpeg in PATH: %w", err)
	}
	d.ffmpegPath = path
	d.startTime = time.Now()

	d.wg.Add(3)
	go d.eventLoop()
	go d.videoLoop()
	go d.audioLoop()
	return nil
}

func (d *DemoDriver) RequestIDR(force bool) {
	if force {
		d.idrRequested.Store(true)
	}
}

func (d *DemoDriver) Capabilities() sdriver.DriverCaps {
	return sdriver.DriverCaps{
		Abilities: sdriver.ABILITY_CAN_CLIPBOARD | sdriver.ABILITY_CAN_INPUT | sdriver.ABILITY_CAN_AUDIO | sdriver.ABILITY_CAN_VIDEO,
		Platform:  sdriver.PLATFORM_LINUX,
		Protocol:  sdriver.PROTOCOL_SCRCPY,
	}
}

func (d *DemoDriver) MediaMeta() sdriver.MediaMeta {
	return sdriver.MediaMeta{
		VideoCodec: "h264",
		Width:      demoWidth,
		Height:     demoHeight,
		FPS:        demoActiveFPS,
		AudioCodec: "opus",
	}
}

func (d *DemoDriver) Stop() {
	d.stopOnce.Do(func() {
		close(d.stopCh)
		d.wg.Wait()
	})
}

func (d *DemoDriver) relativePTS(now time.Time) uint64 {
	diff := now.Sub(d.startTime)
	if diff < 0 {
		return 0
	}
	return uint64(diff.Microseconds())
}

// ============================================================================
// 1. FFmpeg 子进程包装（H.264 Annex B 视频 / Ogg->Raw Opus 音频）
// ============================================================================

type ffmpegProc struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout io.ReadCloser
	done   chan struct{}
}

func (p *ffmpegProc) close() {
	if p == nil {
		return
	}
	_ = p.stdin.Close()
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	_ = p.cmd.Wait()
	<-p.done
}

func (d *DemoDriver) startVideoFFmpeg() (*ffmpegProc, error) {
	cmd := exec.Command(
		d.ffmpegPath,
		"-hide_banner",
		"-loglevel", "error",
		"-f", "rawvideo",
		"-pix_fmt", "rgba",
		"-s", fmt.Sprintf("%dx%d", demoWidth, demoHeight),
		"-r", fmt.Sprintf("%d", demoActiveFPS),
		"-i", "pipe:0",
		"-an",
		"-c:v", "libx264",
		"-preset", "ultrafast",
		"-tune", "zerolatency",
		"-profile:v", "baseline",
		"-pix_fmt", "yuv420p",
		"-g", "300",
		"-bf", "0",
		"-threads", "1",
		"-fps_mode", "passthrough",
		"-f", "h264",
		"pipe:1",
	)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}

	proc := &ffmpegProc{
		cmd:    cmd,
		stdin:  stdin,
		stdout: stdout,
		done:   make(chan struct{}),
	}
	go d.readH264AnnexB(stdout, proc.done)
	return proc, nil
}

func (d *DemoDriver) readH264AnnexB(r io.Reader, done chan struct{}) {
	defer close(done)

	var streamBuf []byte
	var auBuf []byte
	tmp := make([]byte, 32*1024)

	flushNAL := func(nalWithSC []byte) {
		scLen := annexBStartCodeLen(nalWithSC)
		if scLen == 0 || len(nalWithSC) <= scLen {
			return
		}
		nalType := nalWithSC[scLen] & 0x1F
		auBuf = append(auBuf, nalWithSC...)

		if nalType == 5 || nalType == 1 {
			isKey := nalType == 5
			payload := append([]byte(nil), auBuf...)
			auBuf = auBuf[:0]

			box := sdriver.AVBox{
				Data:       payload,
				PTS:        d.relativePTS(time.Now()),
				Type:       0,
				IsKeyFrame: isKey,
			}
			select {
			case <-d.stopCh:
			case d.videoCh <- box:
			default:
				if isKey {
					d.idrRequested.Store(true)
				}
			}
		}
	}

	for {
		n, err := r.Read(tmp)
		if n > 0 {
			streamBuf = append(streamBuf, tmp[:n]...)
			for {
				first := findAnnexBStartCode(streamBuf, 0)
				if first < 0 {
					streamBuf = streamBuf[:0]
					break
				}
				scLen := annexBStartCodeLen(streamBuf[first:])
				second := findAnnexBStartCode(streamBuf, first+scLen)
				if second < 0 {
					if first > 0 {
						copy(streamBuf, streamBuf[first:])
						streamBuf = streamBuf[:len(streamBuf)-first]
					}
					break
				}
				flushNAL(streamBuf[first:second])
				copy(streamBuf, streamBuf[second:])
				streamBuf = streamBuf[:len(streamBuf)-second]
			}
		}
		if err != nil {
			if len(streamBuf) > 0 {
				flushNAL(streamBuf)
			}
			return
		}
	}
}

func annexBStartCodeLen(b []byte) int {
	if len(b) >= 4 && b[0] == 0 && b[1] == 0 && b[2] == 0 && b[3] == 1 {
		return 4
	}
	if len(b) >= 3 && b[0] == 0 && b[1] == 0 && b[2] == 1 {
		return 3
	}
	return 0
}

func findAnnexBStartCode(b []byte, offset int) int {
	for i := offset; i+2 < len(b); i++ {
		if b[i] == 0 && b[i+1] == 0 {
			if b[i+2] == 1 {
				return i
			}
			if i+3 < len(b) && b[i+2] == 0 && b[i+3] == 1 {
				return i
			}
		}
	}
	return -1
}

func (d *DemoDriver) startAudioFFmpeg() (*ffmpegProc, error) {
	cmd := exec.Command(
		d.ffmpegPath,
		"-hide_banner",
		"-loglevel", "error",
		"-f", "s16le",
		"-ar", fmt.Sprintf("%d", demoSampleRate),
		"-ac", fmt.Sprintf("%d", demoChannels),
		"-i", "pipe:0",
		"-vn",
		"-c:a", "libopus",
		"-b:a", "32k",
		"-frame_duration", "20",
		"-application", "lowdelay",
		"-f", "ogg",
		"-page_duration", "20000",
		"pipe:1",
	)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}

	proc := &ffmpegProc{
		cmd:    cmd,
		stdin:  stdin,
		stdout: stdout,
		done:   make(chan struct{}),
	}
	go d.readOggOpusPackets(stdout, proc.done)
	return proc, nil
}

func (d *DemoDriver) readOggOpusPackets(r io.Reader, done chan struct{}) {
	defer close(done)

	var hdr [27]byte
	var pktBuf []byte
	pktIndex := 0

	for {
		if _, err := io.ReadFull(r, hdr[:]); err != nil {
			return
		}
		if hdr[0] != 'O' || hdr[1] != 'g' || hdr[2] != 'g' || hdr[3] != 'S' {
			return
		}
		numSegs := int(hdr[26])
		segTable := make([]byte, numSegs)
		if _, err := io.ReadFull(r, segTable); err != nil {
			return
		}
		bodyLen := 0
		for _, s := range segTable {
			bodyLen += int(s)
		}
		body := make([]byte, bodyLen)
		if _, err := io.ReadFull(r, body); err != nil {
			return
		}

		offset := 0
		for _, segLenB := range segTable {
			segLen := int(segLenB)
			pktBuf = append(pktBuf, body[offset:offset+segLen]...)
			offset += segLen

			if segLen < 255 {
				pktIndex++
				if pktIndex > 2 && len(pktBuf) > 0 {
					opusRaw := append([]byte(nil), pktBuf...)
					box := sdriver.AVBox{
						Data:       opusRaw,
						PTS:        d.relativePTS(time.Now()),
						Type:       1,
						IsKeyFrame: true,
					}
					select {
					case <-d.stopCh:
						return
					case d.audioCh <- box:
					default:
					}
				}
				pktBuf = pktBuf[:0]
			}
		}
	}
}

// ============================================================================
// 2. 控制事件分发与状态机处理
// ============================================================================

func (d *DemoDriver) eventLoop() {
	defer d.wg.Done()
	for {
		select {
		case <-d.stopCh:
			return
		case ev := <-d.ctrlCh:
			d.handleEvent(ev)
		}
	}
}

func (d *DemoDriver) handleEvent(ev sdriver.Event) {
	if ev == nil {
		return
	}

	switch ev.Type() {
	case sdriver.EVENT_TYPE_MCP_INPUT, sdriver.EVENT_TYPE_TEXT_MSG:
		return

	case sdriver.EVENT_TYPE_REQ_IDR:
		d.RequestIDR(true)
		return

	case sdriver.EVENT_TYPE_GET_CLIPBOARD:
		d.mu.Lock()
		copied := append([]byte(nil), d.clipboard...)
		d.mu.Unlock()
		select {
		case d.msgCh <- sdriver.ReceiveClipboardEvent{Content: copied}:
		default:
		}
		return

	case sdriver.EVENT_TYPE_SET_CLIPBOARD:
		var content []byte
		switch e := ev.(type) {
		case sdriver.SetClipboardEvent:
			content = e.Content
		case *sdriver.SetClipboardEvent:
			content = e.Content
		}
		// 立即唤醒 30fps 帧率，将剪贴板内容实时显示到 OCR 翻译文字区
		d.lastInputNs.Store(time.Now().UnixNano())
		d.mu.Lock()
		d.clipboard = append([]byte(nil), content...)
		d.customOCRText = sanitizeClipboardDisplay(string(content))
		d.triggerToneLocked(587.33, 60*time.Millisecond)
		d.mu.Unlock()
		return
	}

	d.lastInputNs.Store(time.Now().UnixNano())

	d.mu.Lock()
	defer d.mu.Unlock()

	switch e := ev.(type) {
	case sdriver.AbsMouseEvent:
		d.onAbsPointer(e.Action, e.PosX, e.PosY, e.Buttons)
	case *sdriver.AbsMouseEvent:
		d.onAbsPointer(e.Action, e.PosX, e.PosY, e.Buttons)

	case sdriver.MouseEvent:
		d.onRelMouse(e.Action, e.DX, e.DY, e.Buttons, e.WheelDeltaY)
	case *sdriver.MouseEvent:
		d.onRelMouse(e.Action, e.DX, e.DY, e.Buttons, e.WheelDeltaY)

	case sdriver.TouchEvent:
		d.onTouch(e.Action, e.PosX, e.PosY, e.Buttons)
	case *sdriver.TouchEvent:
		d.onTouch(e.Action, e.PosX, e.PosY, e.Buttons)

	case sdriver.ScrollEvent:
		d.onScroll(e.PosX, e.PosY, e.VScroll)
	case *sdriver.ScrollEvent:
		d.onScroll(e.PosX, e.PosY, e.VScroll)

	case sdriver.KeyEvent:
		if e.Action == sdriver.INPUT_ACTION_DOWN {
			d.lastKeyCode = e.KeyCode
			d.triggerToneLocked(523.25, 70*time.Millisecond)
		}
	case *sdriver.KeyEvent:
		if e.Action == sdriver.INPUT_ACTION_DOWN {
			d.lastKeyCode = e.KeyCode
			d.triggerToneLocked(523.25, 70*time.Millisecond)
		}

	case sdriver.TextEvent:
		if e.Text != "" {
			d.customOCRText = sanitizeClipboardDisplay(e.Text)
			d.clipboard = []byte(e.Text)
			d.triggerToneLocked(523.25, 70*time.Millisecond)
		}
	case *sdriver.TextEvent:
		if e.Text != "" {
			d.customOCRText = sanitizeClipboardDisplay(e.Text)
			d.clipboard = []byte(e.Text)
			d.triggerToneLocked(523.25, 70*time.Millisecond)
		}
	}
}

func sanitizeClipboardDisplay(s string) string {
	s = strings.ReplaceAll(s, "\r\n", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\t", " ")
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	var b strings.Builder
	hasPrintableASCII := false
	for _, r := range s {
		if r >= 32 && r <= 126 {
			b.WriteRune(r)
			if !unicode.IsSpace(r) {
				hasPrintableASCII = true
			}
		} else {
			b.WriteRune('?')
		}
	}
	if !hasPrintableASCII {
		return fmt.Sprintf("[NON-ASCII TEXT: %d RUNES]", len([]rune(s)))
	}
	return b.String()
}

func (d *DemoDriver) onAbsPointer(action uint8, posX, posY, buttons uint32) {
	d.cursorX = clamp(int(uint64(posX)*demoWidth/65536), 0, demoWidth-1)
	d.cursorY = clamp(int(uint64(posY)*demoHeight/65536), 0, demoHeight-1)
	d.hasCursor = true
	d.mouseButtons = buttons

	if action == sdriver.INPUT_ACTION_DOWN {
		d.triggerClickAtLocked(d.cursorX, d.cursorY)
	}
}

func (d *DemoDriver) onRelMouse(action uint8, dx, dy int32, buttons uint32, wheelY int16) {
	d.cursorX = clamp(d.cursorX+int(dx), 0, demoWidth-1)
	d.cursorY = clamp(d.cursorY+int(dy), 0, demoHeight-1)
	d.hasCursor = true
	d.mouseButtons = buttons

	if action == sdriver.INPUT_ACTION_DOWN {
		d.triggerClickAtLocked(d.cursorX, d.cursorY)
	}
	if wheelY != 0 {
		d.cycleOCRPresetLocked(wheelY)
	}
}

func (d *DemoDriver) onTouch(action uint8, posX, posY, buttons uint32) {
	x, y := int(posX), int(posY)
	if posX > demoWidth || posY > demoHeight {
		x = int(uint64(posX) * demoWidth / 65536)
		y = int(uint64(posY) * demoHeight / 65536)
	}
	d.cursorX = clamp(x, 0, demoWidth-1)
	d.cursorY = clamp(y, 0, demoHeight-1)
	d.hasCursor = true
	d.mouseButtons = buttons

	if action == sdriver.INPUT_ACTION_DOWN {
		d.triggerClickAtLocked(d.cursorX, d.cursorY)
	}
}

func (d *DemoDriver) onScroll(posX, posY uint32, vScroll int16) {
	if posX > 0 || posY > 0 {
		x, y := int(posX), int(posY)
		if posX > demoWidth || posY > demoHeight {
			x = int(uint64(posX) * demoWidth / 65536)
			y = int(uint64(posY) * demoHeight / 65536)
		}
		d.cursorX = clamp(x, 0, demoWidth-1)
		d.cursorY = clamp(y, 0, demoHeight-1)
		d.hasCursor = true
	}
	if vScroll != 0 {
		d.cycleOCRPresetLocked(vScroll)
	}
}

func (d *DemoDriver) cycleOCRPresetLocked(delta int16) {
	n := len(demoOCRPresets)
	if delta > 0 {
		d.ocrPreset = (d.ocrPreset + 1) % n
	} else {
		d.ocrPreset = (d.ocrPreset + n - 1) % n
	}
	// 清空用户自定义剪贴板文本，恢复预设轮替并替换设备侧剪贴板内容
	d.customOCRText = ""
	d.clipboard = []byte(demoOCRPresets[d.ocrPreset])
	d.triggerToneLocked(440.0, 50*time.Millisecond)
}

func (d *DemoDriver) triggerClickAtLocked(x, y int) {
	d.ripples = append(d.ripples, clickRipple{
		x:         x,
		y:         y,
		createdAt: time.Now(),
		color:     color.RGBA{56, 189, 248, 255},
	})

	// 1. 左上 OCR 多语言样张卡片 (x: 32..464, y: 72..276)
	// 点一下清空用户剪贴板文本，正常轮替预设并替换剪贴板文字
	if x >= 32 && x <= 464 && y >= 72 && y <= 276 {
		d.customOCRText = ""
		d.ocrPreset = (d.ocrPreset + 1) % len(demoOCRPresets)
		d.clipboard = []byte(demoOCRPresets[d.ocrPreset])
		d.triggerToneLocked(440.0, 80*time.Millisecond)
		return
	}

	// 2. 左下 4 键音频测试垫 (x: 48..448, y: 370..480)
	if x >= 48 && x <= 448 && y >= 370 && y <= 480 {
		padIdx := (x - 48) / 100
		if padIdx >= 0 && padIdx < 4 {
			notes := []float64{261.63, 329.63, 392.00, 523.25} // C4, E4, G4, C5
			d.activeNote = padIdx
			d.triggerToneLocked(notes[padIdx], 240*time.Millisecond)
			return
		}
	}

	// 3. 右下打靶互动区 (x: 496..928, y: 296..508)
	if x >= 496 && x <= 928 && y >= 296 && y <= 508 {
		d.clickCount++
		if math.Hypot(float64(x-d.targetX), float64(y-d.targetY)) <= 36 {
			d.triggerToneLocked(659.25, 130*time.Millisecond)
			d.targetX = 545 + ((d.clickCount*137 + x) % 330)
			d.targetY = 355 + ((d.clickCount*89 + y) % 120)
			d.ripples = append(d.ripples, clickRipple{
				x:         x,
				y:         y,
				createdAt: time.Now(),
				color:     color.RGBA{52, 211, 153, 255},
			})
		} else {
			d.triggerToneLocked(220.0, 55*time.Millisecond)
		}
	}
}

// ============================================================================
// 3. 视频合成与可变帧率推流循环
// ============================================================================

func (d *DemoDriver) videoLoop() {
	defer d.wg.Done()

	proc, err := d.startVideoFFmpeg()
	if err != nil {
		return
	}
	defer func() {
		proc.close()
	}()

	activeInterval := time.Second / demoActiveFPS
	idleInterval := time.Second / demoIdleFPS

	ticker := time.NewTicker(activeInterval)
	defer ticker.Stop()

	isIdleMode := false
	lastIDRRestart := time.Now()

	for {
		select {
		case <-d.stopCh:
			return
		case now := <-ticker.C:
			needIDR := d.idrRequested.Swap(false) || time.Since(lastIDRRestart) >= 5*time.Second
			if needIDR && time.Since(lastIDRRestart) > 300*time.Millisecond {
				proc.close()
				nextProc, err := d.startVideoFFmpeg()
				if err != nil {
					return
				}
				proc = nextProc
				lastIDRRestart = now
			}

			idle := time.Since(time.Unix(0, d.lastInputNs.Load())) > 2*time.Second
			if idle != isIdleMode {
				isIdleMode = idle
				if isIdleMode {
					ticker.Reset(idleInterval)
				} else {
					ticker.Reset(activeInterval)
				}
			}

			d.composeFrame(now, isIdleMode)

			if _, err := proc.stdin.Write(d.workCanvas.Pix); err != nil {
				proc.close()
				nextProc, restartErr := d.startVideoFFmpeg()
				if restartErr != nil {
					return
				}
				proc = nextProc
			}
		}
	}
}

func (d *DemoDriver) renderStaticBase() {
	fillRect(d.baseCanvas, 0, 0, demoWidth, demoHeight, color.RGBA{15, 23, 42, 255})
	fillRect(d.baseCanvas, 0, 0, demoWidth, 48, color.RGBA{30, 41, 59, 255})
	draw5x7String(d.baseCanvas, "SCRMUX VIRTUAL DEMO 960X540", 24, 16, 2, color.RGBA{148, 163, 184, 255})

	cardBg := color.RGBA{30, 41, 59, 255}
	cardBorder := color.RGBA{51, 65, 85, 255}
	cards := [][4]int{
		{32, 72, 432, 204},   // 左上：OCR 测试卡
		{496, 72, 432, 204},  // 右上：WebSR 超分对比区
		{32, 296, 432, 212},  // 左下：Audio 音频测试垫
		{496, 296, 432, 212}, // 右下：互动打靶游戏
	}
	for _, c := range cards {
		fillRect(d.baseCanvas, c[0], c[1], c[2], c[3], cardBg)
		strokeRect(d.baseCanvas, c[0], c[1], c[2], c[3], cardBorder)
	}

	// 右上 2px 高频棋盘格 + 色阶条
	for py := 125; py < 255; py += 2 {
		for px := 516; px < 696; px += 2 {
			if ((px + py) / 2 % 2) == 0 {
				fillRect(d.baseCanvas, px, py, 2, 2, color.RGBA{226, 232, 240, 255})
			} else {
				fillRect(d.baseCanvas, px, py, 2, 2, color.RGBA{30, 41, 59, 255})
			}
		}
	}
	palette := []color.RGBA{
		{244, 63, 94, 255}, {251, 146, 60, 255}, {250, 204, 21, 255},
		{52, 211, 153, 255}, {56, 189, 248, 255}, {167, 139, 250, 255},
	}
	for i, col := range palette {
		fillRect(d.baseCanvas, 716+i*32, 125, 28, 60, col)
	}

	draw5x7String(d.baseCanvas, "OCR TRANSLATE CARD", 52, 90, 2, color.RGBA{250, 204, 21, 255})
	draw5x7String(d.baseCanvas, "SUPER-RESOLUTION TEST", 516, 90, 2, color.RGBA{56, 189, 248, 255})
	draw5x7String(d.baseCanvas, "AUDIO SYNTH PAD", 52, 314, 2, color.RGBA{167, 139, 250, 255})
	draw5x7String(d.baseCanvas, "INTERACTIVE TARGET", 516, 314, 2, color.RGBA{52, 211, 153, 255})
}

func (d *DemoDriver) composeFrame(now time.Time, idle bool) {
	draw.Draw(d.workCanvas, d.workCanvas.Bounds(), d.baseCanvas, image.Point{}, draw.Src)

	d.mu.Lock()
	defer d.mu.Unlock()

	seq := d.frameSeq.Add(1)

	// 1. 顶部延迟观测时钟
	clockStr := fmt.Sprintf("%s F:%05d", now.Format("15:04:05.0"), seq%100000)
	draw5x7String(d.workCanvas, clockStr, 690, 16, 2, color.RGBA{52, 211, 153, 255})

	// 2. 左上 OCR 文字展示区（支持 SetClipboard 实时文本替换与点击恢复轮替）
	presetColors := []color.RGBA{
		{56, 189, 248, 255},
		{250, 204, 21, 255},
		{244, 63, 94, 255},
	}
	fillRect(d.workCanvas, 52, 125, 392, 130, color.RGBA{15, 23, 42, 255})

	if d.customOCRText != "" {
		// 用户刚发送了 SetClipboardEvent：高亮边框并多行渲染用户文本
		accent := color.RGBA{52, 211, 153, 255}
		fillRect(d.workCanvas, 52, 125, 8, 130, accent)
		strokeRect(d.workCanvas, 52, 125, 392, 130, accent)
		draw5x7String(d.workCanvas, "CLIPBOARD LIVE", 280, 90, 2, accent)
		drawWrapped5x7String(d.workCanvas, d.customOCRText, 72, 138, 2, 30, 4, color.RGBA{248, 250, 252, 255})
		draw5x7String(d.workCanvas, "CLICK CARD TO ROTATE PRESETS", 72, 232, 2, color.RGBA{148, 163, 184, 255})
	} else {
		accent := presetColors[d.ocrPreset]
		fillRect(d.workCanvas, 52, 125, 8, 130, accent)
		draw5x7String(d.workCanvas, demoOCRPresets[d.ocrPreset], 72, 148, 2, accent)
		draw5x7String(d.workCanvas, "CLICK OR PASTE CLIPBOARD", 72, 184, 2, color.RGBA{203, 213, 225, 255})
		if d.lastKeyCode != 0 {
			draw5x7String(d.workCanvas, fmt.Sprintf("KEYCODE: %d", d.lastKeyCode), 72, 220, 2, color.RGBA{148, 163, 184, 255})
		}
	}

	// 3. 右上动态滑块
	barX := 716 + int((seq*4)%170)
	fillRect(d.workCanvas, barX, 205, 24, 48, color.RGBA{248, 250, 252, 255})

	// 4. 左下 4 键音频测试垫
	noteLabels := []string{"C4", "E4", "G4", "C5"}
	for i := 0; i < 4; i++ {
		bx := 48 + i*100
		bg := color.RGBA{51, 65, 85, 255}
		if len(d.tones) > 0 && d.activeNote == i {
			bg = color.RGBA{139, 92, 246, 255}
		}
		fillRect(d.workCanvas, bx, 370, 88, 110, bg)
		draw5x7String(d.workCanvas, noteLabels[i], bx+24, 415, 3, color.RGBA{248, 250, 252, 255})
	}

	// 5. 右下打靶目标与计数
	draw5x7String(d.workCanvas, fmt.Sprintf("HITS:%d", d.clickCount), 800, 314, 2, color.RGBA{248, 250, 252, 255})
	fillCircle(d.workCanvas, d.targetX, d.targetY, 28, color.RGBA{244, 63, 94, 255})
	fillCircle(d.workCanvas, d.targetX, d.targetY, 16, color.RGBA{248, 250, 252, 255})
	fillCircle(d.workCanvas, d.targetX, d.targetY, 6, color.RGBA{244, 63, 94, 255})

	// 6. 点击波纹
	kept := d.ripples[:0]
	for _, r := range d.ripples {
		age := now.Sub(r.createdAt).Seconds()
		if age > 0.45 {
			continue
		}
		radius := int(8 + age*70)
		strokeCircle(d.workCanvas, r.x, r.y, radius, r.color)
		kept = append(kept, r)
	}
	d.ripples = kept

	// 7. 虚拟指针
	if d.hasCursor && !idle {
		cursorCol := color.RGBA{250, 204, 21, 255}
		if d.mouseButtons != 0 {
			cursorCol = color.RGBA{56, 189, 248, 255}
		}
		fillCircle(d.workCanvas, d.cursorX, d.cursorY, 6, cursorCol)
		strokeCircle(d.workCanvas, d.cursorX, d.cursorY, 10, color.RGBA{15, 23, 42, 255})
	}
}

// ============================================================================
// 4. 20ms 音频 PCM 合成与推流循环
// ============================================================================

func (d *DemoDriver) audioLoop() {
	defer d.wg.Done()

	proc, err := d.startAudioFFmpeg()
	if err != nil {
		return
	}
	defer func() {
		proc.close()
	}()

	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()

	pcm := make([]int16, demoAudioFrame)
	rawBytes := make([]byte, demoAudioFrame*2)

	for {
		select {
		case <-d.stopCh:
			return
		case <-ticker.C:
			d.synthesizePCM(pcm)
			for i, v := range pcm {
				binary.LittleEndian.PutUint16(rawBytes[i*2:], uint16(v))
			}
			if _, err := proc.stdin.Write(rawBytes); err != nil {
				proc.close()
				nextProc, restartErr := d.startAudioFFmpeg()
				if restartErr != nil {
					return
				}
				proc = nextProc
			}
		}
	}
}

func (d *DemoDriver) triggerToneLocked(freq float64, dur time.Duration) {
	total := int(float64(demoSampleRate) * dur.Seconds())
	d.tones = append(d.tones, activeTone{
		freq:       freq,
		samplesRem: total,
		totalSamp:  total,
	})
}

func (d *DemoDriver) synthesizePCM(out []int16) {
	for i := range out {
		out[i] = 0
	}

	d.mu.Lock()
	defer d.mu.Unlock()

	if len(d.tones) == 0 {
		return
	}

	step := 2.0 * math.Pi / float64(demoSampleRate)
	kept := d.tones[:0]

	for i := range d.tones {
		t := &d.tones[i]
		for s := 0; s < len(out) && t.samplesRem > 0; s++ {
			progress := 1.0 - float64(t.samplesRem)/float64(t.totalSamp)
			env := math.Exp(-4.0 * progress)
			if progress < 0.05 {
				env *= progress / 0.05
			}
			sample := int32(out[s]) + int32(math.Sin(t.phase)*9000.0*env)
			if sample > 32767 {
				sample = 32767
			} else if sample < -32768 {
				sample = -32768
			}
			out[s] = int16(sample)
			t.phase += t.freq * step
			t.samplesRem--
		}
		if t.samplesRem > 0 {
			kept = append(kept, *t)
		}
	}
	d.tones = kept
}

// ============================================================================
// 5. 纯标准库轻量图形与完整 ASCII 点阵字体工具
// ============================================================================

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func fillRect(img *image.RGBA, x, y, w, h int, c color.RGBA) {
	r := image.Rect(x, y, x+w, y+h).Intersect(img.Bounds())
	draw.Draw(img, r, &image.Uniform{c}, image.Point{}, draw.Src)
}

func strokeRect(img *image.RGBA, x, y, w, h int, c color.RGBA) {
	fillRect(img, x, y, w, 1, c)
	fillRect(img, x, y+h-1, w, 1, c)
	fillRect(img, x, y, 1, h, c)
	fillRect(img, x+w-1, y, 1, h, c)
}

func fillCircle(img *image.RGBA, cx, cy, r int, c color.RGBA) {
	r2 := r * r
	for dy := -r; dy <= r; dy++ {
		for dx := -r; dx <= r; dx++ {
			if dx*dx+dy*dy <= r2 {
				px, py := cx+dx, cy+dy
				if px >= 0 && px < img.Bounds().Dx() && py >= 0 && py < img.Bounds().Dy() {
					img.SetRGBA(px, py, c)
				}
			}
		}
	}
}

func strokeCircle(img *image.RGBA, cx, cy, r int, c color.RGBA) {
	outer2 := r * r
	inner2 := (r - 2) * (r - 2)
	for dy := -r; dy <= r; dy++ {
		for dx := -r; dx <= r; dx++ {
			d2 := dx*dx + dy*dy
			if d2 <= outer2 && d2 >= inner2 {
				px, py := cx+dx, cy+dy
				if px >= 0 && px < img.Bounds().Dx() && py >= 0 && py < img.Bounds().Dy() {
					img.SetRGBA(px, py, c)
				}
			}
		}
	}
}

var glyph5x7 = map[rune][7]uint8{
	'0':  {0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E},
	'1':  {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'2':  {0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F},
	'3':  {0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E},
	'4':  {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02},
	'5':  {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E},
	'6':  {0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E},
	'7':  {0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08},
	'8':  {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E},
	'9':  {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C},
	'A':  {0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'B':  {0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E},
	'C':  {0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E},
	'D':  {0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C},
	'E':  {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F},
	'F':  {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10},
	'G':  {0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F},
	'H':  {0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'I':  {0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'J':  {0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C},
	'K':  {0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11},
	'L':  {0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F},
	'M':  {0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11},
	'N':  {0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11},
	'O':  {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'P':  {0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10},
	'Q':  {0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D},
	'R':  {0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11},
	'S':  {0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E},
	'T':  {0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04},
	'U':  {0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'V':  {0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04},
	'W':  {0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0A},
	'X':  {0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11},
	'Y':  {0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04},
	'Z':  {0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F},
	':':  {0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00},
	';':  {0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x08},
	'.':  {0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C},
	',':  {0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08},
	'!':  {0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04},
	'?':  {0x0E, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04},
	'-':  {0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00},
	'_':  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F},
	'/':  {0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10},
	'(':  {0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02},
	')':  {0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08},
	'[':  {0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E},
	']':  {0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E},
	'+':  {0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00},
	'=':  {0x00, 0x00, 0x1F, 0x00, 0x1F, 0x00, 0x00},
	'@':  {0x0E, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0E},
	'#':  {0x0A, 0x0A, 0x1F, 0x0A, 0x1F, 0x0A, 0x0A},
	'$':  {0x04, 0x0F, 0x14, 0x0E, 0x05, 0x1E, 0x04},
	'%':  {0x19, 0x1A, 0x02, 0x04, 0x08, 0x0B, 0x13},
	'&':  {0x0C, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0D},
	'*':  {0x00, 0x0A, 0x04, 0x1F, 0x04, 0x0A, 0x00},
	'<':  {0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02},
	'>':  {0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08},
	'\'': {0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00},
	'"':  {0x0A, 0x0A, 0x00, 0x00, 0x00, 0x00, 0x00},
	' ':  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
}

func draw5x7String(img *image.RGBA, s string, x, y, scale int, c color.RGBA) {
	cx := x
	for _, ch := range s {
		if ch >= 'a' && ch <= 'z' {
			ch = ch - 'a' + 'A'
		}
		g, ok := glyph5x7[ch]
		if !ok {
			g = glyph5x7['?']
		}
		for row := 0; row < 7; row++ {
			for col := 0; col < 5; col++ {
				if (g[row]>>(4-col))&1 == 1 {
					fillRect(img, cx+col*scale, y+row*scale, scale, scale, c)
				}
			}
		}
		cx += 6 * scale
	}
}

func drawWrapped5x7String(img *image.RGBA, s string, x, y, scale, maxCols, maxLines int, c color.RGBA) {
	runes := []rune(s)
	lineHeight := 10 * scale
	for line := 0; line < maxLines && len(runes) > 0; line++ {
		take := maxCols
		if take > len(runes) {
			take = len(runes)
		}
		chunk := string(runes[:take])
		runes = runes[take:]
		if line == maxLines-1 && len(runes) > 0 && take >= 3 {
			chunk = chunk[:take-3] + "..."
		}
		draw5x7String(img, chunk, x, y+line*lineHeight, scale, c)
	}
}
