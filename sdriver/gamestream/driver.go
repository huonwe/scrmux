package gamestream

import (
	"fmt"
	"net"
	"scrmux/consts"
	"scrmux/sdriver"
	"sync"
	"time"
)

var _ sdriver.SDriver = (*Driver)(nil)

type Driver struct {
	cfg       *streamConfig
	httpSess  *httpSession
	rtsp      *rtspResult
	ctrl      *controlStream
	videoConn *net.UDPConn
	audioConn *net.UDPConn
	videoAddr *net.UDPAddr
	audioAddr *net.UDPAddr

	videoChan   chan sdriver.AVBox
	audioChan   chan sdriver.AVBox
	msgChan     chan sdriver.Event
	controlChan chan sdriver.Event

	meta      sdriver.MediaMeta
	startTime time.Time

	startOnce sync.Once
	stopOnce  sync.Once
	done      chan struct{}

	mu         sync.RWMutex
	lastVPS    []byte
	lastSPS    []byte
	lastPPS    []byte
	lastIDR    []byte
	lastIDRReq time.Time
	inputMu    sync.Mutex
	modifiers  byte
	padArrived [4]bool

	absButtons   uint32        // 当前已按下的绝对鼠标按钮状态
	keyHoldDelay time.Duration // 单次按键按下到抬起的保持时间，默认 8ms
	keyInterval  time.Duration // 相邻字符之间的间隔时间，默认 12ms
}

// New initializes a GameStream / Sunshine streaming session (HTTP launch + RTSP handshake).
func New(config map[string]string) (*Driver, error) {
	cfg, err := parseConfig(config)
	if err != nil {
		return nil, err
	}
	store, err := loadOrCreateAuth()
	if err != nil {
		return nil, fmt.Errorf("gamestream: init auth: %w", err)
	}
	hs, err := newHTTPSession(cfg, store)
	if err != nil {
		return nil, err
	}
	rtsp, err := performRTSPHandshake(hs, cfg)
	if err != nil {
		_ = hs.cancel()
		return nil, fmt.Errorf("gamestream: rtsp handshake failed: %w", err)
	}

	videoAddr, err := net.ResolveUDPAddr("udp", net.JoinHostPort(cfg.ip, itoa(rtsp.videoPort)))
	if err != nil {
		_ = hs.cancel()
		return nil, fmt.Errorf("gamestream: resolve video address: %w", err)
	}
	audioAddr := &net.UDPAddr{IP: videoAddr.IP, Port: rtsp.audioPort, Zone: videoAddr.Zone}
	network := "udp4"
	if videoAddr.IP.To4() == nil {
		network = "udp6"
	}
	videoConn, err := net.ListenUDP(network, nil)
	if err != nil {
		_ = hs.cancel()
		return nil, err
	}
	_ = videoConn.SetReadBuffer(4 * 1024 * 1024)
	audioConn, err := net.ListenUDP(network, nil)
	if err != nil {
		_ = videoConn.Close()
		_ = hs.cancel()
		return nil, err
	}
	_ = audioConn.SetReadBuffer(512 * 1024)

	controlV2 := (rtsp.encryptionEnabled & ssEncControlV2) != 0
	ctrlEnc := hs.appVersionAtLeast(7, 1, 431) || controlV2
	ctrl, err := startControlStream(cfg.ip, rtsp.controlPort, rtsp.controlConnectData, hs.rikey, ctrlEnc, controlV2)
	if err != nil {
		_ = videoConn.Close()
		_ = audioConn.Close()
		_ = hs.cancel()
		return nil, fmt.Errorf("gamestream: control stream failed: %w", err)
	}

	return &Driver{
		cfg:         cfg,
		httpSess:    hs,
		rtsp:        rtsp,
		ctrl:        ctrl,
		videoConn:   videoConn,
		audioConn:   audioConn,
		videoAddr:   videoAddr,
		audioAddr:   audioAddr,
		videoChan:   make(chan sdriver.AVBox, 2),
		audioChan:   make(chan sdriver.AVBox, 2),
		msgChan:     make(chan sdriver.Event, 10),
		controlChan: make(chan sdriver.Event, 2),
		meta: sdriver.MediaMeta{
			VideoCodec: cfg.codec,
			AudioCodec: consts.CODEC_TYPE_OPUS,
			Width:      uint32(cfg.width),
			Height:     uint32(cfg.height),
			FPS:        uint32(cfg.fps),
		},
		done: make(chan struct{}),
	}, nil
}

func (d *Driver) GetReceivers() (<-chan sdriver.AVBox, <-chan sdriver.AVBox, chan sdriver.Event, chan sdriver.Event) {
	return d.videoChan, d.audioChan, d.msgChan, d.controlChan
}

func (d *Driver) Start() error {
	d.startOnce.Do(func() {
		d.startTime = time.Now()
		go d.videoLoop(d.videoConn, d.videoAddr, d.rtsp, d.httpSess.rikey)
		go d.audioLoop(d.audioConn, d.audioAddr, d.rtsp, d.httpSess.rikey, d.httpSess.rikeyID)
	})
	return nil
}

func (d *Driver) Pause() {}

func (d *Driver) RequestIDR(force bool) {
	// Never replay a stale cached IDR into the live stream (which would cause the
	// video to jump backward in time). Always ask the host for a fresh IDR frame,
	// throttled to at most once every 500ms unless force is true.
	d.mu.Lock()
	now := time.Now()
	shouldSend := force || now.Sub(d.lastIDRReq) >= 500*time.Millisecond
	if shouldSend {
		d.lastIDRReq = now
	}
	d.mu.Unlock()

	if shouldSend && d.ctrl != nil {
		_ = d.ctrl.requestIDR()
	}
}

func (d *Driver) Capabilities() sdriver.DriverCaps {
	return sdriver.DriverCaps{
		Platform:  sdriver.PLATFORM_WINDOWS,
		Abilities: sdriver.ABILITY_CAN_VIDEO | sdriver.ABILITY_CAN_AUDIO | sdriver.ABILITY_CAN_INPUT,
		Protocol:  sdriver.PROTOCOL_SUNSHINE,
	}
}

func (d *Driver) MediaMeta() sdriver.MediaMeta {
	return d.meta
}

func (d *Driver) Stop() {
	d.stopOnce.Do(func() {
		close(d.done)
		if d.ctrl != nil {
			d.ctrl.close()
		}
		if d.videoConn != nil {
			_ = d.videoConn.Close()
		}
		if d.audioConn != nil {
			_ = d.audioConn.Close()
		}
		if d.httpSess != nil {
			_ = d.httpSess.cancel()
		}
		close(d.controlChan)
	})
}
