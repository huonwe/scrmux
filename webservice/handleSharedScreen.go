package webservice

import (
	"log"
	"scrmux/consts"
	"scrmux/nexus"
	"time"

	"github.com/gin-gonic/gin"
)

type GuestViewableConfig struct {
	DeviceType   string `json:"device_type"`
	VideoCodec   string `json:"video_codec"`
	AudioCodec   string `json:"audio_codec"`
	VideoBitrate string `json:"video_bit_rate"`

	Permission nexus.Permission `json:"permission"`
	ExpiresAt  int64            `json:"expires_at"`
}

func (wm *WebMaster) handleGenerateShare(ctx *gin.Context) {
	var req struct {
		SessionID  string           `json:"session_id"`
		Permission nexus.Permission `json:"permission"`
		ExpiresIn  int64            `json:"expires_in"`
	}
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(400, gin.H{"error": "invalid request"})
		return
	}

	callerID := ctx.GetString("userid")
	ok := wm.Nexus.Authenticate(callerID, req.SessionID)
	if !ok {
		ctx.JSON(403, gin.H{"error": "Forbidden"})
		return
	}

	grant := &ShareGrant{
		token_hash:        wm.ShareManager.generateTokenHash(), // You need to implement this function
		master_session_id: req.SessionID,
		permission:        req.Permission,
		expires_at:        time.Now().Unix() + req.ExpiresIn,
		created_at:        time.Now().Unix(),
	}
	wm.ShareManager.addGrant(grant)
	ctx.JSON(200, gin.H{"token": grant.token_hash})
}

func (wm *WebMaster) handleSharedScreenWS(ctx *gin.Context) {
	conn, err := upgrader.Upgrade(ctx.Writer, ctx.Request, nil)
	if err != nil {
		log.Println("Failed to upgrade to websocket:", err)
		return
	}
	defer conn.Close()
	token := ctx.Query("token")
	grant := wm.ShareManager.getGrant(token)
	if grant == nil {
		ctx.JSON(404, gin.H{"error": "share not found"})
		return
	}
	if grant.expires_at < time.Now().Unix() {
		ctx.JSON(403, gin.H{"error": "share expired"})
		return
	}

	if !wm.Nexus.SessionExists(grant.master_session_id) {
		ctx.JSON(403, gin.H{"error": "master session not found"})
		return
	}

	session_uuid := ctx.Query("transport_for")
	if session_uuid != "" {
		log.Println("Establishing transport connection for session UUID:", session_uuid)
		if vs, exists := wm.Nexus.GetViewSession(session_uuid); exists {
			log.Println("Found existing view session for transport:", vs.SessionID)
			if vs.UserID != grant.token_hash {
				conn.WriteJSON(map[string]any{"status": "error", "message": "User ID mismatch"})
				log.Println("User ID mismatch for transport connection")
				return
			}
			vs.WSConnTransport = conn
			vs.WSConnTransport.SetCloseHandler(func(code int, text string) error {
				vs.ShouldClose = true
				log.Println("WebSocket transport connection closed for session:", vs.SessionID)
				wm.Nexus.CloseViewSession(vs.SessionID)
				return nil
			})
			vs.ShouldStart = true
			log.Println("WebSocket transport connection completed for session:", vs.SessionID)
			conn.WriteJSON(map[string]any{"status": "complete", "message": "WebSocket transport connection established"})
			for {
				if vs.ShouldClose {
					return
				}
				time.Sleep(1 * time.Second)
			}
		} else {
			conn.WriteJSON(map[string]any{"status": "error", "message": "View session not found"})
			log.Println("No existing view session found for transport:", session_uuid)
			return
		}
	}

	isStreaming, remoteConfig := wm.Nexus.GetStreamingConfigBySessionID(grant.master_session_id)
	if !isStreaming {
		ctx.JSON(403, gin.H{"error": "master session is not streaming"})
		return
	}

	guestViewableConfig := GuestViewableConfig{
		DeviceType:   remoteConfig["device_type"],
		VideoCodec:   remoteConfig["video_codec"],
		AudioCodec:   remoteConfig["audio_codec"],
		VideoBitrate: remoteConfig["video_bit_rate"],
		Permission:   grant.permission,
		ExpiresAt:    grant.expires_at,
	}

	generalConfig := nexus.ConfigDescription()

	err = conn.WriteJSON(map[string]any{"status": "incomplete", "guest_viewable_config": guestViewableConfig, "general_editable_config": generalConfig})
	if err != nil {
		log.Println("Failed to write guest viewable config:", err)
		return
	}

	connectionConfig := nexus.ConnectionConfig{WSConn: conn}
	err = conn.ReadJSON(&connectionConfig)
	if err != nil {
		log.Println("Failed to read connection options:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	log.Println("Received connection config: ", connectionConfig.Protocol, connectionConfig.RemoteUUID, connectionConfig.VideoCodec, connectionConfig.AudioCodec)

	viewSession, err := wm.Nexus.NewViewSession(token, grant.permission, connectionConfig.VideoCodec, connectionConfig.DontTrustRemoteTimestamp)
	if err != nil {
		log.Println("Failed to create view session:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	err = viewSession.ConnectToNexus(wm.Nexus, connectionConfig, conn)
	if err != nil {
		log.Println("Failed to connect view session to Nexus:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	conn.WriteJSON(map[string]any{"status": "incomplete", "session_id": viewSession.SessionID})

	if connectionConfig.Protocol == consts.PROTOCOL_TYPE_WEBRTC {
		finalSDP := viewSession.FinalSDP2Nexus
		if finalSDP == "" {
			log.Println("Failed to create view session: Final SDP is empty")
			conn.WriteJSON(map[string]any{"status": "error", "message": "Failed to create view session: Final SDP is empty"})
			return
		}
		conn.WriteJSON(map[string]any{"status": "incomplete", "sdp": finalSDP, "session_id": viewSession.SessionID})
	}

	b, ok := wm.Nexus.GetRemoteBindingBySessionID(grant.master_session_id)
	if !ok {
		log.Println("Failed to get remote binding for master session ID:", grant.master_session_id)
		conn.WriteJSON(map[string]any{"status": "error", "message": "Remote binding not found"})
		return
	}
	remoteUUID := b.RemoteUUID

	capabilities := wm.Nexus.GetRemoteCapabilities(remoteUUID)
	media_meta := wm.Nexus.GetRemoteMediaMeta(remoteUUID)
	log.Printf("Remote Capabilities: %+v", capabilities)
	log.Printf("Remote Media Meta: %+v", media_meta)
	conn.WriteJSON(map[string]any{"status": "incomplete", "capabilities": capabilities, "permission": viewSession.Permission})
	err = wm.Nexus.BindViewSessionToRemote(viewSession.SessionID, remoteUUID)
	if err != nil {
		log.Println("Failed to bind view session to remote:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		wm.Nexus.CloseViewSession(viewSession.SessionID)
		return
	}
	if connectionConfig.Protocol == consts.PROTOCOL_TYPE_WEBRTC {
		conn.WriteJSON(map[string]any{"status": "complete", "message": "WebRTC connection established"})
	}
	viewSession.PushingAVM() // 启动独立协程处理视频/音频缓存队列，避免阻塞 pumpRemote
}
