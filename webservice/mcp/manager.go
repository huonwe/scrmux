package scrmcp

import (
	"context"
	"errors"
	"log"
	"net"
	"scrmux/consts"
	db "scrmux/database"
	"scrmux/nexus"
	"scrmux/sdriver/gamestream"

	"sync"
)

type Manager struct {
	sync.RWMutex
	nexus *nexus.Nexus
	// RemotesInfo []DeviceInfo
	// RemoteUUID to ViewSession mapping
	ownedSessions        map[string]*nexus.ViewSession
	remoteUUID2sessionID map[string]string
}

type sessionInfo struct {
	// DeviceID   string `json:"device_id" jsonschema:"Device ID"`
	RemoteUUID string `json:"remote_uuid" jsonschema:"Remote UUID"`
	SessionID  string `json:"session_id" jsonschema:"Session ID"`
}

func NewManager(n *nexus.Nexus) *Manager {
	return &Manager{
		nexus:                n,
		ownedSessions:        make(map[string]*nexus.ViewSession),
		remoteUUID2sessionID: make(map[string]string),
	}
}

func buildDeviceViews(records, discovered []db.DeviceInfo, adbStates map[string]string, androidErr, linuxErr, rockchipErr error) []DeviceMCPView {
	views := make([]DeviceMCPView, 0, len(records))
	for _, record := range records {
		view := DeviceMCPView{DeviceType: record.DeviceType, DeviceID: record.DeviceID, DeviceIP: record.DeviceIP, DeviceIPv6: record.DeviceIPv6, DevicePort: record.DevicePort, DeviceName: record.DeviceDisplayName, RemoteUUID: record.DeviceUUID, DeviceAvailability: consts.DEVICE_AVAILABILITY_UNKNOWN, DevicePairing: "unknown"}
		switch record.DeviceType {
		case consts.DEVICE_TYPE_ANDROID:
			view.DeviceADBState = "unknown"
			if androidErr == nil {
				view.DeviceADBState = "absent"
				view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
				if state, found := adbStates[record.DeviceID]; found {
					view.DeviceADBState = state
					switch state {
					case "device", "unauthorized":
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
					case "offline":
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
					default:
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
					}
				}
			}
		case consts.DEVICE_TYPE_LINUX, consts.DEVICE_TYPE_ROCKCHIP_HDMIRX:
			scanErr := linuxErr
			if record.DeviceType == consts.DEVICE_TYPE_ROCKCHIP_HDMIRX {
				scanErr = rockchipErr
			}
			if scanErr == nil {
				view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
				for _, d := range discovered {
					if d.DeviceType == record.DeviceType && d.DevicePort == record.DevicePort &&
						(record.DeviceIP != "" && d.DeviceIP == record.DeviceIP ||
							record.DeviceIPv6 != "" && d.DeviceIPv6 == record.DeviceIPv6) {
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
						break
					}
				}
			}
		case consts.DEVICE_TYPE_GAMESTREAM:
			if gamestream.IsHostPaired(record.DeviceIP) || gamestream.IsHostPaired(record.DeviceIPv6) {
				view.DevicePairing = "credentials_present"
			}
		}
		views = append(views, view)
	}
	return views
}

func updateGameStreamStatuses(ctx context.Context, devices []DeviceMCPView) error {
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	for i := range devices {
		if devices[i].DeviceType != consts.DEVICE_TYPE_GAMESTREAM {
			continue
		}
		select {
		case limit <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			return ctx.Err()
		}
		wg.Add(1)
		go func(device *DeviceMCPView) {
			defer wg.Done()
			defer func() { <-limit }()
			device.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
			if device.DeviceIP == "" && device.DeviceIPv6 == "" {
				device.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
			}
			for _, ip := range []string{device.DeviceIP, device.DeviceIPv6} {
				if ip == "" {
					continue
				}
				err := gamestream.CheckHostOnline(ctx, ip, device.DevicePort)
				if err == nil {
					device.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
					return
				}
				log.Printf("[device-list] GameStream host %s:%d status check failed: %v", ip, device.DevicePort, err)
				var networkError *net.OpError
				if !errors.As(err, &networkError) && !errors.Is(err, context.DeadlineExceeded) {
					device.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
				}
			}
		}(&devices[i])
	}
	wg.Wait()
	return ctx.Err()
}
