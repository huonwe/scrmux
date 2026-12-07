package linuxDriver

import "os/exec"

func GetDevices() ([]LinuxDevice, error) {
	if hasFFmpeg() && hasXvfb() {
		return []LinuxDevice{
			{
				DeviceID: "Linux Desktop",
				IP:       "127.0.0.1",
				Port:     0,
			},
		}, nil
	}
	return nil, nil
}

func hasXvfb() bool {
	if _, err := exec.LookPath("Xvfb"); err == nil {
		return true
	}
	return false
}

func hasFFmpeg() bool {
	if _, err := exec.LookPath("ffmpeg"); err == nil {
		return true
	}
	return false
}
