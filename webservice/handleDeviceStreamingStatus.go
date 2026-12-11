package webservice

import (
	"log"
	"maps"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleDeviceStreamingStatus(ctx *gin.Context) {
	device_uuid := ctx.Query("device_uuid")
	isStreaming, remoteConfig := wm.Nexus.GetStreamingConfigByRemoteUUID(device_uuid)
	userView := maps.Clone(remoteConfig)
	delete(userView, "vnc_password")
	// delete(userView, "device_ip")
	// delete(userView, "device_port")
	if isStreaming {
		log.Printf("Device %s is streaming with config: %+v", device_uuid, remoteConfig)
		ctx.JSON(200, gin.H{
			"device_streaming":     true,
			"device_stream_config": userView,
		})
	} else {
		ctx.JSON(200, gin.H{
			"device_streaming": false,
		})
	}
}
