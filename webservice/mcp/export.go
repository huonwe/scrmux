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

func (m *Manager) StartSession(remoteUUID string) error {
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
	session.SetMCP()
	session.ConnectionConfig.VideoCodec = "h264"
	session.ConnectToNexusMCP(m.nexus)
	// var remoteConfig map[string]string
	remoteConfig := make(map[string]string)
	remoteConfig["video_codec"] = "h264"
	remoteConfig["intra_refresh"] = "false"
	remoteConfig["video_bit_rate"] = "8M"
	remoteConfig["resolution"] = "1920x1080"
	remoteConfig["max_size"] = "1920"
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
	go session.PushingAVMMCP()
	m.ownedSessions[session.SessionID] = session
	m.remoteUUID2sessionID[remoteUUID] = session.SessionID
	return nil
}

func (m *Manager) StopSession(remoteUUID string) error {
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

func (m *Manager) TouchOnce(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.TouchOnce(x, y) })
}

func (m *Manager) AbsClick(x, y, buttons uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsClickOnce(x, y, buttons) })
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

func (m *Manager) FingerDrag(posX1, posY1, posX2, posY2, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.FingerDrag(posX1, posY1, posX2, posY2, durationMs) })
}

func (m *Manager) KeyOnce(androidKeyCode uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.KeyOnce(androidKeyCode) })
}

func (m *Manager) KeyPress(androidKeyCode uint32, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.KeyPress(androidKeyCode, durationMs) })
}

func (m *Manager) TextOnce(text string, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.TextOnce(text) })
}

// func (m *Manager) TouchAllOnce(x, y uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.TouchOnce(x, y) })
// }

// func (m *Manager) AbsClickAll(x, y, buttons uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.AbsClickOnce(x, y, buttons) })
// }

// func (m *Manager) SlideAll(x1, y1, x2, y2, durationMs uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.Slide(x1, y1, x2, y2, durationMs) })
// }

// func (m *Manager) FingerPressThenReleaseAll(x, y, durationMs uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.FingerPressThenRelease(x, y, durationMs) })
// }

// func (m *Manager) KeyAllOnce(androidKeyCode uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.KeyOnce(androidKeyCode) })
// }

// func (m *Manager) KeyPressAll(androidKeyCode uint32, durationMs uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.KeyPress(androidKeyCode, durationMs) })
// }

// func (m *Manager) TextAllOnce(text string) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.TextOnce(text) })
// }

func (m *Manager) AbsMove(x, y uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsMove(x, y) })
}

func (m *Manager) AbsDrag(x1, y1, x2, y2, buttons, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AbsDrag(x1, y1, x2, y2, buttons, durationMs) })
}

func (m *Manager) RelativeMouseWheel(dx, dy int16, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseWheel(dx, dy) })
}

func (m *Manager) AndroidScroll(posX, posY uint32, wheelDeltaX, wheelDeltaY int16, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.AndroidScroll(posX, posY, wheelDeltaX, wheelDeltaY) })
}

func (m *Manager) RelativeMove(dx, dy int16, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseMove(dx, dy) })
}

func (m *Manager) RelativeClick(buttons uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseClick(buttons) })
}

func (m *Manager) RelativeDrag(dx, dy int16, buttons, durationMs uint32, sessionIDs ...string) error {
	return m.forTargets(sessionIDs, func(s *nexus.ViewSession) error { return s.RelativeMouseDrag(dx, dy, buttons, durationMs) })
}

// func (m *Manager) AbsMoveAll(x, y uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.AbsMove(x, y) })
// }

// func (m *Manager) AbsDragAll(x1, y1, x2, y2, buttons, durationMs uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.AbsDrag(x1, y1, x2, y2, buttons, durationMs) })
// }

// func (m *Manager) MouseWheelAll(dx, dy int16) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.RelativeMouseWheel(dx, dy) })
// }

// func (m *Manager) RelativeMoveAll(dx, dy int16) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.RelativeMouseMove(dx, dy) })
// }

// func (m *Manager) RelativeClickAll(buttons uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.RelativeMouseClick(buttons) })
// }

// func (m *Manager) RelativeDragAll(dx, dy int16, buttons, durationMs uint32) error {
// 	return m.forAll(func(s *nexus.ViewSession) error { return s.RelativeMouseDrag(dx, dy, buttons, durationMs) })
// }
