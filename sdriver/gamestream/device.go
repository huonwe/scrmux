package gamestream

import (
	"context"
	"sort"
	"strings"
	"time"

	"scrmux/utils"
)

type Device struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
	Status   string `json:"device_status"`
}

type DiscoveredDevice struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
	Status   string `json:"device_status"`
	Paired   bool   `json:"paired"`
}

func (d Device) GetType() string     { return "gamestream" }
func (d Device) GetDeviceID() string { return d.DeviceID }
func (d Device) GetIP() string       { return d.IP }
func (d Device) GetPort() int        { return d.Port }
func (d Device) GetStatus() string   { return d.Status }

// DiscoverDevices browses the LAN for all GameStream / Sunshine hosts advertising _nvstream._tcp.
func DiscoverDevices() ([]DiscoveredDevice, error) {
	return discoverDevices(context.Background(), utils.DiscoverMDNS, IsHostPaired)
}

func discoverDevices(ctx context.Context, query func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error), paired func(string) bool) ([]DiscoveredDevice, error) {
	const service = "_nvstream._tcp"
	entries, err := query(ctx, service, 1500*time.Millisecond)
	if err != nil {
		return nil, err
	}
	var devices []DiscoveredDevice
	seen := make(map[string]bool)
	for _, entry := range entries {
		fullName := strings.TrimSuffix(entry.Name, ".")
		suffix := "." + service + ".local"
		if !strings.HasSuffix(strings.ToLower(fullName), suffix) {
			continue
		}
		name := fullName[:len(fullName)-len(suffix)]
		port := entry.Port
		if port <= 0 {
			port = 47989
		}
		if port > 65535 {
			continue
		}
		for _, ip := range entry.Addresses {
			if seen[ip] {
				continue
			}
			seen[ip] = true
			deviceID := name
			if deviceID == "" {
				deviceID = ip
			}
			devices = append(devices, DiscoveredDevice{
				DeviceID: deviceID, IP: ip, Port: port, Status: "active", Paired: paired(ip),
			})
		}
	}
	sort.Slice(devices, func(i, j int) bool {
		if devices[i].DeviceID != devices[j].DeviceID {
			return devices[i].DeviceID < devices[j].DeviceID
		}
		return devices[i].IP < devices[j].IP
	})
	return devices, nil
}

// GetDevices returns only paired GameStream / Sunshine hosts so unpaired servers
// are not mixed into the normal device list.
func GetDevices() ([]Device, error) {
	discovered, err := DiscoverDevices()
	if err != nil {
		return nil, err
	}
	var paired []Device
	for _, d := range discovered {
		if d.Paired {
			paired = append(paired, Device{
				DeviceID: d.DeviceID,
				IP:       d.IP,
				Port:     d.Port,
				Status:   d.Status,
			})
		}
	}
	return paired, nil
}
