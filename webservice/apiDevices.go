package webservice

import (
	"fmt"
	"log"

	"scrmux/consts"
	db "scrmux/database"
	"scrmux/nexus"
	"scrmux/sdriver/gamestream"
	linuxDriver "scrmux/sdriver/linux"
	rockchipDriver "scrmux/sdriver/rockchip-hdmirx"
	"scrmux/sdriver/scrcpy"
	"uuid"

	"github.com/gin-gonic/gin"
)

const (
	DEVICE_AVAILABILITY_ONLINE  = "online"
	DEVICE_AVAILABILITY_OFFLINE = "offline"
	DEVICE_AVAILABILITY_UNKNOWN = "unknown"
)

type deviceView struct {
	db.DeviceInfo
	DeviceAvailability string `json:"device_availability"`
	DeviceADBState     string `json:"device_adb_state,omitempty"`
	DevicePairing      string `json:"device_pairing"`
	DeviceStreaming    bool   `json:"device_streaming"`
}

func (wm *WebMaster) handleListDevices(c *gin.Context) {
	wm.devicesDiscoveredMu.Lock()
	defer wm.devicesDiscoveredMu.Unlock()

	androidDevices, androidErr := scrcpy.GetDevices()
	linuxDevices, linuxErr := linuxDriver.GetDevices()
	rockchipDevices, rockchipErr := rockchipDriver.GetDevices()
	gamestreamDevices, gamestreamErr := gamestream.GetDevices()
	for name, err := range map[string]error{"Android": androidErr, "Linux": linuxErr, "Rockchip": rockchipErr, "GameStream": gamestreamErr} {
		if err != nil {
			log.Printf("[device-list] %s discovery failed: %v", name, err)
		}
	}

	var discovered []db.DeviceInfo
	adbStates := make(map[string]string)
	for _, d := range androidDevices {
		adbStates[d.DeviceID] = d.DeviceADBState
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID()})
	}
	for _, d := range linuxDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range rockchipDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range gamestreamDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, device := range discovered {
		if err := wm.registerDevice(device); err != nil {
			log.Printf("[device-list] Failed to register device: %v", err)
			c.JSON(500, gin.H{"error": "Internal server error"})
			return
		}
	}
	records, err := db.QueryAllDevices(consts.DB)
	if err != nil {
		log.Printf("Error querying all devices: %v", err)
		c.JSON(500, gin.H{"error": "Internal server error"})
		return
	}
	views := buildDeviceViews(records, discovered, adbStates, androidErr, linuxErr, rockchipErr)
	if err := updateGameStreamStatuses(c.Request.Context(), views); err != nil {
		log.Printf("[device-list] GameStream status check interrupted: %v", err)
		return
	}
	for i := range views {
		views[i].DeviceStreaming, _ = wm.Nexus.IsAlreadyStreaming(views[i].DeviceUUID)
	}
	c.JSON(200, gin.H{"devices": views})
}

func buildDeviceViews(records, discovered []db.DeviceInfo, adbStates map[string]string, androidErr, linuxErr, rockchipErr error) []deviceView {
	views := make([]deviceView, 0, len(records))
	for _, record := range records {
		view := deviceView{DeviceInfo: record, DeviceAvailability: DEVICE_AVAILABILITY_UNKNOWN, DevicePairing: "unknown"}
		switch record.DeviceType {
		case consts.DEVICE_TYPE_ANDROID:
			view.DeviceADBState = "unknown"
			if androidErr == nil {
				view.DeviceADBState = "absent"
				view.DeviceAvailability = DEVICE_AVAILABILITY_OFFLINE
				if state, found := adbStates[record.DeviceID]; found {
					view.DeviceADBState = state
					switch state {
					case "device", "unauthorized":
						view.DeviceAvailability = DEVICE_AVAILABILITY_ONLINE
					case "offline":
						view.DeviceAvailability = DEVICE_AVAILABILITY_OFFLINE
					default:
						view.DeviceAvailability = DEVICE_AVAILABILITY_UNKNOWN
					}
				}
			}
		case consts.DEVICE_TYPE_LINUX, consts.DEVICE_TYPE_ROCKCHIP_HDMIRX:
			scanErr := linuxErr
			if record.DeviceType == consts.DEVICE_TYPE_ROCKCHIP_HDMIRX {
				scanErr = rockchipErr
			}
			if scanErr == nil {
				view.DeviceAvailability = DEVICE_AVAILABILITY_OFFLINE
				for _, d := range discovered {
					if d.DeviceType == record.DeviceType && d.DeviceIP == record.DeviceIP && d.DevicePort == record.DevicePort {
						view.DeviceAvailability = DEVICE_AVAILABILITY_ONLINE
						break
					}
				}
			}
		case consts.DEVICE_TYPE_GAMESTREAM:
			if gamestream.IsHostPaired(record.DeviceIP) {
				view.DevicePairing = "credentials_present"
			}
		}
		views = append(views, view)
	}
	return views
}

func (wm *WebMaster) handleDeviceConfigDescription(c *gin.Context) {
	dtype := c.Query("device_type")
	// id := c.Query("device_id")
	switch dtype {
	case consts.DEVICE_TYPE_ANDROID:
		desc := scrcpy.ConfigDescription()
		c.JSON(200, desc)
	case consts.DEVICE_TYPE_LINUX:
		desc := linuxDriver.ConfigDescription()
		c.JSON(200, desc)
	case consts.DEVICE_TYPE_ROCKCHIP_HDMIRX:
		desc := rockchipDriver.ConfigDescription()
		c.JSON(200, desc)
	case consts.DEVICE_TYPE_GAMESTREAM:
		desc := gamestream.ConfigDescription()
		c.JSON(200, desc)
	case "universal":
		desc := nexus.ConfigDescription()
		c.JSON(200, desc)
	default:
		c.JSON(400, gin.H{"error": "Unsupported device type"})
		return
	}

}

func (wm *WebMaster) registerDevice(device db.DeviceInfo) error {
	exists, err := db.DeviceExists(consts.DB, device)
	if err != nil {
		return fmt.Errorf("check device existence: %w", err)
	}
	if !exists {
		if device.DeviceUUID == "" {
			device.DeviceUUID = uuid.New().String()
		}
		if device.DeviceDisplayName == "" {
			device.DeviceDisplayName = device.DeviceID
		}
		return db.InsertDevice(consts.DB, device)
	}
	return nil
}

// POST /api/device/remove
func (wm *WebMaster) handleRemoveDevice(c *gin.Context) {
	var req struct {
		DeviceUUID string `json:"device_uuid"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(400, gin.H{"error": "Invalid request"})
		return
	}
	deviceUUID := req.DeviceUUID
	if deviceUUID == "" {
		c.JSON(400, gin.H{"error": "Missing device_uuid"})
		return
	}
	wm.devicesDiscoveredMu.Lock()
	defer wm.devicesDiscoveredMu.Unlock()
	if err := db.DeleteDeviceByUUID(consts.DB, deviceUUID); err != nil {
		c.JSON(500, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{"status": "removed"})
}

func (wm *WebMaster) handleUpdateDeviceDisplayName(c *gin.Context) {
	var req struct {
		DeviceUUID string `json:"device_uuid"`
		Name       string `json:"device_display_name" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(400, gin.H{"error": "Invalid request"})
		return
	}
	// log.Printf("Updating display name for device UUID %s to %s", req.DeviceUUID, req.Name)
	if err := db.UpdateDeviceDisplayNameByUUID(consts.DB, req.DeviceUUID, req.Name); err != nil {
		c.JSON(500, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{"status": "updated"})
}
