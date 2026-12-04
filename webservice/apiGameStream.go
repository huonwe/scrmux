package webservice

import (
	"context"
	"errors"
	"log"
	"net"
	"scrmux/consts"
	db "scrmux/database"
	"scrmux/sdriver/gamestream"
	"sync"

	"github.com/gin-gonic/gin"
)

func updateGameStreamStatuses(ctx context.Context, devices []deviceView) error {
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	for i := range devices {
		if devices[i].DeviceType != consts.DEVICE_TYPE_GAMESTREAM {
			continue
		}
		select {
		case limit <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			return ctx.Err()
		}
		wg.Add(1)
		go func(device *deviceView) {
			defer wg.Done()
			defer func() { <-limit }()
			device.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
			if device.DeviceIP == "" && device.DeviceIPv6 == "" {
				device.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
			}
			for _, ip := range []string{device.DeviceIP, device.DeviceIPv6} {
				if ip == "" {
					continue
				}
				err := gamestream.CheckHostOnline(ctx, ip, device.DevicePort)
				if err == nil {
					device.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
					return
				}
				log.Printf("[device-list] GameStream host %s:%d status check failed: %v", ip, device.DevicePort, err)
				var networkError *net.OpError
				if !errors.As(err, &networkError) && !errors.Is(err, context.DeadlineExceeded) {
					device.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
				}
			}
		}(&devices[i])
	}
	wg.Wait()
	return ctx.Err()
}

func (wm *WebMaster) handleGameStreamDiscover(c *gin.Context) {
	devices, err := gamestream.DiscoverDevices()
	if err != nil {
		c.JSON(500, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{"devices": gamestream.GroupDiscoveredDevices(devices)})
}

func (wm *WebMaster) handleGameStreamPair(c *gin.Context) {
	var req struct {
		DeviceID string `json:"device_id"`
		IP       string `json:"device_ip"`
		Port     int    `json:"device_port"`
		PIN      string `json:"pin"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(400, gin.H{"error": "Invalid request"})
		return
	}
	if req.Port <= 0 {
		req.Port = 47989
	}
	if err := gamestream.PairDevice(req.IP, req.Port, req.PIN); err != nil {
		log.Printf("[gamestream] pair %s:%d failed: %v", req.IP, req.Port, err)
		c.JSON(500, gin.H{"error": err.Error()})
		return
	}
	deviceID := req.DeviceID
	if deviceID == "" {
		deviceID = req.IP
	}
	wm.devicesDiscoveredMu.Lock()
	err := wm.registerDevice(db.DeviceInfo{
		DeviceType: consts.DEVICE_TYPE_GAMESTREAM,
		DeviceID:   deviceID,
		DeviceIP:   req.IP,
		DevicePort: req.Port,
	})
	wm.devicesDiscoveredMu.Unlock()
	if err != nil {
		log.Printf("[gamestream] Failed to register paired host: %v", err)
		c.JSON(500, gin.H{"error": "Failed to register paired host"})
		return
	}
	c.JSON(200, gin.H{"status": "paired"})
}
