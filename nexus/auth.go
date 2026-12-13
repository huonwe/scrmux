package nexus

import "log"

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

// CheckMasterAdvancedPermission 校验：
// 1. sessionID 对应的 viewSession 存在，且与传入的 userID 等请求信息一致
// 2. 该 sessionID 就是对应 remoteBinding 的 master session，且拥有 advanced 权限
// 3. 若目标设备为 Android，返回 deviceID 供上层写入 Context
func (n *Nexus) CheckMasterAdvancedPermission(sessionID, userID, remoteUUIDParam, clientIP, userAgent string) (deviceID string, isAndroid, found, allowed bool) {
	n.RLock()
	defer n.RUnlock()

	remoteUUID, ok := n.sessionToRemote[sessionID]
	if !ok {
		return "", false, false, false
	}
	b := n.bindings[remoteUUID]
	if b == nil {
		return "", false, false, false
	}

	// 1. 校验 viewSession 存在，且与传入的请求信息一致
	viewSession := b.viewers[sessionID]
	if viewSession == nil {
		return "", false, false, false
	}
	if viewSession.UserID != userID {
		log.Printf("Forbidden: ViewSessionUserID: %v, CurrentUserID: %v", viewSession.UserID, userID)
		return "", false, true, false
	}
	// 如果请求里带了 remote_uuid，校验是否与当前 session 绑定的 remoteUUID 一致（防跨设备串用）
	if remoteUUIDParam != "" && remoteUUID != remoteUUIDParam {
		log.Printf("Forbidden: SessionRemoteUUID: %v, ParamRemoteUUID: %v", remoteUUID, remoteUUIDParam)
		return "", false, true, false
	}
	// 【按需开启】如果 ViewSession 记录了建连时的客户端信息（如 IP / UserAgent），可在此处比对防劫持：
	// if viewSession.ClientIP != "" && viewSession.ClientIP != clientIP {
	// 	return "", false, true, false
	// }
	// if viewSession.UserAgent != "" && viewSession.UserAgent != userAgent {
	// 	return "", false, true, false
	// }

	// 2. 校验当前 session 必须是该 binding 的 master session，且具备 advanced 权限
	master := b.viewers[b.masterSessionID]
	if master == nil || b.masterSessionID != sessionID || master.UserID != userID || !viewSession.HavePermissionAdvanced() {
		return "", false, true, false
	}

	// 3. 若为 Android，顺带返回 device_id
	if b.sdriver != nil && b.sdriver.Capabilities().IsAndroid() {
		return b.RemoteConfig["device_id"], true, true, true
	}

	return "", false, true, true
}
