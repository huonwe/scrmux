package webservice

import (
	"fmt"
	"log"
	"net"
	"net/netip"
	"strconv"

	"scrmux/consts"
	db "scrmux/database"
	"scrmux/nexus"
	"scrmux/sdriver/demo"
	"scrmux/sdriver/gamestream"
	linuxDriver "scrmux/sdriver/linux"
	rockchipDriver "scrmux/sdriver/rockchip-hdmirx"
	"scrmux/sdriver/scrcpy"
	"scrmux/sdriver/vnc"
	"uuid"

	"github.com/gin-gonic/gin"
)

type deviceView struct {
	db.DeviceInfo
	DeviceAvailability string `json:"device_availability"`
	DeviceADBState     string `json:"device_adb_state,omitempty"`
	DevicePairing      string `json:"device_pairing"`
	DeviceStreaming    bool   `json:"device_streaming"`
	DeviceConnectionIP string `json:"device_connection_ip,omitempty"`
}

func (wm *WebMaster) handleListDevices(c *gin.Context) {
	wm.devicesDiscoveredMu.Lock()
	defer wm.devicesDiscoveredMu.Unlock()

	if consts.DEMO_MODE {
		demoDevice := demo.GetDemoDevice()
		exist, _ := db.DeviceExistsByUUID(consts.DB, demoDevice.GetDeviceUUID())
		if exist {
			// Device already exists, no need to insert
		} else {
			_ = db.InsertDevice(consts.DB, db.DeviceInfo{DeviceUUID: demoDevice.GetDeviceUUID(), DeviceType: demoDevice.GetType(), DeviceID: demoDevice.DeviceID})
		}
		view := deviceView{
			DeviceInfo:         db.DeviceInfo{DeviceType: demoDevice.GetType(), DeviceUUID: demoDevice.GetDeviceUUID(), DeviceID: demoDevice.DeviceID},
			DeviceAvailability: consts.DEVICE_AVAILABILITY_ONLINE,
			DevicePairing:      "paired",
			DeviceStreaming:    true,
		}
		c.JSON(200, gin.H{"devices": []deviceView{view}})
		return
	}

	androidDevices, androidErr := scrcpy.GetDevices()
	linuxDevices, linuxErr := linuxDriver.GetDevices()
	rockchipDevices, rockchipErr := rockchipDriver.GetDevices()
	gamestreamDevices, gamestreamErr := gamestream.GetDevices()

	vncDevices, vncErr := vnc.GetDevices()
	for name, err := range map[string]error{"Android": androidErr, "Linux": linuxErr, "Rockchip": rockchipErr, "GameStream": gamestreamErr, "VNC": vncErr} {
		if err != nil {
			log.Printf("[device-list] %s discovery failed: %v", name, err)
		}
	}

	var discovered []db.DeviceInfo
	adbStates := make(map[string]string)
	for _, d := range androidDevices {
		adbStates[d.DeviceID] = d.DeviceADBState
		device := db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID()}
		if host, port, err := net.SplitHostPort(d.DeviceID); err == nil {
			if _, err := netip.ParseAddr(host); err == nil {
				device.DeviceIP = host
				device.DevicePort, _ = strconv.Atoi(port)
			}
		}
		discovered = append(discovered, device)
	}
	for _, d := range linuxDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range rockchipDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for _, d := range gamestreamDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DeviceIPv6: d.IPv6, DevicePreferredIP: d.PreferredIP, DevicePort: d.GetPort()})
	}
	for _, d := range vncDevices {
		discovered = append(discovered, db.DeviceInfo{DeviceType: d.GetType(), DeviceID: d.GetDeviceID(), DeviceIP: d.GetIP(), DevicePort: d.GetPort()})
	}
	for i := range discovered {
		normalizeDeviceAddress(&discovered[i])
		if err := wm.registerDevice(discovered[i]); err != nil {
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
	views := buildDeviceViews(records, discovered, adbStates, androidErr, linuxErr, rockchipErr, vncErr)
	if err := updateGameStreamStatuses(c.Request.Context(), views); err != nil {
		log.Printf("[device-list] GameStream status check interrupted: %v", err)
		return
	}
	for i := range views {
		views[i].DeviceStreaming, _ = wm.Nexus.GetStreamingConfigByRemoteUUID(views[i].DeviceUUID)
	}
	c.JSON(200, gin.H{"devices": views})
}

func buildDeviceViews(records, discovered []db.DeviceInfo, adbStates map[string]string, androidErr, linuxErr, rockchipErr, vncErr error) []deviceView {
	views := make([]deviceView, 0, len(records))
	for _, record := range records {
		view := deviceView{DeviceInfo: record, DeviceAvailability: consts.DEVICE_AVAILABILITY_UNKNOWN, DevicePairing: "unknown"}
		switch record.DeviceType {
		case consts.DEVICE_TYPE_ANDROID:
			view.DeviceADBState = "unknown"
			if androidErr == nil {
				view.DeviceADBState = "absent"
				view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
				if state, found := adbStates[record.DeviceID]; found {
					view.DeviceADBState = state
					switch state {
					case "device", "unauthorized":
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
					case "offline":
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
					default:
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_UNKNOWN
					}
				}
			}
		case consts.DEVICE_TYPE_LINUX, consts.DEVICE_TYPE_ROCKCHIP_HDMIRX:
			scanErr := linuxErr
			if record.DeviceType == consts.DEVICE_TYPE_ROCKCHIP_HDMIRX {
				scanErr = rockchipErr
			}
			if scanErr == nil {
				view.DeviceAvailability = consts.DEVICE_AVAILABILITY_OFFLINE
				for _, d := range discovered {
					if d.DeviceType == record.DeviceType && d.DevicePort == record.DevicePort &&
						(record.DeviceIP != "" && d.DeviceIP == record.DeviceIP ||
							record.DeviceIPv6 != "" && d.DeviceIPv6 == record.DeviceIPv6) {
						view.DeviceAvailability = consts.DEVICE_AVAILABILITY_ONLINE
						break
					}
				}
			}
		case consts.DEVICE_TYPE_GAMESTREAM:
			if gamestream.IsHostPaired(record.DeviceIP) || gamestream.IsHostPaired(record.DeviceIPv6) {
				view.DevicePairing = "credentials_present"
			}
			view.DeviceConnectionIP = gamestream.PreferredAddress(record.DevicePreferredIP, record.DeviceIP, record.DeviceIPv6)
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
	case consts.DEVICE_TYPE_VNC:
		desc := vnc.ConfigDescription()
		c.JSON(200, desc)
	case consts.DEVICE_TYPE_DEMO:
		c.JSON(200, gin.H{})
	case "universal":
		desc := nexus.ConfigDescription()
		c.JSON(200, desc)
	default:
		c.JSON(400, gin.H{"error": "Unsupported device type"})
		return
	}

}

func normalizeDeviceAddress(device *db.DeviceInfo) {
	if ip, err := netip.ParseAddr(device.DeviceIP); err == nil && ip.Is6() && !ip.Is4In6() {
		device.DeviceIPv6, device.DeviceIP = device.DeviceIP, ""
	}
}

func (wm *WebMaster) registerDevice(device db.DeviceInfo) error {
	if device.DeviceType == consts.DEVICE_TYPE_GAMESTREAM && device.DevicePreferredIP == "" {
		device.DevicePreferredIP = device.DeviceIP
		if device.DevicePreferredIP == "" {
			device.DevicePreferredIP = device.DeviceIPv6
		}
	}
	normalizeDeviceAddress(&device)
	if device.DeviceType == consts.DEVICE_TYPE_GAMESTREAM || device.DeviceType == consts.DEVICE_TYPE_ANDROID {
		records, err := db.QueryAllDevices(consts.DB)
		if err != nil {
			return fmt.Errorf("query devices: %w", err)
		}
		var matches []db.DeviceInfo
		for _, record := range records {
			if record.DeviceType != device.DeviceType {
				continue
			}
			if device.DeviceType == consts.DEVICE_TYPE_ANDROID {
				if record.DeviceID == device.DeviceID {
					matches = append(matches, record)
				}
			} else if record.DevicePort == device.DevicePort &&
				(device.DeviceIP != "" && record.DeviceIP == device.DeviceIP ||
					device.DeviceIPv6 != "" && record.DeviceIPv6 == device.DeviceIPv6) {
				matches = append(matches, record)
			}
		}
		if len(matches) > 1 {
			return nil
		}
		if len(matches) == 1 {
			record := matches[0]
			if record.DeviceIP == "" {
				record.DeviceIP = device.DeviceIP
			}
			if record.DeviceIPv6 == "" {
				record.DeviceIPv6 = device.DeviceIPv6
			}
			if record.DevicePort == 0 {
				record.DevicePort = device.DevicePort
			}
			if record.DevicePreferredIP == "" {
				record.DevicePreferredIP = device.DevicePreferredIP
			}
			return db.UpdateDeviceAddresses(consts.DB, record)
		}
	}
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
	// If a user wants to remove an Android device, he might also expect the device to be disconnected from ADB
	// If it's Android device, run adb disconnect before deleting it from the database
	device, err := db.QueryDeviceByUUID(consts.DB, deviceUUID)
	if err != nil {
		log.Printf("Failed to query device by UUID: %v", err)
	}
	if device.DeviceType == consts.DEVICE_TYPE_ANDROID {
		// Run adb disconnect for the Android device
		// (Assuming you have a function runAdbDisconnect that handles this)
		if err := scrcpy.DisconnectDevice(device.DeviceID); err != nil {
			log.Printf("Failed to disconnect Android device: %v", err)
		}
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
