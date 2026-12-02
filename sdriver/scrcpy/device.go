package scrcpy

import (
	"context"
	"errors"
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

func DisconnectDevice(address string) error {
	return disconnectDeviceContext(context.Background(), address)
}

func disconnectDeviceContext(ctx context.Context, address string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, adbPath, "disconnect", address)
	output, err := cmd.CombinedOutput()
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("adb disconnect: %w", ctx.Err())
		}
		return fmt.Errorf("adb disconnect failed: %w, output: %s", err, string(output))
	}
	return nil
}

// ConnectDevice connects to a device via TCP/IP
func ConnectDevice(address string) error {
	return connectDeviceContext(context.Background(), address)
}

func connectDeviceContext(ctx context.Context, address string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, adbPath, "connect", address)
	output, err := cmd.CombinedOutput()
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("adb connect: %w", ctx.Err())
		}
		return fmt.Errorf("adb connect failed: %w, output: %s", err, string(output))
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
		if ctx.Err() != nil {
			return fmt.Errorf("adb pair: %w", ctx.Err())
		}
		return fmt.Errorf("adb pair failed: %w, output: %s", err, string(output))
	}
	if !strings.Contains(string(output), "Successfully paired") {
		return fmt.Errorf("adb pair failed: %s", string(output))
	}
	return nil
}

func ConnectDevicesContext(ctx context.Context, addresses []string) error {
	return tryAndroidAddresses(ctx, addresses, connectDeviceContext, nil)
}

func PairDevicesContext(ctx context.Context, addresses []string, code string) error {
	return tryAndroidAddresses(ctx, addresses, func(ctx context.Context, address string) error {
		return PairDeviceContext(ctx, address, code)
	}, isADBTransportFailure)
}

func tryAndroidAddresses(ctx context.Context, addresses []string, run func(context.Context, string) error, retry func(error) bool) error {
	var failures []error
	for i, address := range addresses {
		if err := ctx.Err(); err != nil {
			return err
		}
		attempt := ctx
		cancel := func() {}
		if len(addresses) > 1 {
			timeout := 10 * time.Second
			if deadline, ok := ctx.Deadline(); ok {
				if budget := time.Until(deadline) / time.Duration(len(addresses)-i); budget < timeout {
					timeout = budget
				}
			}
			attempt, cancel = context.WithTimeout(ctx, timeout)
		}
		err := run(attempt, address)
		cancel()
		if err == nil {
			return nil
		}
		failures = append(failures, fmt.Errorf("%s: %w", address, err))
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if retry != nil && !retry(err) {
			break
		}
	}
	if len(failures) == 0 {
		return errors.New("no Android addresses provided")
	}
	return errors.Join(failures...)
}

func isADBTransportFailure(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	message := strings.ToLower(err.Error())
	for _, phrase := range []string{"connection refused", "connection timed out", "no route to host", "network is unreachable", "host is unreachable", "network unreachable", "cannot connect", "could not connect", "unable to connect", "failed to connect"} {
		if strings.Contains(message, phrase) {
			return true
		}
	}
	return false
}

type DiscoveredService struct {
	DeviceID  string   `json:"device_id"`
	IP        string   `json:"device_ip"`
	IPv6      string   `json:"device_ipv6,omitempty"`
	Addresses []string `json:"device_addresses"`
	Port      int      `json:"device_port"`
	Service   string   `json:"device_service"`
	Connected bool     `json:"device_connected"`
	tls       bool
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
				for _, device := range discoveredServices(entry, name, kind) {
					device.tls = name == "_adb-tls-connect._tcp"
					devices = append(devices, device)
				}
			}
			results <- result{devices: devices}
		}(service.name, service.kind)
	}
	devices := make([]DiscoveredService, 0)
	for range services {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case result := <-results:
			if result.err != nil {
				return nil, result.err
			}
			for _, device := range result.devices {
				for i := 0; i < len(devices); {
					existing := devices[i]
					if existing.DeviceID == device.DeviceID && existing.Service == device.Service &&
						existing.Port == device.Port &&
						(addressesContain(existing.Addresses, device.Addresses) || addressesContain(device.Addresses, existing.Addresses)) {
						device.Addresses = append(device.Addresses, existing.Addresses...)
						device.tls = device.tls || existing.tls
						devices = append(devices[:i], devices[i+1:]...)
						i = 0
					} else {
						i++
					}
				}
				device.setAddresses()
				devices = append(devices, device)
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
		device.Connected = device.tls && (serviceNames[service] || serviceNames[service+".local"])
		for _, address := range device.Addresses {
			if ip, err := netip.ParseAddr(address); err == nil {
				device.Connected = device.Connected || addresses[netip.AddrPortFrom(normalizeDiscoveryIP(ip), uint16(device.Port))]
			}
		}
		device.tls = false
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

func addressesContain(container, subset []string) bool {
	for _, address := range subset {
		ip, err := netip.ParseAddr(address)
		if err != nil {
			return false
		}
		found := false
		for _, candidate := range container {
			other, err := netip.ParseAddr(candidate)
			if err == nil && normalizeDiscoveryIP(ip) == normalizeDiscoveryIP(other) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return len(subset) > 0
}

func (d *DiscoveredService) setAddresses() {
	seen := make(map[netip.Addr]bool)
	addresses := make([]string, 0, len(d.Addresses))
	for _, address := range d.Addresses {
		ip, err := netip.ParseAddr(address)
		if err != nil || (ip.Is6() && ip.IsLinkLocalUnicast() && ip.Zone() == "") {
			continue
		}
		key := normalizeDiscoveryIP(ip)
		if !seen[key] {
			seen[key] = true
			addresses = append(addresses, address)
		}
	}
	sort.Slice(addresses, func(i, j int) bool {
		a, _ := netip.ParseAddr(addresses[i])
		b, _ := netip.ParseAddr(addresses[j])
		if a.Unmap().Is4() != b.Unmap().Is4() {
			return a.Unmap().Is4()
		}
		if a.IsLinkLocalUnicast() != b.IsLinkLocalUnicast() {
			return !a.IsLinkLocalUnicast()
		}
		return addresses[i] < addresses[j]
	})
	d.Addresses = addresses
	d.IP = ""
	d.IPv6 = ""
	if len(addresses) > 0 {
		d.IP = addresses[0]
	}
	for _, address := range addresses {
		if ip, _ := netip.ParseAddr(address); ip.Is6() && !ip.Is4In6() {
			d.IPv6 = address
			break
		}
	}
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
	device := DiscoveredService{DeviceID: name, Addresses: entry.Addresses, Port: entry.Port, Service: kind}
	device.setAddresses()
	if len(device.Addresses) == 0 {
		return nil
	}
	return []DiscoveredService{device}
}
