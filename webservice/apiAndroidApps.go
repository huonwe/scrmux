package webservice

import (
	"scrmux/utils"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleAndroidListApps(ctx *gin.Context) {
	deviceID := ctx.GetString("device_id")
	if deviceID == "" {
		abortWithError(ctx, 403, "Forbidden")
		return
	}

	apps, err := utils.ListAndroidApps(deviceID)
	if err != nil {
		abortWithError(ctx, 500, err.Error())
		return
	}
	ctx.JSON(200, gin.H{"apps": apps})
}
