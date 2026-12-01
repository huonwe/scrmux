package android

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"scrmux/utils"
	"strings"
)

func ExecADB(args ...string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.Command(adbPath, args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

type adbDevice struct {
	serial string
	state  string
}

func listADBDevicesContext(ctx context.Context) ([]adbDevice, error) {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return nil, err
	}
	output, err := exec.CommandContext(ctx, adbPath, "devices", "-l").CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("adb devices: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return parseADBDevices(string(output)), nil
}

func parseADBDevices(output string) []adbDevice {
	var devices []adbDevice
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "List of devices") || strings.HasPrefix(line, "*") {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) >= 2 {
			devices = append(devices, adbDevice{serial: parts[0], state: parts[1]})
		}
	}
	return devices
}

// GetDevices returns the devices currently reported by ADB.
func GetDevices() ([]AndroidDevice, error) {
	devices, err := listADBDevicesContext(context.Background())
	if err != nil {
		return nil, err
	}
	var result []AndroidDevice
	for _, device := range devices {
		status := device.state
		switch status {
		case "device":
			status = "connected"
		case "offline", "unauthorized":
		default:
			continue
		}
		result = append(result, AndroidDevice{DeviceID: device.serial, Status: status})
	}
	return result, nil
}

// ConnectDevice connects to a device via TCP/IP
func ConnectDevice(address string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.Command(adbPath, "connect", address)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("adb connect failed: %v, output: %s", err, string(output))
	}
	for _, line := range strings.Split(string(output), "\n") {
		line = strings.TrimSpace(line)
		if line == "connected to "+address || line == "already connected to "+address {
			return nil
		}
	}
	return fmt.Errorf("adb connect failed: %s", strings.TrimSpace(string(output)))
}

// PairDevice pairs with a device using a pairing code
func PairDevice(address, code string) error {
	return PairDeviceContext(context.Background(), address, code)
}

func PairDeviceContext(ctx context.Context, address, code string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, adbPath, "pair", address, code)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("adb pair failed: %v, output: %s", err, string(output))
	}
	if !strings.Contains(string(output), "Successfully paired") {
		return fmt.Errorf("adb pair failed: %s", string(output))
	}
	return nil
}
