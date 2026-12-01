package android

import (
	"context"
	"fmt"
	"net"
	"net/netip"
	"sort"
	"strconv"
	"strings"
	"time"

	"scrmux/utils"
)

type DiscoveredService struct {
	DeviceID  string `json:"device_id"`
	IP        string `json:"device_ip"`
	Port      int    `json:"device_port"`
	Service   string `json:"service"`
	Connected bool   `json:"connected"`
}

// FindAndroidDevices discovers Android wireless pairing and connection services.
func FindAndroidDevices(ctx context.Context) ([]DiscoveredService, error) {
	return findAndroidDevices(ctx, utils.DiscoverMDNS, listADBDevicesContext, 2*time.Second)
}

func findAndroidDevices(ctx context.Context, query func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error), listADB func(context.Context) ([]ADBDevice, error), timeout time.Duration) ([]DiscoveredService, error) {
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
		if device.State != "device" {
			continue
		}
		if address, err := netip.ParseAddrPort(device.Serial); err == nil {
			addresses[netip.AddrPortFrom(normalizeDiscoveryIP(address.Addr()), address.Port())] = true
		} else {
			serviceNames[strings.ToLower(strings.TrimSuffix(device.Serial, "."))] = true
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
