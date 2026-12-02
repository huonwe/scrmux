package scrcpy

import (
	"context"
	"fmt"
	"net"
	"net/netip"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"time"

	"scrmux/consts"
	"scrmux/utils"
)

type AndroidDevice struct {
	DeviceID       string `json:"device_id"`
	IP             string `json:"device_ip"`
	Port           int    `json:"device_port"`
	DeviceADBState string `json:"device_adb_state"`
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
		result = append(result, AndroidDevice{DeviceID: device.serial, DeviceADBState: device.state})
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

type DiscoveredService struct {
	DeviceID  string `json:"device_id"`
	IP        string `json:"device_ip"`
	Port      int    `json:"device_port"`
	Service   string `json:"device_service"`
	Connected bool   `json:"device_connected"`
}

// FindAndroidDevices discovers Android wireless pairing and connection services.
func FindAndroidDevices(ctx context.Context) ([]DiscoveredService, error) {
	return findAndroidDevices(ctx, utils.DiscoverMDNS, listADBDevicesContext, 2*time.Second)
}

func findAndroidDevices(ctx context.Context, query func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error), listADB func(context.Context) ([]adbDevice, error), timeout time.Duration) ([]DiscoveredService, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	services := []struct {
		name string
		kind string
	}{
		{"_adb-tls-pairing._tcp", "pairing"},
		{"_adb-tls-connect._tcp", "connect"},
		{"_adb._tcp", "connect"},
	}
	type result struct {
		devices []DiscoveredService
		service string
		err     error
	}
	results := make(chan result, len(services))
	for _, service := range services {
		go func(name, kind string) {
			entries, err := query(ctx, name, timeout)
			if err != nil {
				results <- result{err: fmt.Errorf("browse %s: %w", name, err)}
				return
			}
			var devices []DiscoveredService
			for _, entry := range entries {
				devices = append(devices, discoveredServices(entry, name, kind)...)
			}
			results <- result{devices: devices, service: name}
		}(service.name, service.kind)
	}
	devices := make([]DiscoveredService, 0)
	seen := make(map[DiscoveredService]bool)
	tlsServices := make(map[DiscoveredService]bool)
	for range services {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case result := <-results:
			if result.err != nil {
				return nil, result.err
			}
			for _, device := range result.devices {
				if result.service == "_adb-tls-connect._tcp" {
					tlsServices[device] = true
				}
				if !seen[device] {
					seen[device] = true
					devices = append(devices, device)
				}
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	adbDevices, err := listADB(ctx)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, fmt.Errorf("list connected Android devices: %w", err)
	}
	addresses := make(map[netip.AddrPort]bool)
	serviceNames := make(map[string]bool)
	for _, device := range adbDevices {
		if device.state != "device" {
			continue
		}
		if address, err := netip.ParseAddrPort(device.serial); err == nil {
			addresses[netip.AddrPortFrom(normalizeDiscoveryIP(address.Addr()), address.Port())] = true
		} else {
			serviceNames[strings.ToLower(strings.TrimSuffix(device.serial, "."))] = true
		}
	}
	for i := range devices {
		device := &devices[i]
		if device.Service != "connect" {
			continue
		}
		service := strings.ToLower(device.DeviceID + "._adb-tls-connect._tcp")
		device.Connected = tlsServices[*device] && (serviceNames[service] || serviceNames[service+".local"])
		if ip, err := netip.ParseAddr(device.IP); err == nil {
			device.Connected = device.Connected || addresses[netip.AddrPortFrom(normalizeDiscoveryIP(ip), uint16(device.Port))]
		}
	}
	sort.Slice(devices, func(i, j int) bool {
		if devices[i].Service != devices[j].Service {
			return devices[i].Service < devices[j].Service
		}
		if devices[i].Connected != devices[j].Connected {
			return !devices[i].Connected
		}
		if devices[i].DeviceID != devices[j].DeviceID {
			return devices[i].DeviceID < devices[j].DeviceID
		}
		if devices[i].IP != devices[j].IP {
			return devices[i].IP < devices[j].IP
		}
		return devices[i].Port < devices[j].Port
	})
	return devices, nil
}

func normalizeDiscoveryIP(ip netip.Addr) netip.Addr {
	ip = ip.Unmap()
	if zone := ip.Zone(); zone != "" {
		if _, err := strconv.Atoi(zone); err == nil {
			return ip
		}
		if iface, err := net.InterfaceByName(zone); err == nil {
			if index, err := utils.IPv6InterfaceIndex(*iface); err == nil {
				ip = ip.WithZone(strconv.Itoa(index))
			}
		}
	}
	return ip
}

func discoveredServices(entry utils.MDNSEntry, service, kind string) []DiscoveredService {
	if entry.Port < 1 || entry.Port > 65535 {
		return nil
	}
	fullName := strings.TrimSuffix(entry.Name, ".")
	suffix := "." + service + ".local"
	if !strings.HasSuffix(strings.ToLower(fullName), strings.ToLower(suffix)) {
		return nil
	}
	name := fullName[:len(fullName)-len(suffix)]
	if name == "" {
		return nil
	}
	devices := make([]DiscoveredService, 0, len(entry.Addresses))
	for _, ip := range entry.Addresses {
		devices = append(devices, DiscoveredService{DeviceID: name, IP: ip, Port: entry.Port, Service: kind})
	}
	return devices
}
