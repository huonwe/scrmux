package webservice

import (
	"log"
	"net/http"
	"scrmux/consts"
	"scrmux/nexus"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		return true // Allow all origins for development
	},
}

func (wm *WebMaster) handleScreenWS(c *gin.Context) {
	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Println("Failed to upgrade to websocket:", err)
		return
	}
	defer conn.Close()
	// log.Println("Request params:", c.Params)
	userID, exists := c.Get("userid")
	if !exists {
		conn.WriteJSON(map[string]any{"status": "error", "message": "Unauthorized"})
		return
	}
	session_uuid := c.Query("transport_for")
	if session_uuid != "" {
		log.Println("Establishing transport connection for session UUID:", session_uuid)
		if vs, exists := wm.Nexus.GetViewSession(session_uuid); exists {
			log.Println("Found existing view session for transport:", vs.SessionID)
			if vs.UserID != userID.(string) {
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
	connectionConfig := nexus.ConnectionConfig{WSConn: conn}
	err = conn.ReadJSON(&connectionConfig)
	if err != nil {
		log.Println("Failed to read connection options:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	log.Println("Received connection config: ", connectionConfig.Protocol, connectionConfig.RemoteUUID, connectionConfig.VideoCodec, connectionConfig.AudioCodec)
	remoteUUID := connectionConfig.RemoteUUID
	if remoteUUID == "" {
		conn.WriteJSON(map[string]any{"status": "error", "message": "Remote UUID is required"})
		return
	}

	var permission nexus.Permission = 0b111

	viewSession, err := wm.Nexus.NewViewSession(userID.(string), permission, connectionConfig.VideoCodec, connectionConfig.DontTrustRemoteTimestamp)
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

	remoteConfig := nexus.RemoteConfig{}
	err = conn.ReadJSON(&remoteConfig)
	if err != nil {
		log.Println("Failed to read remote config:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	log.Printf("Received remote config: %+v", remoteConfig)

	// Connect to the remote device using the provided remote UUID
	isFirst, err := wm.Nexus.ConnectToRemote(remoteUUID, remoteConfig)
	if err != nil {
		log.Println("Failed to connect to remote device:", err)
		conn.WriteJSON(map[string]any{"status": "error", "message": err.Error()})
		return
	}
	if isFirst {
		permission := nexus.Permission(0b111)
		viewSession.UpdatePermission(permission)
	}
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

// func (wm *WebMaster) removeScreenSession(deviceIdentifier string) {
// 	log.Printf("Removing screen session: %s", deviceIdentifier)
// 	if session, exists := wm.ScreenSessions[deviceIdentifier]; exists {
// 		if session.WSConn != nil {
// 			session.WSConn.Close()
// 		}
// 	}
// 	delete(wm.ScreenSessions, deviceIdentifier)
// }
