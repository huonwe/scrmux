package linuxDriver

type LinuxDevice struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
}

func (d LinuxDevice) GetType() string {
	return "linux"
}

func (d LinuxDevice) GetDeviceID() string {
	return d.DeviceID
}

func (d LinuxDevice) GetIP() string {
	return d.IP
}

func (d LinuxDevice) GetPort() int {
	return d.Port
}
