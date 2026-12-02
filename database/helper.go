package db

import (
	"database/sql"

	"scrmux/consts"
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
}

func QueryDeviceTypeByUUID(db *sql.DB, deviceUUID string) (DeviceInfo, error) {
	var device DeviceInfo
	err := db.QueryRow("SELECT device_uuid, device_type, device_id, device_display_name, COALESCE(device_ip, ''), COALESCE(device_ipv6, ''), COALESCE(device_preferred_ip, ''), COALESCE(device_port, 0) FROM devices WHERE device_uuid = ?", deviceUUID).
		Scan(&device.DeviceUUID, &device.DeviceType, &device.DeviceID, &device.DeviceDisplayName, &device.DeviceIP, &device.DeviceIPv6, &device.DevicePreferredIP, &device.DevicePort)
	return device, err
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
	err := db.QueryRow("SELECT device_uuid, device_type, device_id, device_display_name, COALESCE(device_ip, ''), COALESCE(device_ipv6, ''), COALESCE(device_preferred_ip, ''), COALESCE(device_port, 0) FROM devices WHERE device_uuid = ?", deviceUUID).
		Scan(&device.DeviceUUID, &device.DeviceType, &device.DeviceID, &device.DeviceDisplayName, &device.DeviceIP, &device.DeviceIPv6, &device.DevicePreferredIP, &device.DevicePort)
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
