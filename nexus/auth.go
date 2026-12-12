package nexus

import (
	"log"
)

func (n *Nexus) SessionExists(sessionID string) bool {
	n.RLock()
	defer n.RUnlock()
	_, ok := n.sessions[sessionID]
	return ok
}

// 如果存在master session，返回设备是否正在串流。如果存在master session，同时返回master session的串流配置
func (n *Nexus) GetStreamingConfigByRemoteUUID(remoteUUID string) (bool, RemoteConfig) {
	n.RLock()
	b, exists := n.bindings[remoteUUID]
	n.RUnlock()
	if !exists || b == nil {
		return false, RemoteConfig{}
	}

	if b.masterSessionID != "" && b.sdriver != nil {
		return true, b.RemoteConfig
	}
	return false, RemoteConfig{}
}

func (n *Nexus) GetStreamingConfigBySessionID(sessionID string) (bool, RemoteConfig) {
	n.RLock()
	remoteUUID, ok := n.sessionToRemote[sessionID]
	n.RUnlock()
	if !ok {
		return false, RemoteConfig{}
	}
	return n.GetStreamingConfigByRemoteUUID(remoteUUID)
}

func (n *Nexus) Authenticate(userid, sessionID string) bool {
	// userid 来自 JWT 的 jti，可能为空串，因此只判断是否存在，与 handleScreenWS 保持一致
	if userid == "" || sessionID == "" {
		return false
	}

	viewSession, ok := n.GetViewSessionBySessionID(sessionID)
	if !ok {
		log.Printf("View session not found: %v", sessionID)
		return false
	}
	if userid != viewSession.UserID {
		log.Printf("Forbidden: ViewSessionUserID: %v, CurrentUserID: %v", viewSession.UserID, userid)
		return false
	}

	binding, ok := n.GetRemoteBindingBySessionID(sessionID)
	if !ok {
		log.Printf("Binding not found: %v", sessionID)
		return false
	}

	log.Printf("MasterUserID: %v, CurrentUserID: %v", binding.GetMasterSession().UserID, userid)

	if binding.GetMasterSession().UserID != userid {
		log.Printf("Forbidden: MasterUserID: %v, CurrentUserID: %v", binding.GetMasterSession().UserID, userid)
		return false
	}
	return true
}

func (n *Nexus) GetViewSessionBySessionID(sessionID string) (*ViewSession, bool) {
	n.RLock()
	defer n.RUnlock()
	session, ok := n.sessions[sessionID]
	if !ok {
		return nil, false
	}
	return session, true
}

func (n *Nexus) GetRemoteConfigBySessionID(sessionID string) (RemoteConfig, bool) {
	n.RLock()
	defer n.RUnlock()
	binding, ok := n.bindings[sessionID]
	if !ok {
		return nil, false
	}
	return binding.RemoteConfig, true
}

func (n *Nexus) GetRemoteBindingBySessionID(sessionID string) (*remoteBinding, bool) {
	n.RLock()
	defer n.RUnlock()
	remoteUUID, ok := n.sessionToRemote[sessionID]
	if !ok {
		return nil, false
	}
	b, exists := n.bindings[remoteUUID]
	return b, exists
}

// HasAndroidAdvancedPermission authorizes file operations against the current binding and session.
func (n *Nexus) HasAndroidAdvancedPermission(sessionID, userID string) (deviceID string, found, allowed bool) {
	n.RLock()
	defer n.RUnlock()
	remoteUUID, ok := n.sessionToRemote[sessionID]
	if !ok {
		return "", false, false
	}
	b := n.bindings[remoteUUID]
	if b == nil {
		return "", false, false
	}
	session := b.viewers[sessionID]
	master := b.viewers[b.masterSessionID]
	if session == nil || master == nil || session.UserID != userID || master.UserID != userID ||
		b.sdriver == nil || !session.HavePermissionAdvanced() || !b.sdriver.Capabilities().IsAndroid() || !b.sdriver.Capabilities().CanInput() {
		return "", true, false
	}
	return b.RemoteConfig["device_id"], true, true
}
