package scrmcp

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"scrmux/consts"
	db "scrmux/database"
	"scrmux/nexus"
	"scrmux/sdriver/gamestream"
	linuxDriver "scrmux/sdriver/linux"
	rockchipDriver "scrmux/sdriver/rockchip-hdmirx"
	"scrmux/sdriver/scrcpy"
	"strconv"
)

var ErrSessionNotFound = errors.New("session not found")

type DeviceMCPView struct {
	DeviceType string `json:"device_type" jsonschema:"Device type"`
	DeviceID   string `json:"device_id" jsonschema:"Device ID"`
	DeviceIP   string `json:"device_ip" jsonschema:"Device IP"`
	DeviceIPv6 string `json:"device_ipv6" jsonschema:"Device IPv6"`
	DevicePort int    `json:"device_port" jsonschema:"Device Port"`
	DeviceName string `json:"device_name" jsonschema:"Device name"`
	RemoteUUID string `json:"remote_uuid" jsonschema:"Remote UUID (Device UUID)"`

	DeviceAvailability string `json:"device_availability"`
	DeviceADBState     string `json:"device_adb_state,omitempty"`
	DevicePairing      string `json:"device_pairing"`
	DeviceStreaming    bool   `json:"device_streaming"`
}

func (m *Manager) ListOwnedSessions() []sessionInfo {
	m.RLock()
	defer m.RUnlock()
	sessions := make([]sessionInfo, 0, len(m.ownedSessions))
	for remoteUUID, session := range m.ownedSessions {
		if m.nexus.SessionExists(session.SessionID) {
			sessions = append(sessions, sessionInfo{
				RemoteUUID: remoteUUID,
				SessionID:  session.SessionID,
			})
		} else {
			delete(m.ownedSessions, session.SessionID)
			delete(m.remoteUUID2sessionID, remoteUUID)
		}
	}
	return sessions
}

func (m *Manager) StartSession(remoteUUID string, needScreenshot bool) error {
	m.Lock()
	defer m.Unlock()
	if sessionID := m.remoteUUID2sessionID[remoteUUID]; sessionID != "" {
		m.nexus.CloseViewSession(sessionID)
		delete(m.remoteUUID2sessionID, remoteUUID)
		delete(m.ownedSessions, sessionID)
	}

	session, err := m.nexus.NewViewSession("mcp", 0b111, "h264", false)
	if err != nil {
		return err
	}
	session.SetMCP(needScreenshot)
	session.ConnectionConfig.VideoCodec = "h264"
	session.ConnectionConfig.RemoteUUID = remoteUUID
	session.ConnectToNexusMCP(m.nexus)
	// var remoteConfig map[string]string
	remoteConfig := make(map[string]string)
	remoteConfig["video_codec"] = "h264"
	remoteConfig["intra_refresh"] = "false"
	remoteConfig["video_bit_rate"] = "8M"
	remoteConfig["resolution"] = "1920x1080"
	remoteConfig["max_size"] = "1920"
	remoteConfig["host_audio"] = "true"
	remoteConfig["MCP"] = "Connected"

	_, err = m.nexus.ConnectToRemote(remoteUUID, remoteConfig)
	if err != nil {
		m.nexus.CloseViewSession(session.SessionID)
		return err
	}
	if err := m.nexus.BindViewSessionToRemote(session.SessionID, remoteUUID); err != nil {
		m.nexus.CloseViewSession(session.SessionID)
		return err
	}
	go session.PushingAVMMCP(needScreenshot)
	m.ownedSessions[remoteUUID] = session
	m.remoteUUID2sessionID[remoteUUID] = session.SessionID
	return nil
}

func (m *Manager) StopSessionByRemoteUUID(remoteUUID string) error {
	m.Lock()
	defer m.Unlock()
	sessionID := m.remoteUUID2sessionID[remoteUUID]
	if sessionID == "" {
		return errors.New("no session found for remote UUID")
	}
	m.nexus.CloseViewSession(sessionID)
	delete(m.remoteUUID2sessionID, remoteUUID)
	delete(m.ownedSessions, sessionID)
	return nil
}

func (m *Manager) StopAllSessions() error {
	m.Lock()
	defer m.Unlock()
	for remoteUUID, sessionID := range m.remoteUUID2sessionID {
		m.nexus.CloseViewSession(sessionID)
		delete(m.ownedSessions, sessionID)
		delete(m.remoteUUID2sessionID, remoteUUID)
	}
	return nil
}

func (m *Manager) ListDevices() []DeviceMCPView {

	records, err := db.QueryAllDevices(consts.DB)
	if err != nil {
		log.Printf("Error querying all devices: %v", err)

	}
	androidDevices, androidErr := scrcpy.GetDevices()
	linuxDevices, linuxErr := linuxDriver.GetDevices()
	rockchipDevices, rockchipErr := rockchipDriver.GetDevices()
	gamestreamDevices, gamestreamErr := gamestream.GetDevices()
	for name, err := range map[string]error{"Android": androidErr, "Linux": linuxErr, "Rockchip": rockchipErr, "GameStream": gamestreamErr} {
		if err != nil {
			log.Printf("[device-list] %s discovery failed: %v", name, err)
		}
	}
	var discovered []db.DeviceInfo
	adbStates := make(map[string]string)
	for _, d := range androidDevices {
		adbStates[d.DeviceID] = d.DeviceADBState
		device := db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID()}
		if host, port, err := net.SplitHostPort(d.DeviceID); err == nil {
			if _, err := netip.ParseAddr(host); err == nil {
				device.DeviceIP = host
				device.DevicePort, _ = strconv.Atoi(port)
			}
		}
		discovered = append(discovered, device)
	}
	for _, d := range linuxDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range rockchipDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range gamestreamDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DeviceIPv6: d.IPv6, DevicePreferredIP: d.PreferredIP, DevicePort: d.GetPort()})
	}
	views := buildDeviceViews(records, discovered, adbStates, androidErr, linuxErr, rockchipErr)
	if err := updateGameStreamStatuses(context.Background(), views); err != nil {
		log.Printf("[device-list] GameStream status check interrupted: %v", err)
	}
	for i := range views {
		views[i].DeviceStreaming, _ = m.nexus.GetStreamingConfigByRemoteUUID(views[i].RemoteUUID)
	}
	// log.Println("Device views:", views)
	return views
}

var ErrAmbiguousSession = errors.New("multiple sessions are active; specify a session ID")

// targets resolves explicit session IDs, or all active sessions when none are given.
func (m *Manager) targets(sessionIDs []string) ([]*nexus.ViewSession, error) {
	m.RLock()
	defer m.RUnlock()

	if len(m.ownedSessions) == 0 {
		return nil, errors.New("no active session; start one first")
	}

	if len(sessionIDs) == 0 {
		sessions := make([]*nexus.ViewSession, 0, len(m.ownedSessions))
		for _, session := range m.ownedSessions {
			sessions = append(sessions, session)
		}
		return sessions, nil
	}

	sessions := make([]*nexus.ViewSession, 0, len(sessionIDs))
	for _, id := range sessionIDs {
		session, ok := m.ownedSessions[id]
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}
		sessions = append(sessions, session)
	}
	return sessions, nil
}

func (m *Manager) forTargets(sessionIDs []string, action func(*nexus.ViewSession) error) error {
	sessions, err := m.targets(sessionIDs)
	if err != nil {
		return err
	}
	var errs []error
	for _, session := range sessions {
		if err := action(session); err != nil {
			errs = append(errs, fmt.Errorf("session %s: %w", session.SessionID, err))
		}
	}
	return errors.Join(errs...)
}

func (m *Manager) Capture(sessionIDs ...string) ([]byte, error) {
	sessions, err := m.targets(sessionIDs)
	if err != nil {
		return nil, err
	}
	if len(sessions) != 1 {
		return nil, errors.New("capture requires exactly one session")
	}
	return sessions[0].Capture()
}

func (m *Manager) IDRRequest(sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.IDRRequest() })
}

func (m *Manager) TouchOnce(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.TouchOnce(x, y) })
}

func (m *Manager) AbsClick(x, y, buttons uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsClick(x, y, buttons) })
}
func (m *Manager) AbsDoubleClick(x, y, buttons uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsDoubleClickOnce(x, y, buttons) })
}

func (m *Manager) Slide(x1, y1, x2, y2, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.Slide(x1, y1, x2, y2, durationMs) })
}

func (m *Manager) FingerPressThenRelease(x, y, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.FingerPressThenRelease(x, y, durationMs) })
}

func (m *Manager) FingerOn(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.FingerOn(x, y) })
}

func (m *Manager) FingerMove(x1, y1, x2, y2, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.FingerMove(x1, y1, x2, y2, durationMs) })
}

func (m *Manager) FingerOff(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.FingerOff(x, y) })
}

func (m *Manager) Drag(posX1, posY1, posX2, posY2, hold_ms uint32, steps uint32, settle_ms uint32, release bool, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error {
		return s.Drag(posX1, posY1, posX2, posY2, hold_ms, steps, settle_ms, release)
	})
}

func (m *Manager) DragRelease(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.DragRelease(x, y) })
}

func (m *Manager) Key(W3CKeyboardEventCode string, modifiers []string, release bool, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.Key(W3CKeyboardEventCode, modifiers, release) })
}
func (m *Manager) KeyRelease(W3CKeyboardEventCode string, modifiers []string, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.KeyRelease(W3CKeyboardEventCode, modifiers) })
}

func (m *Manager) KeyAndroidKeyCode(AndroidKeyCode uint32, modifiers []string, release bool, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.KeyAndroidKeyCode(AndroidKeyCode, modifiers, release) })
}

func (m *Manager) KeyAndroidKeyCodeRelease(AndroidKeyCode uint32, modifiers []string, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.KeyAndroidKeyCodeRelease(AndroidKeyCode, modifiers) })
}

func (m *Manager) Text(text string, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.Text(text) })
}

func (m *Manager) AbsMove(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsMove(x, y) })
}

func (m *Manager) RelativeMouseWheel(dx, dy int16, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseWheel(dx, dy) })
}

// func (m *Manager) AndroidScroll(posX, posY uint32, wheelDeltaX, wheelDeltaY int16, sessionIDs ...string) error {
// 	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AndroidScroll(posX, posY, wheelDeltaX, wheelDeltaY) })
// }

func (m *Manager) RelativeMouseMove(dx, dy int16, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseMove(dx, dy) })
}

func (m *Manager) RelativeMouseClick(buttons uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseClick(buttons) })
}

func (m *Manager) RelativeMouseDrag(dx, dy int16, hold_ms, steps, settle_ms uint32, release bool, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error {
		return s.RelativeMouseDrag(dx, dy, hold_ms, steps, settle_ms, release)
	})
}

func (m *Manager) MouseRelease(sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.MouseRelease() })
}

func (m *Manager) SetClipboard(text string, paste bool, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.SetClipboard(text, paste) })
}
