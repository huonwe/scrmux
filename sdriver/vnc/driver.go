package vnc

import (
	"fmt"
	"os/exec"
	"scrmux/consts"
	"scrmux/sdriver"
	"sync"
	"sync/atomic"
	"time"
)

var _ sdriver.SDriver = (*Driver)(nil)

type Driver struct {
	cfg *vncConfig
	rfb *rfbClient

	videoChan   chan sdriver.AVBox
	audioChan   chan sdriver.AVBox
	msgChan     chan sdriver.Event
	controlChan chan sdriver.Event

	meta      sdriver.MediaMeta
	startTime time.Time

	startOnce sync.Once
	stopOnce  sync.Once
	done      chan struct{}

	// Framebuffer 状态（32-bit BGRA）
	fbMu        sync.RWMutex
	fbWidth     int
	fbHeight    int
	framebuffer []byte
	fbDirty     atomic.Bool
	resizeCh    chan struct{}

	// 编码与 IDR 缓存状态
	codecMu    sync.RWMutex
	lastSPS    []byte
	lastPPS    []byte
	lastIDR    []byte
	lastVPS    []byte
	lastIDRReq time.Time
	forceIDR   atomic.Bool

	// 输入状态
	inputMu        sync.Mutex
	mouseX         uint16
	mouseY         uint16
	buttonMask     uint8
	touchDown      bool
	activeMods     uint8
	pressedKeySyms map[uint32]uint32 // e.KeyCode -> 实际发送的 KeySym
}

// New 初始化 VNC 会话（TCP 建连 + RFB 3.8 鉴权与分辨率协商）。
func New(config map[string]string) (*Driver, error) {
	cfg, err := parseConfig(config)
	if err != nil {
		return nil, err
	}
	rfb, err := dialRFB(cfg)
	if err != nil {
		return nil, err
	}

	fbSize := rfb.width * rfb.height * 4
	if fbSize <= 0 {
		rfb.close()
		return nil, fmt.Errorf("vnc: invalid initial framebuffer size %dx%d", rfb.width, rfb.height)
	}

	_, err = exec.LookPath("ffmpeg")
	if err != nil {
		rfb.close()
		return nil, fmt.Errorf("vnc: ffmpeg not found in PATH")
	}

	d := &Driver{
		cfg:         cfg,
		rfb:         rfb,
		videoChan:   make(chan sdriver.AVBox, 2),
		audioChan:   make(chan sdriver.AVBox, 2),
		msgChan:     make(chan sdriver.Event, 10),
		controlChan: make(chan sdriver.Event, 2),
		meta: sdriver.MediaMeta{
			VideoCodec: consts.CODEC_TYPE_H264,
			Width:      uint32(rfb.width),
			Height:     uint32(rfb.height),
			FPS:        uint32(cfg.fps),
		},
		done:        make(chan struct{}),
		fbWidth:     rfb.width,
		fbHeight:    rfb.height,
		framebuffer: make([]byte, fbSize),
		resizeCh:    make(chan struct{}, 1),
		mouseX:      uint16(rfb.width / 2),
		mouseY:      uint16(rfb.height / 2),
	}
	d.forceIDR.Store(true)
	return d, nil
}

func (d *Driver) GetReceivers() (<-chan sdriver.AVBox, <-chan sdriver.AVBox, chan sdriver.Event, chan sdriver.Event) {
	return d.videoChan, d.audioChan, d.msgChan, d.controlChan
}

func (d *Driver) Start() error {
	d.startOnce.Do(func() {
		d.startTime = time.Now()
		// 立即请求首帧全量画面
		_ = d.rfb.sendFramebufferUpdateRequest(false, 0, 0, uint16(d.fbWidth), uint16(d.fbHeight))
		go d.rfbReadLoop()
		go d.videoEncodeLoop()
	})
	return nil
}

func (d *Driver) Pause() {}

func (d *Driver) RequestIDR(force bool) {
	d.codecMu.Lock()
	now := time.Now()
	shouldSend := force || now.Sub(d.lastIDRReq) >= 500*time.Millisecond
	if shouldSend {
		d.lastIDRReq = now
	}
	cachedIDR := append([]byte(nil), d.lastIDR...)
	d.codecMu.Unlock()

	if !shouldSend {
		return
	}

	if len(cachedIDR) > 0 {
		select {
		case d.videoChan <- sdriver.AVBox{
			Data:       cachedIDR,
			PTS:        uint64(time.Since(d.startTime).Microseconds()),
			Type:       0,
			IsKeyFrame: true,
		}:
		case <-d.done:
		}
		return
	}

	d.forceIDR.Store(true)
}
func (d *Driver) Capabilities() sdriver.DriverCaps {
	return sdriver.DriverCaps{
		Abilities: sdriver.ABILITY_CAN_VIDEO | sdriver.ABILITY_CAN_INPUT, // CanVideo
		Platform:  sdriver.PLATFORM_LINUX,                                // Linux
		Protocol:  sdriver.PROTOCOL_VNC,                                  // VNC
	}
}

func (d *Driver) MediaMeta() sdriver.MediaMeta {
	d.fbMu.RLock()
	meta := d.meta
	d.fbMu.RUnlock()
	return meta
}

func (d *Driver) Stop() {
	d.stopOnce.Do(func() {
		close(d.done)
		if d.rfb != nil {
			d.rfb.close()
		}
		close(d.controlChan)
	})
}
