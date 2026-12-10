package db

import (
	"database/sql"
	"fmt"
	"net/netip"

	_ "modernc.org/sqlite"
)

func InitDB(dbPath string) (*sql.DB, error) {
	// _pragma=journal_mode(WAL) 提升并发性能；_pragma=busy_timeout(5000) 避免锁冲突
	dsn := dbPath + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite 写操作单连接最稳妥

	schema := `
	CREATE TABLE IF NOT EXISTS users (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		username TEXT UNIQUE NOT NULL,
		password_hash TEXT NOT NULL,
		role TEXT NOT NULL DEFAULT 'viewer',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE IF NOT EXISTS share_links (
		token TEXT PRIMARY KEY,
		screen_id INTEGER NOT NULL,
		expires_at DATETIME NOT NULL,
		is_revoked BOOLEAN DEFAULT 0,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE IF NOT EXISTS user_security (
		user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
		user_handle BLOB NOT NULL UNIQUE,
		password_enabled BOOLEAN NOT NULL DEFAULT 1
	);
	INSERT OR IGNORE INTO user_security (user_id, user_handle)
		SELECT id, randomblob(32) FROM users;
	CREATE TABLE IF NOT EXISTS auth_token_versions (
		user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
		version INTEGER NOT NULL DEFAULT 0
	);
	CREATE TABLE IF NOT EXISTS passkeys (
		id BLOB PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		rp_id TEXT NOT NULL,
		name TEXT NOT NULL,
		credential BLOB NOT NULL,
		created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
	);
	CREATE TABLE IF NOT EXISTS webauthn_sessions (
		id TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		kind TEXT NOT NULL,
		origin TEXT NOT NULL,
		data BLOB NOT NULL,
		expires_at INTEGER NOT NULL
	);`
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	if err := migrateDevices(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate devices: %w", err)
	}

	return db, nil
}

const deviceSchema = `CREATE TABLE devices (
	device_row_id INTEGER PRIMARY KEY AUTOINCREMENT,
	device_uuid TEXT UNIQUE NOT NULL,
	device_type TEXT NOT NULL,
	device_id TEXT NOT NULL,
	device_display_name TEXT NOT NULL,
	device_ip TEXT,
	device_ipv6 TEXT,
	device_preferred_ip TEXT,
	device_port INTEGER,
	device_password TEXT,
	device_created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`

func migrateDevices(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	rows, err := tx.Query("PRAGMA table_info(devices)")
	if err != nil {
		return err
	}
	columns := make(map[string]bool)
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, columnType string
		var defaultValue sql.NullString
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			rows.Close()
			return err
		}
		columns[name] = true
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	switch {
	case len(columns) == 0:
		if _, err := tx.Exec(deviceSchema); err != nil {
			return err
		}
	case columns["device_uuid"]:
		if !columns["device_ipv6"] {
			if _, err := tx.Exec("ALTER TABLE devices ADD COLUMN device_ipv6 TEXT"); err != nil {
				return err
			}
		}
		if !columns["device_preferred_ip"] {
			if _, err := tx.Exec("ALTER TABLE devices ADD COLUMN device_preferred_ip TEXT"); err != nil {
				return err
			}
		}
		if !columns["device_password"] {
			if _, err := tx.Exec("ALTER TABLE devices ADD COLUMN device_password TEXT"); err != nil {
				return err
			}
		}
	case columns["uuid"] && columns["id_adb"]:
		if _, err := tx.Exec("ALTER TABLE devices RENAME TO devices_legacy"); err != nil {
			return err
		}
		if _, err := tx.Exec(deviceSchema); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO devices
			(device_row_id, device_uuid, device_type, device_id, device_display_name, device_ip, device_port, device_created_at)
			SELECT id, uuid, type, id_adb, display_name, ip, port, created_at FROM devices_legacy`); err != nil {
			return err
		}
		if _, err := tx.Exec("DROP TABLE devices_legacy"); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unrecognized devices schema")
	}
	if _, err := tx.Exec(`UPDATE devices SET device_preferred_ip = device_ip
		WHERE device_type = 'gamestream' AND (device_preferred_ip IS NULL OR device_preferred_ip = '')
		AND device_ip IS NOT NULL AND device_ip != ''`); err != nil {
		return err
	}
	rows, err = tx.Query("SELECT device_uuid, device_ip FROM devices WHERE device_ip IS NOT NULL AND device_ip != '' AND (device_ipv6 IS NULL OR device_ipv6 = '')")
	if err != nil {
		return err
	}
	type ipv6Record struct{ uuid, ip string }
	var ipv6Records []ipv6Record
	for rows.Next() {
		var record ipv6Record
		if err := rows.Scan(&record.uuid, &record.ip); err != nil {
			rows.Close()
			return err
		}
		if addr, err := netip.ParseAddr(record.ip); err == nil && addr.Is6() && !addr.Is4In6() {
			ipv6Records = append(ipv6Records, record)
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, record := range ipv6Records {
		if _, err := tx.Exec("UPDATE devices SET device_ip = '', device_ipv6 = ? WHERE device_uuid = ?", record.ip, record.uuid); err != nil {
			return err
		}
	}
	return tx.Commit()
}
