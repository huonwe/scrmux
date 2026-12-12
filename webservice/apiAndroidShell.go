package webservice

import (
	"encoding/binary"
	"os/exec"

	"github.com/creack/pty"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

const (
	msgData   byte = 0x00
	msgResize byte = 0x01
)

func (wm *WebMaster) ServeAndroidShellWS(c *gin.Context) {
	userid, exists := c.Get("userid")
	sessionID := c.Query("session_id")

	if !exists || sessionID == "" {
		abortWithError(c, 403, "Forbidden")
		return
	}

	device_id, found, allowed := wm.Nexus.HasAndroidAdvancedPermission(sessionID, userid.(string))
	if !found {
		abortWithError(c, 404, "Session not found")
		return
	}
	if !allowed {
		abortWithError(c, 403, "Forbidden")
		return
	}
	if device_id == "" {
		abortWithError(c, 400, "Missing device_id")
		return
	}
	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		abortWithError(c, 500, "Failed to upgrade to websocket")
		return
	}
	defer conn.Close()

	cmd := exec.Command("adb", "-s", device_id, "shell")

	// 1. 启动带初始尺寸的 PTY（cmd 可为 bash/zsh 或 adb -s <serial> shell）
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: 80, Rows: 24})
	if err != nil {
		abortWithError(c, 500, "Failed to start PTY")
		return
	}
	defer func() {
		_ = ptmx.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	}()

	// 2. PTY stdout -> WebSocket
	go func() {
		buf := make([]byte, 4096)
		for {
			n, err := ptmx.Read(buf)
			if err != nil {
				_ = conn.Close()
				return
			}
			frame := make([]byte, 1+n)
			frame[0] = msgData
			copy(frame[1:], buf[:n])
			if err := conn.WriteMessage(websocket.BinaryMessage, frame); err != nil {
				return
			}
		}
	}()

	// 3. WebSocket -> PTY stdin / Setsize
	for {
		_, data, err := conn.ReadMessage()
		if err != nil || len(data) == 0 {
			return
		}
		switch data[0] {
		case msgData:
			_, _ = ptmx.Write(data[1:])
		case msgResize:
			if len(data) >= 5 {
				cols := binary.BigEndian.Uint16(data[1:3])
				rows := binary.BigEndian.Uint16(data[3:5])
				_ = pty.Setsize(ptmx, &pty.Winsize{Cols: cols, Rows: rows})
			}
		}
	}
}
