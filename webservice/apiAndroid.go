package webservice

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"

	"scrmux/webservice/android"

	"github.com/gin-gonic/gin"
)

type androidAddressRequest struct {
	IP   string `json:"device_ip"`
	Port int    `json:"device_port"`
}

func (req androidAddressRequest) address(defaultPort int) (string, error) {
	ip := strings.TrimSpace(req.IP)
	parsed, err := netip.ParseAddr(ip)
	if err != nil || (parsed.Is6() && parsed.IsLinkLocalUnicast() && parsed.Zone() == "") {
		return "", fmt.Errorf("device_ip must be a valid IP address")
	}
	port := req.Port
	if port == 0 {
		port = defaultPort
	}
	if port < 1 || port > 65535 {
		return "", fmt.Errorf("device_port must be between 1 and 65535")
	}
	return net.JoinHostPort(ip, strconv.Itoa(port)), nil
}

// POST /api/android/discover
func (wm *WebMaster) handleAndroidDiscover(c *gin.Context) {
	devices, err := android.FindAndroidDevices(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"devices": devices})
}

// POST /api/android/pair {"device_ip":"192.168.1.2","device_port":12345,"code":"123456"}
func (wm *WebMaster) handleAndroidPair(c *gin.Context) {
	var req struct {
		androidAddressRequest
		Code string `json:"code"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request: " + err.Error()})
		return
	}
	address, err := req.address(0)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "code must be six digits"})
		return
	}
	if err := android.PairDevice(address, req.Code); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "paired"})
}

// POST /api/android/connect {"device_ip":"192.168.1.2","device_port":5555}
func (wm *WebMaster) handleAndroidConnect(c *gin.Context) {
	var req androidAddressRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request: " + err.Error()})
		return
	}
	address, err := req.address(5555)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := android.GetManager().AddWiFi(address); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "connected"})
}
