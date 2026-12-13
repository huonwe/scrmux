package webservice

import (
	db "scrmux/database"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleAccountStorage(c *gin.Context) {
	userID, exists := c.Get("userid")
	if !exists {
		c.JSON(401, gin.H{"error": "unauthorized"})
		return
	}
	uid := userID.(string)

	method := c.Request.Method

	switch method {
	case "POST":
		var req struct {
			KeyName string `json:"key_name"`
			Data    []byte `json:"data"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"error": "invalid request"})
			return
		}
		err := db.SaveUserStorage(uid, req.KeyName, req.Data)
		if err != nil {
			c.JSON(500, gin.H{"error": "failed to save data"})
			return
		}
		c.JSON(200, gin.H{"status": "success"})
	case "GET":
		keyName := c.Query("key")
		data, err := db.LoadUserStorage(uid, keyName)
		if err != nil {
			c.JSON(500, gin.H{"error": "failed to load data"})
			return
		}
		c.JSON(200, gin.H{"data": data})
	default:
		c.JSON(405, gin.H{"error": "method not allowed"})
	}
}
