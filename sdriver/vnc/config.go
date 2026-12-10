package vnc

import (
	"fmt"
	"log"
	"scrmux/sdriver"
	"strconv"
	"strings"
)

func parseCodec(raw string, def string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return def, nil
	}
	switch raw {
	case "h264", "h265":
		return raw, nil
	default:
		return "", fmt.Errorf("vnc: invalid video_codec %q", raw)
	}
}

func ConfigDescription() []sdriver.ConfigParamDescription {
	return []sdriver.ConfigParamDescription{
		// {Name: "device_ip", Type: "string", Required: false, Default: "127.0.0.1", Badge: true, Description: "VNC server IP address"},
		// {Name: "device_port", Type: "integer", Required: false, Default: 5900, Description: "VNC server port"},
		// {Name: "vnc_password", Type: "string", Required: false, Default: "", Description: "VNC server password"},
		// {Name: "video_codec", Type: "string", Required: true, Default: "h264", Options: []string{"h264", "h265"}, Description: "video codec"},
		{Name: "frame_rate", Type: "integer", Required: true, Default: 60, Options: []string{"30", "60", "90", "120"}, Description: "stream frame rate"},
		{Name: "video_bit_rate", Type: "slider", Required: true, Default: 10, Min: 1, Max: 100, Step: 1, Unit: "Mbps", Badge: true, Description: "video bit rate"},
	}
}

type vncConfig struct {
	ip          string
	port        int
	password    string
	fps         int
	bitrate     int // kbps
	video_codec string
	shared      bool
	viewOnly    bool
}

func parseConfig(cfg map[string]string) (*vncConfig, error) {
	log.Println("Parsing VNC config", cfg)
	codec, err := parseCodec(cfg["video_codec"], "h264")
	if err != nil {
		return nil, err
	}

	fps, err := positiveInt(cfg["frame_rate"], 30, "frame_rate")
	if err != nil {
		return nil, err
	}
	if fps > 120 {
		fps = 120
	}

	bitrate, err := parseBitrateKbps(cfg["video_bit_rate"], 8000)
	if err != nil {
		return nil, err
	}

	ip := strings.TrimSpace(cfg["device_ip"])
	if ip == "" {
		return nil, fmt.Errorf("vnc: device_ip is required")
	}

	port, err := positiveInt(cfg["device_port"], 5900, "device_port")
	if err != nil {
		return nil, err
	}

	password := cfg["vnc_password"]

	return &vncConfig{
		ip:          ip,
		port:        port,
		password:    password,
		video_codec: codec,
		fps:         fps,
		bitrate:     bitrate,
		shared:      parseBool(cfg["shared"], true),
		viewOnly:    parseBool(cfg["view_only"], false),
	}, nil
}

func positiveInt(raw string, def int, name string) (int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return def, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return 0, fmt.Errorf("vnc: invalid %s %q", name, raw)
	}
	return v, nil
}

func parseBitrateKbps(raw string, def int) (int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return def, nil
	}
	if strings.HasSuffix(raw, "M") {
		raw = strings.TrimSuffix(raw, "M")
		v, err := strconv.Atoi(raw)
		if err != nil || v <= 0 {
			return 0, fmt.Errorf("vnc: invalid video_bit_rate %q", raw)
		}
		return v * 1000, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return 0, fmt.Errorf("vnc: invalid video_bit_rate %q", raw)
	}
	// 与 gamestream 保持一致：<= 500 视为 Mbps，否则视为 kbps
	if v <= 500 {
		return v * 1000, nil
	}
	return v, nil
}

func parseBool(raw string, def bool) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return def
	}
}
