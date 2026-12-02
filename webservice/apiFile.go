package webservice

import (
	"io"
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
		abortWithError(ctx, 403, "Forbidden")
		return
	}

	binding, ok := wm.Nexus.GetRemoteBindingBySessionID(sessionID)
	if !ok {
		abortWithError(ctx, 404, "Session not found")
		return
	}

	log.Printf("MasterUserID: %v, CurrentUserID: %v", binding.GetMasterSession().UserID, userid)

	if binding.GetMasterSession().UserID != userid.(string) {
		abortWithError(ctx, 403, "Forbidden")
		return
	}
	filename := ctx.Query("filename")
	if filename == "" {
		abortWithError(ctx, 400, "Missing filename")
		return
	}
	check := ctx.Query("check")
	if check == "1" {
		ctx.JSON(200, gin.H{"msg": "OK"})
		return
	}
	size := ctx.Request.ContentLength
	if size <= 0 {
		abortWithError(ctx, 400, "Invalid Content-Length")
		return
	}

	if strings.HasSuffix(strings.ToLower(filename), ".apk") {
		// c.Request.Body 直接作为 io.Reader，全程不进内存、不写临时文件
		if err := utils.InstallAPKStream(ctx.Request.Body, size); err != nil {
			log.Printf("install apk failed: %v", err)
			abortWithError(ctx, 500, err.Error())
			return
		}
		ctx.JSON(200, gin.H{"msg": "Installed"})
		return
	} else {
		// to downloads directory on the device
		path := filepath.Join("/sdcard/Download", filename)
		if err := utils.PushFileStream(ctx.Request.Body, size, path); err != nil {
			log.Printf("push file failed: %v", err)
			abortWithError(ctx, 500, err.Error())
			return
		}
		ctx.JSON(200, gin.H{"msg": "Pushed"})
	}

}

func abortWithError(ctx *gin.Context, code int, msg string) {
	// 排空最多 10MB 的请求体，避免浏览器因连接被提前重置而卡在 Pending 状态
	_, _ = io.Copy(io.Discard, io.LimitReader(ctx.Request.Body, 10<<20))
	ctx.JSON(code, gin.H{"error": msg})
}
