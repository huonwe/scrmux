package webservice

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleAuthStatus(c *gin.Context) {
	role := c.GetString("role")
	if role == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "未登录"})
		return
	}

	username := c.GetString("username")
	if username == "" {
		username = "未知用户"
	}
	loginMethod := c.GetString("login_method")
	if loginMethod == "" {
		loginMethod = "unknown"
	}

	c.JSON(http.StatusOK, gin.H{
		"username":     username,
		"role":         role,
		"login_method": loginMethod,
	})
}
