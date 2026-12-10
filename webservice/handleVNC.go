package webservice

import (
	"log"
	"net/http"
	"scrmux/consts"
	db "scrmux/database"
	"uuid"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleCreateVncDevice(c *gin.Context) {
	var req struct {
		DisplayName string `json:"displayName"`
		IP          string `json:"ip"`
		Port        int    `json:"port"`
		Password    string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	encryptedPassword, err := db.Encrypt(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	device := db.DeviceInfo{
		DeviceUUID:        uuid.New().String(),
		DeviceType:        consts.DEVICE_TYPE_VNC,
		DeviceDisplayName: req.DisplayName,
		DeviceIP:          req.IP,
		DevicePort:        req.Port,
		DevicePassword:    encryptedPassword,
	}
	log.Printf("Creating VNC device: %+v", device)
	if err := db.InsertVncDevice(consts.DB, device); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"deviceUUID": device.DeviceUUID})
}
