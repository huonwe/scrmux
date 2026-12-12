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

	// 优先进入 Debug 版 Termux（补全完整环境变量与工作目录），不可用时静默回退到默认 Android Shell
	termuxOrDefaultShellCmd = `if run-as com.termux /system/bin/sh -c '[ -x /data/data/com.termux/files/usr/bin/login ]' >/dev/null 2>&1; then ` +
		`exec run-as com.termux /data/data/com.termux/files/usr/bin/env -i ` +
		`HOME=/data/data/com.termux/files/home ` +
		`PREFIX=/data/data/com.termux/files/usr ` +
		`TMPDIR=/data/data/com.termux/files/usr/tmp ` +
		`PATH=/data/data/com.termux/files/usr/bin ` +
		`TERM=xterm-256color ` +
		`LANG=C.UTF-8 ` +
		`/data/data/com.termux/files/usr/bin/sh -c '` +
		`if [ -f "$PREFIX/lib/libtermux-exec-ld-preload.so" ]; then export LD_PRELOAD="$PREFIX/lib/libtermux-exec-ld-preload.so"; ` +
		`elif [ -f "$PREFIX/lib/libtermux-exec.so" ]; then export LD_PRELOAD="$PREFIX/lib/libtermux-exec.so"; fi; ` +
		`cd "$HOME" && exec "$PREFIX/bin/login"'; ` +
		`else exec /system/bin/sh; fi`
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
		// Upgrade 失败时 gorilla/websocket 已自动写入 HTTP 错误响应，直接返回即可
		return
	}
	defer conn.Close()

	// 必须显式传入 -t，确保 adb shell 在携带命令参数时仍分配远端 PTY
	cmd := exec.Command("adb", "-s", device_id, "shell", "-t", termuxOrDefaultShellCmd)

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: 80, Rows: 24})
	if err != nil {
		// 连接已升级为 WebSocket，不能再调用 abortWithError 写 HTTP 状态码，改为直接往终端输出提示
		errMsg := append([]byte{msgData}, []byte("\r\n\x1b[31mFailed to start PTY: "+err.Error()+"\x1b[0m\r\n")...)
		_ = conn.WriteMessage(websocket.BinaryMessage, errMsg)
		return
	}
	defer func() {
		_ = ptmx.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait() // 回收子进程，避免服务端累积 zombie 进程
		}
	}()

	// PTY stdout -> WebSocket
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

	// WebSocket -> PTY stdin / Setsize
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
