package webservice

import (
	"log"
	"path/filepath"
	"scrmux/utils"
	"strings"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleAndroidPushFile(ctx *gin.Context) {
	// userid 来自 JWT 的 jti，可能为空串，因此只判断是否存在，与 handleScreenWS 保持一致
	userid, exists := ctx.Get("userid")
	sessionID := ctx.Query("session_id")

	if !exists || sessionID == "" {
		ctx.JSON(400, gin.H{"error": "Missing userid or session_id"})
		return
	}

	binding, ok := wm.Nexus.GetRemoteBindingBySessionID(sessionID)
	if !ok {
		ctx.JSON(404, gin.H{"error": "Session not found"})
		return
	}

	log.Printf("MasterUserID: %v, CurrentUserID: %v", binding.GetMasterSession().UserID, userid)

	if binding.GetMasterSession().UserID != userid.(string) {
		ctx.JSON(403, gin.H{"error": "Forbidden"})
		return
	}
	filename := ctx.Query("filename")
	if filename == "" {
		ctx.JSON(400, gin.H{"error": "Missing filename"})
		return
	}
	size := ctx.Request.ContentLength
	if size <= 0 {
		ctx.JSON(400, gin.H{"error": "Invalid Content-Length"})
		return
	}
	if strings.HasSuffix(strings.ToLower(filename), ".apk") {
		// c.Request.Body 直接作为 io.Reader，全程不进内存、不写临时文件
		if err := utils.InstallAPKStream(ctx.Request.Body, size); err != nil {
			log.Printf("install apk failed: %v", err)
			ctx.JSON(500, gin.H{"error": err.Error()})
			return
		}
		ctx.JSON(200, gin.H{"msg": "Installed"})
		return
	} else {
		// to downloads directory on the device
		path := filepath.Join("/sdcard/Download", filename)
		if err := utils.PushFileStream(ctx.Request.Body, size, path); err != nil {
			log.Printf("push file failed: %v", err)
			ctx.JSON(500, gin.H{"error": err.Error()})
			return
		}
		ctx.JSON(200, gin.H{"msg": "Pushed"})
	}

}
