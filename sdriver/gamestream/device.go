package gamestream

import (
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"scrmux/utils"
)

type Device struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
}

type DiscoveredDevice struct {
	DeviceID string `json:"device_id"`
	IP       string `json:"device_ip"`
	Port     int    `json:"device_port"`
	Paired   bool   `json:"device_has_pairing_credentials"`
}

func (d Device) GetType() string     { return "gamestream" }
func (d Device) GetDeviceID() string { return d.DeviceID }
func (d Device) GetIP() string       { return d.IP }
func (d Device) GetPort() int        { return d.Port }

var statusClient = &http.Client{
	Timeout:   2 * time.Second,
	Transport: &http.Transport{},
}

// CheckHostOnline probes the GameStream server independently of mDNS discovery.
func CheckHostOnline(ctx context.Context, ip string, port int) error {
	if ip == "" || port < 1 || port > 65535 {
		return fmt.Errorf("invalid GameStream host address %q:%d", ip, port)
	}
	u := hostURL("http", ip, port, "/serverinfo", fmt.Sprintf("uniqueid=%s&uuid=%s", defaultUniqueID, defaultUUID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	resp, err := statusClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("serverinfo returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		XMLName    xml.Name `xml:"root"`
		StatusCode int      `xml:"status_code,attr"`
	}
	if err := xml.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&result); err != nil {
		return fmt.Errorf("invalid serverinfo: %w", err)
	}
	if result.StatusCode != 0 && result.StatusCode != http.StatusOK {
		return fmt.Errorf("serverinfo returned status %d", result.StatusCode)
	}
	return nil
}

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
				DeviceID: deviceID, IP: ip, Port: port, Paired: paired(ip),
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
			})
		}
	}
	return paired, nil
}
