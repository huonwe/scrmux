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
	"sort"
	"strconv"
	"strings"
	"time"

	"scrmux/sdriver/scrcpy"

	"github.com/gin-gonic/gin"
	"github.com/skip2/go-qrcode"
)

type androidAddressRequest struct {
	IP        string   `json:"device_ip"`
	Addresses []string `json:"device_addresses"`
	Port      int      `json:"device_port"`
}

func (req androidAddressRequest) addresses(defaultPort int) ([]string, error) {
	port := req.Port
	if port == 0 {
		port = defaultPort
	}
	if port < 1 || port > 65535 {
		return nil, fmt.Errorf("device_port must be between 1 and 65535")
	}
	if strings.TrimSpace(req.IP) == "" {
		return nil, fmt.Errorf("device_ip must be a valid IP address")
	}
	ips := append([]string{req.IP}, req.Addresses...)
	unique := make(map[netip.Addr]bool)
	var parsedIPs []netip.Addr
	for _, raw := range ips {
		ip, err := netip.ParseAddr(strings.TrimSpace(raw))
		if err != nil || (ip.Is6() && ip.IsLinkLocalUnicast() && ip.Zone() == "") {
			return nil, fmt.Errorf("device address %q must be a valid IP address", raw)
		}
		ip = ip.Unmap()
		if !unique[ip] {
			unique[ip] = true
			parsedIPs = append(parsedIPs, ip)
		}
	}
	sort.SliceStable(parsedIPs, func(i, j int) bool {
		return parsedIPs[i].Is4() && !parsedIPs[j].Is4()
	})
	addresses := make([]string, 0, len(parsedIPs))
	for _, ip := range parsedIPs {
		addresses = append(addresses, net.JoinHostPort(ip.String(), strconv.Itoa(port)))
	}
	return addresses, nil
}

// POST /api/android/discover
func (wm *WebMaster) handleAndroidDiscover(c *gin.Context) {
	devices, err := scrcpy.FindAndroidDevices(c.Request.Context())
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
	addresses, err := req.addresses(0)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "code must be six digits"})
		return
	}
	if err := scrcpy.PairDevicesContext(c.Request.Context(), addresses, req.Code); err != nil {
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
	addresses, err := req.addresses(0)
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
	if err := scrcpy.PairDevicesContext(ctx, addresses, req.Password); err != nil {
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
	addresses, err := req.addresses(5555)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := scrcpy.ConnectDevicesContext(c.Request.Context(), addresses); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "connected"})
}
