package gamestream

import (
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"sort"
	"strings"
	"time"

	"scrmux/utils"
)

type Device struct {
	DeviceID    string `json:"device_id"`
	IP          string `json:"device_ip"`
	IPv6        string `json:"device_ipv6"`
	PreferredIP string `json:"device_preferred_ip"`
	Port        int    `json:"device_port"`
}

type DiscoveredDevice struct {
	DeviceID  string   `json:"device_id"`
	IP        string   `json:"device_ip"`
	Port      int      `json:"device_port"`
	Paired    bool     `json:"device_has_pairing_credentials"`
	Addresses []string `json:"device_addresses,omitempty"`
	alternate string
}

func (d Device) GetType() string     { return "gamestream" }
func (d Device) GetDeviceID() string { return d.DeviceID }
func (d Device) GetIP() string       { return d.IP }
func (d Device) GetPort() int        { return d.Port }

// PreferredAddress keeps the previously used address when its credentials exist.
func PreferredAddress(preferred, ipv4, ipv6 string) string {
	for _, address := range []string{preferred, ipv4, ipv6} {
		if (address == ipv4 || address == ipv6) && IsHostPaired(address) {
			return address
		}
	}
	if preferred == ipv4 || preferred == ipv6 {
		if preferred != "" {
			return preferred
		}
	}
	if ipv4 != "" {
		return ipv4
	}
	return ipv6
}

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

// GroupDiscoveredDevices groups addresses observed on the same mDNS service.
func GroupDiscoveredDevices(devices []DiscoveredDevice) []DiscoveredDevice {
	byAddress := make(map[string]int)
	var grouped []DiscoveredDevice
	for _, device := range devices {
		key := fmt.Sprintf("%s:%d", device.IP, device.Port)
		if index, found := byAddress[key]; found {
			if device.Paired && !grouped[index].Paired {
				grouped[index].IP = device.IP
				grouped[index].Paired = true
			}
			continue
		}
		index := len(grouped)
		byAddress[key] = index
		if device.alternate != "" {
			byAddress[fmt.Sprintf("%s:%d", device.alternate, device.Port)] = index
			device.Addresses = []string{device.IP, device.alternate}
		}
		grouped = append(grouped, device)
	}
	return grouped
}

func discoverDevices(ctx context.Context, query func(context.Context, string, time.Duration) ([]utils.MDNSEntry, error), paired func(string) bool) ([]DiscoveredDevice, error) {
	const service = "_nvstream._tcp"
	entries, err := query(ctx, service, 1500*time.Millisecond)
	if err != nil {
		return nil, err
	}
	var devices []DiscoveredDevice
	seen := make(map[string]int)
	conflicted := make(map[string]bool)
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
		var ipv4, ipv6 []string
		for _, address := range entry.Addresses {
			ip, err := netip.ParseAddr(address)
			if err != nil {
				continue
			}
			if ip.Unmap().Is4() {
				ipv4 = append(ipv4, address)
			} else {
				ipv6 = append(ipv6, address)
			}
		}
		for _, ip := range entry.Addresses {
			deviceID := name
			if deviceID == "" {
				deviceID = ip
			}
			alternate := ""
			if len(ipv4) == 1 && len(ipv6) == 1 {
				if ip == ipv4[0] {
					alternate = ipv6[0]
				} else if ip == ipv6[0] {
					alternate = ipv4[0]
				}
			}
			key := fmt.Sprintf("%s:%d", ip, port)
			if index, ok := seen[key]; ok {
				if devices[index].alternate == "" {
					devices[index].alternate = alternate
				} else if alternate != "" && devices[index].alternate != alternate {
					conflicted[key] = true
				}
				continue
			}
			seen[key] = len(devices)
			devices = append(devices, DiscoveredDevice{
				DeviceID: deviceID, IP: ip, Port: port, Paired: paired(ip),
				alternate: alternate,
			})
		}
	}
	for i := range devices {
		device := &devices[i]
		if device.alternate == "" {
			continue
		}
		key := fmt.Sprintf("%s:%d", device.IP, device.Port)
		otherKey := fmt.Sprintf("%s:%d", device.alternate, device.Port)
		other, found := seen[otherKey]
		if !found || conflicted[key] || conflicted[otherKey] || devices[other].alternate != device.IP {
			device.alternate = ""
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
	return pairedDevices(discovered), nil
}

func pairedDevices(discovered []DiscoveredDevice) []Device {
	var paired []Device
	seen := make(map[string]bool)
	for _, d := range discovered {
		if d.Paired {
			key := fmt.Sprintf("%s:%d", d.IP, d.Port)
			if seen[key] {
				continue
			}
			seen[key] = true
			device := Device{DeviceID: d.DeviceID, Port: d.Port, PreferredIP: d.IP}
			for _, address := range []string{d.IP, d.alternate} {
				if address == "" {
					continue
				}
				if ip, err := netip.ParseAddr(address); err == nil && ip.Is6() && !ip.Is4In6() {
					device.IPv6 = address
				} else {
					device.IP = address
				}
				seen[fmt.Sprintf("%s:%d", address, d.Port)] = true
			}
			paired = append(paired, device)
		}
	}
	return paired
}
