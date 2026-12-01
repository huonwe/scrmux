package android

import "scrmux/consts"

type AndroidDevice struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
	Status   string `json:"status"`
}

func (d AndroidDevice) GetType() string {
	return consts.DEVICE_TYPE_ANDROID
}

func (d AndroidDevice) GetDeviceID() string {
	return d.DeviceID
}

func (d AndroidDevice) GetIP() string {
	return d.IP
}

func (d AndroidDevice) GetPort() int {
	return d.Port
}

func (d AndroidDevice) GetStatus() string {
	return d.Status
}
