package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestExistingUsersReceiveStableSecuritySettings(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	legacy, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.Exec(`CREATE TABLE users (
		id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
		password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'viewer',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	); INSERT INTO users (username, password_hash, role) VALUES ('admin', 'existing-hash', 'admin')`); err != nil {
		t.Fatal(err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}
	var original []byte
	for range 2 {
		database, err := InitDB(path)
		if err != nil {
			t.Fatal(err)
		}
		var handle []byte
		var enabled bool
		var hash string
		if err := database.QueryRow(`SELECT s.user_handle, s.password_enabled, u.password_hash
			FROM user_security s JOIN users u ON u.id = s.user_id WHERE u.username = 'admin'`).Scan(&handle, &enabled, &hash); err != nil {
			t.Fatal(err)
		}
		if !enabled || hash != "existing-hash" || len(handle) != 32 {
			t.Fatalf("unexpected migrated settings: enabled=%v hash=%q handle length=%d", enabled, hash, len(handle))
		}
		if original != nil && string(handle) != string(original) {
			t.Fatal("user handle changed on reinitialization")
		}
		original = handle
		if err := database.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestMigrateDevicesPreservesIdentity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	legacy, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = legacy.Exec(`CREATE TABLE devices (
		id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
		id_adb TEXT NOT NULL, display_name TEXT UNIQUE NOT NULL, ip TEXT, port INTEGER,
		status_adb TEXT NOT NULL, status_ui TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	INSERT INTO devices (id, uuid, type, id_adb, display_name, ip, port, status_adb, status_ui, created_at)
	VALUES (7, 'stable-uuid', 'gamestream', 'host', 'My host', '192.0.2.1', 47989, 'active', '', '2020-01-02 03:04:05')`)
	if err != nil {
		t.Fatal(err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		database, err := InitDB(path)
		if err != nil {
			t.Fatal(err)
		}
		device, err := QueryDeviceTypeByUUID(database, "stable-uuid")
		if err != nil {
			t.Fatal(err)
		}
		if device.DeviceType != "gamestream" || device.DeviceID != "host" || device.DeviceDisplayName != "My host" || device.DeviceIP != "192.0.2.1" || device.DevicePort != 47989 {
			t.Fatalf("migrated device = %+v", device)
		}
		var id int
		var created string
		if err := database.QueryRow("SELECT device_row_id, device_created_at FROM devices WHERE device_uuid = ?", device.DeviceUUID).Scan(&id, &created); err != nil {
			t.Fatal(err)
		}
		if id != 7 || created != "2020-01-02T03:04:05Z" && created != "2020-01-02 03:04:05" {
			t.Fatalf("migrated row id/time = %d, %q", id, created)
		}
		var count int
		if err := database.QueryRow("SELECT count(*) FROM pragma_table_info('devices') WHERE name IN ('status_adb', 'status_ui')").Scan(&count); err != nil || count != 0 {
			t.Fatalf("legacy status columns: %d, error %v", count, err)
		}
		if err := database.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestIPv6MigrationAndNewDatabase(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		t.Run(map[bool]string{false: "new", true: "existing"}[legacy], func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "devices.db")
			if legacy {
				old, err := sql.Open("sqlite", path)
				if err != nil {
					t.Fatal(err)
				}
				_, err = old.Exec(`CREATE TABLE devices (
						device_row_id INTEGER PRIMARY KEY, device_uuid TEXT UNIQUE NOT NULL, device_type TEXT NOT NULL,
						device_id TEXT NOT NULL, device_display_name TEXT NOT NULL, device_ip TEXT, device_port INTEGER,
						device_created_at DATETIME DEFAULT CURRENT_TIMESTAMP
					);
					INSERT INTO devices VALUES (1, 'v6', 'gamestream', 'host', 'Host', 'fe80::1%4', 47989, '2020-01-02')`)
				if err != nil {
					t.Fatal(err)
				}
				old.Close()
			}
			for range 2 {
				database, err := InitDB(path)
				if err != nil {
					t.Fatal(err)
				}
				if legacy {
					device, err := QueryDeviceTypeByUUID(database, "v6")
					if err != nil || device.DeviceIP != "" || device.DeviceIPv6 != "fe80::1%4" || device.DevicePreferredIP != "fe80::1%4" {
						t.Fatalf("migrated device = %+v, error %v", device, err)
					}
				} else {
					device := DeviceInfo{DeviceUUID: "new", DeviceType: "gamestream", DeviceID: "host", DeviceDisplayName: "Host", DeviceIP: "192.0.2.1", DeviceIPv6: "2001:db8::1"}
					exists, err := DeviceExists(database, device)
					if err != nil {
						t.Fatal(err)
					}
					if !exists {
						if err := InsertDevice(database, device); err != nil {
							t.Fatal(err)
						}
					}
					got, err := QueryDeviceTypeByUUID(database, "new")
					if err != nil || got.DeviceIP != device.DeviceIP || got.DeviceIPv6 != device.DeviceIPv6 {
						t.Fatalf("new device = %+v, error %v", got, err)
					}
				}
				database.Close()
			}
		})
	}
}
func TestDeviceMigrationFailureRollsBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	database, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`CREATE TABLE devices (uuid TEXT, id_adb TEXT); INSERT INTO devices VALUES ('keep', 'serial')`); err != nil {
		t.Fatal(err)
	}
	if err := database.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := InitDB(path); err == nil {
		t.Fatal("expected incomplete legacy schema to fail migration")
	}
	database, err = sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	var uuid string
	if err := database.QueryRow("SELECT uuid FROM devices").Scan(&uuid); err != nil || uuid != "keep" {
		t.Fatalf("legacy record after failed migration: %q, %v", uuid, err)
	}
}
