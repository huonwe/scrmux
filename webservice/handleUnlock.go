package webservice

import (
	"crypto/subtle"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

type UnlockAttemptRecord struct {
	Attempts  int
	IsLocked  bool
	LockUntil time.Time
}

const (
	maxUnlockAttempts = 5
	lockDuration      = 10 * time.Minute
)

func (wm *WebMaster) handleUnlock(c *gin.Context) {
	sIP := c.ClientIP()
	if !wm.isTrustedIP(sIP) {
		c.JSON(http.StatusForbidden, gin.H{"result": "error", "message": "PIN login is only available from trusted IPs"})
		return
	}

	var req struct {
		PIN string `json:"pin" binding:"required"`
	}
	// 使用 ShouldBindJSON 避免重复写 Header
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"result": "error", "message": "Invalid request"})
		return
	}

	wm.pinMu.Lock()
	defer wm.pinMu.Unlock()

	if wm.pin == "" {
		c.JSON(http.StatusBadRequest, gin.H{"result": "error", "message": "PIN login is not enabled"})
		return
	}

	now := time.Now()
	record := wm.UnlockAttemptRecords[sIP]

	// 1. 检查锁定状态
	if record.IsLocked {
		if now.Before(record.LockUntil) {
			c.JSON(http.StatusOK, gin.H{
				"result":    "failed",
				"message":   "Too many attempts, please try again later",
				"leftTries": 0,
				"lockUntil": record.LockUntil,
			})
			return
		}
		// 锁定已过期，重置状态
		record = UnlockAttemptRecord{}
	}

	// 2. 常量时间比对 PIN，防时序攻击
	if subtle.ConstantTimeCompare([]byte(req.PIN), []byte(wm.pin)) != 1 {
		record.Attempts++
		if record.Attempts >= maxUnlockAttempts {
			record.IsLocked = true
			record.LockUntil = now.Add(lockDuration)
			wm.UnlockAttemptRecords[sIP] = record

			c.JSON(http.StatusOK, gin.H{
				"result":    "failed",
				"message":   "Too many attempts, please try again later",
				"leftTries": 0,
				"lockUntil": record.LockUntil,
			})
			return
		}

		wm.UnlockAttemptRecords[sIP] = record
		c.JSON(http.StatusOK, gin.H{
			"result":    "failed",
			"message":   "Incorrect PIN",
			"leftTries": maxUnlockAttempts - record.Attempts,
		})
		return
	}

	// 3. 验证成功
	token, err := wm.GenerateTokenForPIN()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"result": "error", "message": "Token Generation Failed"})
		return
	}

	delete(wm.UnlockAttemptRecords, sIP)
	c.SetCookie("auth_token", token, 3600*2, "/", "", false, true)
	c.JSON(http.StatusOK, gin.H{"result": "success", "message": "Unlocked", "token": token})
}
