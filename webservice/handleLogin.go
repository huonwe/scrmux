package webservice

import (
	"errors"
	"net/http"
	"strings"

	"scrmux/auth"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleLoginUI(c *gin.Context) {
	hasAdmin, err := wm.authService.HasAdmin()
	if err != nil {
		c.String(http.StatusInternalServerError, "账户状态检查失败")
		return
	}
	if !hasAdmin {
		c.Redirect(http.StatusFound, "/setup")
		return
	}
	// log.Println("PIN: ", wm.pin, "ClientIP: ", c.ClientIP())
	if wm.pin != "" && wm.isTrustedIP(c.ClientIP()) && c.Query("account") != "1" {
		c.Redirect(http.StatusFound, "/unlock")
		return
	}
	c.FileFromFS("login.html", http.FS(wm.staticFS))
}

func (wm *WebMaster) handleLogin(c *gin.Context) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请求格式无效"})
		return
	}

	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请输入用户名"})
		return
	}
	if req.Password == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请输入访问密码"})
		return
	}

	wm.authMu.Lock()
	token, err := wm.authService.Login(req.Username, req.Password)
	wm.authMu.Unlock()
	if err != nil {
		if errors.Is(err, auth.ErrInvalidCredentials) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "用户名或密码错误"})
		} else {
			accountError(c, err)
		}
		return
	}

	c.SetCookie("auth_token", token, 7*24*60*60, "/", "", false, true)
	c.JSON(http.StatusOK, gin.H{
		"message": "Success",
		"token":   token,
	})
}
