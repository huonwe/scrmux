package db

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"

	"scrmux/consts"

	"github.com/zalando/go-keyring"
)

type DeviceInfo struct {
	DeviceUUID string `json:"device_uuid"`
	DeviceType string `json:"device_type"`
	// DeviceID is used for Android devices to uniquely identify the device (serial number). For other device types, it may be empty.
	DeviceID          string `json:"device_id"`
	DeviceDisplayName string `json:"device_display_name"`
	DeviceIP          string `json:"device_ip"`
	DeviceIPv6        string `json:"device_ipv6"`
	DevicePreferredIP string `json:"device_preferred_ip,omitempty"`
	DevicePort        int    `json:"device_port"`
	DevicePassword    string `json:"device_password,omitempty"`
}

func QueryDeviceTypeByUUID(db *sql.DB, deviceUUID string) (string, error) {
	var deviceType string
	err := db.QueryRow("SELECT device_type FROM devices WHERE device_uuid = ?", deviceUUID).Scan(&deviceType)
	return deviceType, err
}

func DeviceExists(db *sql.DB, device DeviceInfo) (bool, error) {
	var exists bool
	var err error
	if device.DeviceType == consts.DEVICE_TYPE_ANDROID {
		err = db.QueryRow("SELECT EXISTS(SELECT 1 FROM devices WHERE device_type = ? AND device_id = ?)", device.DeviceType, device.DeviceID).Scan(&exists)
	} else {
		err = db.QueryRow(`SELECT EXISTS(SELECT 1 FROM devices WHERE device_type = ? AND device_port = ?
			AND ((? != '' AND device_ip = ?) OR (? != '' AND device_ipv6 = ?)))`,
			device.DeviceType, device.DevicePort, device.DeviceIP, device.DeviceIP, device.DeviceIPv6, device.DeviceIPv6).Scan(&exists)
	}
	return exists, err
}

func DeviceExistsByUUID(db *sql.DB, deviceUUID string) (bool, error) {
	var exists bool
	err := db.QueryRow("SELECT EXISTS(SELECT 1 FROM devices WHERE device_uuid = ?)", deviceUUID).Scan(&exists)
	return exists, err
}

func InsertDevice(db *sql.DB, device DeviceInfo) error {
	_, err := db.Exec("INSERT INTO devices (device_uuid, device_type, device_id, device_display_name, device_ip, device_ipv6, device_preferred_ip, device_port) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
		device.DeviceUUID, device.DeviceType, device.DeviceID, device.DeviceDisplayName, device.DeviceIP, device.DeviceIPv6, device.DevicePreferredIP, device.DevicePort)
	return err
}

func DeleteDeviceByUUID(db *sql.DB, deviceUUID string) error {
	_, err := db.Exec("DELETE FROM devices WHERE device_uuid = ?", deviceUUID)
	return err
}

func QueryDeviceByUUID(db *sql.DB, deviceUUID string) (DeviceInfo, error) {
	var device DeviceInfo
	err := db.QueryRow("SELECT device_uuid, device_type, device_id, device_display_name, COALESCE(device_ip, ''), COALESCE(device_ipv6, ''), COALESCE(device_preferred_ip, ''), COALESCE(device_port, 0), COALESCE(device_password, '') FROM devices WHERE device_uuid = ?", deviceUUID).
		Scan(&device.DeviceUUID, &device.DeviceType, &device.DeviceID, &device.DeviceDisplayName, &device.DeviceIP, &device.DeviceIPv6, &device.DevicePreferredIP, &device.DevicePort, &device.DevicePassword)
	return device, err
}

func QueryAllDevices(db *sql.DB) ([]DeviceInfo, error) {
	rows, err := db.Query("SELECT device_uuid, device_type, device_id, device_display_name, COALESCE(device_ip, ''), COALESCE(device_ipv6, ''), COALESCE(device_preferred_ip, ''), COALESCE(device_port, 0) FROM devices ORDER BY device_row_id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var devices []DeviceInfo
	for rows.Next() {
		var device DeviceInfo
		if err := rows.Scan(&device.DeviceUUID, &device.DeviceType, &device.DeviceID, &device.DeviceDisplayName, &device.DeviceIP, &device.DeviceIPv6, &device.DevicePreferredIP, &device.DevicePort); err != nil {
			return nil, err
		}
		devices = append(devices, device)
	}
	return devices, rows.Err()
}

func UpdateDeviceAddresses(db *sql.DB, device DeviceInfo) error {
	_, err := db.Exec("UPDATE devices SET device_ip = ?, device_ipv6 = ?, device_preferred_ip = ?, device_port = ? WHERE device_uuid = ?",
		device.DeviceIP, device.DeviceIPv6, device.DevicePreferredIP, device.DevicePort, device.DeviceUUID)
	return err
}

func UpdateDeviceDisplayNameByUUID(db *sql.DB, deviceUUID string, displayName string) error {
	_, err := db.Exec("UPDATE devices SET device_display_name = ? WHERE device_uuid = ?", displayName, deviceUUID)
	return err
}

func InsertVncDevice(db *sql.DB, device DeviceInfo) error {
	_, err := db.Exec("INSERT INTO devices (device_uuid, device_type, device_id, device_display_name, device_ip, device_port, device_password) VALUES (?, ?, ?, ?, ?, ?, ?)",
		device.DeviceUUID, device.DeviceType, device.DeviceID, device.DeviceDisplayName, device.DeviceIP, device.DevicePort, device.DevicePassword)
	return err
}

const (
	serviceName = "scrmux" // 在 Windows 凭据管理器中显示的应用名
	accountName = "sqlite-vnc-master-key"
)

func GetOrCreateMasterKey() ([]byte, error) {
	// 1. 优先从环境变量读取（适合 Docker / 服务器部署）
	if envHex := strings.TrimSpace(os.Getenv("VNC_MASTER_KEY")); envHex != "" {
		key, err := hex.DecodeString(envHex)
		if err != nil || len(key) != 32 {
			return nil, errors.New("ENV VNC_MASTER_KEY must be a 64-character hex string (32 bytes)")
		}
		return key, nil
	}

	// 2. 尝试系统密钥环
	secretHex, err := keyring.Get(serviceName, accountName)
	if err == nil {
		return hex.DecodeString(secretHex)
	}

	// 如果是未找到记录（首次运行），尝试生成并写入系统密钥环
	if errors.Is(err, keyring.ErrNotFound) {
		key := make([]byte, 32)
		if _, err := io.ReadFull(rand.Reader, key); err != nil {
			return nil, err
		}
		if setErr := keyring.Set(serviceName, accountName, hex.EncodeToString(key)); setErr == nil {
			return key, nil
		}
		// 如果写入也失败（说明无密钥环服务），继续往下走文件兜底逻辑
	}

	// 3. 降级兜底：使用本地 master.key 文件（权限 0600）
	log.Printf("ATTENTION: System keyring unavailable (%v), falling back to local master.key file", err)
	dataDir := consts.DATA_DIR
	keyPath := filepath.Join(dataDir, "master.key")

	if fileBytes, readErr := os.ReadFile(keyPath); readErr == nil {
		return hex.DecodeString(strings.TrimSpace(string(fileBytes)))
	}

	// 本地文件也不存在，生成新密钥并写入 0600 文件
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, fmt.Errorf("Failed to create data directory: %w", err)
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := os.WriteFile(keyPath, []byte(hex.EncodeToString(key)), 0600); err != nil {
		return nil, fmt.Errorf("Failed to write local fallback key file: %w", err)
	}

	return key, nil
}

// Encrypt 使用 AES-GCM 加密明文，返回 Base64 编码的字符串（可直接存入 SQLite）
func Encrypt(plaintext string) (string, error) {
	masterKey, err := GetOrCreateMasterKey()
	if err != nil {
		return "", err
	}

	block, err := aes.NewCipher(masterKey) // key 长度必须为 32 字节 (AES-256)
	if err != nil {
		return "", err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	// 每次加密必须生成全新的随机 Nonce
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}

	// 将 nonce 拼接在密文前面一起保存，解密时需要用到
	ciphertext := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

// Decrypt 解密 Base64 编码的密文
func Decrypt(encodedCiphertext string) (string, error) {
	data, err := base64.StdEncoding.DecodeString(encodedCiphertext)
	if err != nil {
		return "", err
	}

	masterKey, err := GetOrCreateMasterKey()
	if err != nil {
		return "", err
	}

	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return "", err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	nonceSize := gcm.NonceSize()
	if len(data) < nonceSize {
		return "", errors.New("ciphertext length is insufficient")
	}

	nonce, ciphertext := data[:nonceSize], data[nonceSize:]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}

	return string(plaintext), nil
}
