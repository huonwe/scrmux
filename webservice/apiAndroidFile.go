package webservice

import (
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"scrmux/utils"
	"strings"

	"github.com/gin-gonic/gin"
)

func (wm *WebMaster) handleAndroidPushFile(ctx *gin.Context) {
	deviceID := ctx.GetString("device_id")
	if deviceID == "" {
		abortWithError(ctx, 403, "Forbidden")
		return
	}

	if ctx.Query("check") != "" {
		ctx.JSON(200, gin.H{"msg": "Success"})
		return
	}

	filename := ctx.Query("filename")
	if filename == "" {
		log.Printf("missing filename")
		abortWithError(ctx, 400, "Missing filename")
		return
	}

	size := ctx.Request.ContentLength
	if size <= 0 {
		log.Printf("invalid content length: %d", size)
		abortWithError(ctx, 400, "Invalid Content-Length")
		return
	}

	if strings.HasSuffix(strings.ToLower(filename), ".apk") {
		// c.Request.Body 直接作为 io.Reader，全程不进内存、不写临时文件
		if err := utils.InstallAPKStream(ctx.Request.Body, size, deviceID); err != nil {
			log.Printf("install apk failed: %v", err)
			abortWithError(ctx, 500, err.Error())
			return
		}
		ctx.JSON(200, gin.H{"msg": "Installed"})
		return
	} else {

		// to downloads directory on the device
		path := filepath.Join("/sdcard/Download", filename)
		if err := utils.PushFileStream(ctx.Request.Body, size, path, deviceID); err != nil {
			log.Printf("push file failed: %v", err)
			abortWithError(ctx, 500, err.Error())
			return
		}
		ctx.JSON(200, gin.H{"msg": "Pushed"})
	}

}

func (wm *WebMaster) handleAndroidListFiles(ctx *gin.Context) {
	deviceID := ctx.GetString("device_id")
	if deviceID == "" {
		abortWithError(ctx, 403, "Forbidden")
		return
	}
	dir, ok := androidFilePath(ctx, true)
	if !ok {
		return
	}
	files, err := utils.ListAndroidFiles(ctx.Request.Context(), deviceID, dir)
	if errors.Is(err, utils.ErrAndroidFileAccess) {
		ctx.JSON(http.StatusForbidden, gin.H{"error": "Access denied or directory does not exist"})
		return
	}
	if err != nil {
		log.Printf("list Android files failed: %v", err)
		ctx.JSON(http.StatusBadGateway, gin.H{"error": "Failed to list files on device"})
		return
	}
	ctx.JSON(http.StatusOK, gin.H{"path": dir, "files": files})
}

func androidFilePath(ctx *gin.Context, defaultDir bool) (string, bool) {
	value := ctx.Query("path")
	if value == "" && defaultDir {
		value = "/sdcard"
	}
	if !strings.HasPrefix(value, "/") || strings.ContainsRune(value, 0) {
		ctx.JSON(http.StatusBadRequest, gin.H{"error": "An absolute Android path is required"})
		return "", false
	}
	return path.Clean(value), true
}

func (wm *WebMaster) handleAndroidDownloadFile(ctx *gin.Context) {
	deviceID := ctx.GetString("device_id")
	if deviceID == "" {
		abortWithError(ctx, 403, "Forbidden")
		return
	}
	remotePath, ok := androidFilePath(ctx, false)
	if !ok {
		return
	}
	downloadAndroidFile(ctx, deviceID, remotePath)
}

func downloadAndroidFile(ctx *gin.Context, deviceID, remotePath string) {
	temp, err := os.CreateTemp("", "scrmux-download-*")
	if err != nil {
		log.Printf("create Android download file failed: %v", err)
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to prepare download"})
		return
	}
	defer func() {
		if err := temp.Close(); err != nil {
			log.Printf("close Android download file: %v", err)
		}
		if err := os.Remove(temp.Name()); err != nil {
			log.Printf("remove Android download file: %v", err)
		}
	}()
	cmd, output, stderr, err := utils.OpenAndroidFile(ctx.Request.Context(), deviceID, remotePath)
	if err != nil {
		log.Printf("start Android file download failed: %v", err)
		ctx.JSON(http.StatusBadGateway, gin.H{"error": "Failed to download file from device"})
		return
	}
	defer output.Close()
	_, copyErr := io.Copy(temp, output)
	if copyErr != nil {
		_ = cmd.Process.Kill()
	}
	err = cmd.Wait()
	if copyErr != nil || err != nil {
		var exitErr *exec.ExitError
		if copyErr == nil && errors.As(err, &exitErr) && exitErr.ExitCode() == 13 {
			ctx.JSON(http.StatusForbidden, gin.H{"error": "Access denied or file does not exist"})
		} else {
			log.Printf("Android file download failed: copy=%v adb=%v: %s", copyErr, err, stderr.String())
			ctx.JSON(http.StatusBadGateway, gin.H{"error": "Failed to download file from device"})
		}
		return
	}
	ctx.Header("Content-Type", "application/octet-stream")
	ctx.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(remotePath)}))
	info, err := temp.Stat()
	if err != nil {
		log.Printf("stat Android download file failed: %v", err)
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to prepare download"})
		return
	}
	http.ServeContent(ctx.Writer, ctx.Request, path.Base(remotePath), info.ModTime(), temp)
}

func abortWithError(ctx *gin.Context, code int, msg string) {
	// 排空最多 10MB 的请求体，避免浏览器因连接被提前重置而卡在 Pending 状态
	_, _ = io.Copy(io.Discard, io.LimitReader(ctx.Request.Body, 10<<20))
	ctx.JSON(code, gin.H{"error": msg})
}
