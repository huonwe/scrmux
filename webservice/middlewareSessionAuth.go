package webservice

import (
	"scrmux/nexus"

	"github.com/gin-gonic/gin"
)

// MasterAdvancedMiddleware 校验当前 session 为对应 remoteBinding 的 master session 且拥有 advanced 权限；
// 若目标设备为 Android，则顺手将 device_id 写入 Gin Context。
func MasterAdvancedMiddleware(nexus *nexus.Nexus) gin.HandlerFunc {
	return func(c *gin.Context) {
		userid, exists := c.Get("userid")
		userIDStr, ok := userid.(string)
		// 与 Authenticate 保持一致：判断是否存在且非空
		if !exists || !ok || userIDStr == "" {
			abortWithError(c, 403, "Forbidden")
			return
		}

		sessionID := c.Query("session_id")
		if sessionID == "" {
			sessionID = c.Param("session_id")
		}
		if sessionID == "" {
			abortWithError(c, 403, "Forbidden")
			return
		}
		c.Set("session_id", sessionID)

		// 若请求带有 remote_uuid（Query 或 Param），一并传入校验；没有则传空串跳过该项
		remoteUUID := c.Query("remote_uuid")
		if remoteUUID == "" {
			remoteUUID = c.Param("remote_uuid")
		}

		deviceID, isAndroid, found, allowed := nexus.CheckMasterAdvancedPermission(
			sessionID,
			userIDStr,
			remoteUUID,
			c.ClientIP(),
			c.GetHeader("User-Agent"),
		)
		if !found {
			abortWithError(c, 404, "Session not found")
			return
		}
		if !allowed {
			abortWithError(c, 403, "Forbidden")
			return
		}

		// 如果是 Android，顺手把 device_id 写入 Context
		if isAndroid && deviceID != "" {
			c.Set("device_id", deviceID)
		}

		c.Next()
	}
}
