package db

import (
	"database/sql"
	"fmt"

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

	// 自动建表（以后要加 WebAuthn，直接在这里追加一张表即可）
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
	device_port INTEGER,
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
		// Already migrated.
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
	return tx.Commit()
}
