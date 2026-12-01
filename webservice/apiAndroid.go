package webservice

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"scrmux/webservice/android"

	"github.com/gin-gonic/gin"
	"github.com/skip2/go-qrcode"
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

// handleAndroidQR creates a fresh Android wireless debugging challenge.
func (wm *WebMaster) handleAndroidQR(c *gin.Context) {
	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate pairing credentials"})
		return
	}
	service := "studio-" + hex.EncodeToString(random[:8])
	password := hex.EncodeToString(random[8:])
	png, err := qrcode.Encode("WIFI:T:ADB;S:"+service+";P:"+password+";;", qrcode.Medium, 256)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate pairing QR code"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{
		"service":  service,
		"password": password,
		"image":    "data:image/png;base64," + base64.StdEncoding.EncodeToString(png),
	})
}

func (wm *WebMaster) handleAndroidQRPair(c *gin.Context) {
	var req struct {
		androidAddressRequest
		Password string `json:"password"`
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
	if len(req.Password) != 32 || strings.Trim(req.Password, "0123456789abcdef") != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid QR pairing password"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	if err := android.PairDeviceContext(ctx, address, req.Password); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": strings.ReplaceAll(err.Error(), req.Password, "[redacted]")})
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
