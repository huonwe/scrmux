package sdriver

const (
	DEVICE_TYPE_SUNSHINE        string = "sunshine"
	DEVICE_TYPE_LINUX           string = "linux"
	DEVICE_TYPE_ANDROID         string = "android"
	DEVICE_TYPE_DUMMY           string = "dummy"
	DEVICE_TYPE_ROCKCHIP_HDMIRX string = "rockchip-hdmirx"
	DEVICE_TYPE_GAMESTREAM      string = "gamestream"
)

type Device struct {
	DeviceType                  string `json:"device_type"`
	DeviceID                    string `json:"device_id"`
	DeviceIP                    string `json:"device_ip"`
	DevicePort                  int    `json:"device_port"`
	DeviceHasPairingCredentials bool   `json:"device_has_pairing_credentials"`
	DeviceAvailability          string `json:"device_availability"`
}
