package vnc

import (
	"scrmux/consts"
)

type Device struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
}

func (d Device) GetType() string     { return consts.DEVICE_TYPE_VNC }
func (d Device) GetDeviceID() string { return d.DeviceID }
func (d Device) GetIP() string       { return d.IP }
func (d Device) GetPort() int        { return d.Port }

// GetDevices reports the local HDMI RX on an RK3588 board.
func GetDevices() ([]Device, error) {
	// hostname, err := os.Hostname()
	// if err != nil {
	// 	return nil, err
	// }

	// return []Device{{
	// 	DeviceID: hostname,
	// 	IP:       "127.0.0.1",
	// 	Port:     5900,
	// }}, nil
	return nil, nil
}
