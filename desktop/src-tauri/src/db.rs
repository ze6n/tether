use std::fs;
use std::sync::Mutex;
use rusqlite::Connection;
use tauri::Manager;

pub struct DbState(pub Mutex<Connection>);

pub fn init_db(app_handle: &tauri::AppHandle) -> Result<DbState, Box<dyn std::error::Error>> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    if !app_dir.exists() {
        fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Failed to create database directory {:?}: {}", app_dir, e))?;
    }

    let db_path = app_dir.join("app.db");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open database at {:?}: {}", db_path, e))?;

    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("Failed to set journal_mode=WAL: {}", e))?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|e| format!("Failed to set synchronous=NORMAL: {}", e))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("Failed to set foreign_keys=ON: {}", e))?;

    // Create tables for zero-knowledge vault (minimal schema without public_key or certificate)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS keys (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            key_type TEXT NOT NULL,
            private_key_encrypted BLOB NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ssh_discovery (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            snapshot_encrypted BLOB NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hosts (
            id TEXT PRIMARY KEY,
            label TEXT,
            port INTEGER NOT NULL DEFAULT 22,
            hostname_encrypted BLOB NOT NULL,
            username_encrypted BLOB,
            password_encrypted BLOB,
            key_id TEXT,
            os_name TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY(key_id) REFERENCES keys(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS sftp_connections (
            id TEXT PRIMARY KEY,
            label TEXT,
            port INTEGER NOT NULL DEFAULT 22,
            hostname_encrypted BLOB NOT NULL,
            username_encrypted BLOB,
            password_encrypted BLOB,
            os_name TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS known_hosts (
            id TEXT PRIMARY KEY,
            hostname_encrypted BLOB NOT NULL,
            port INTEGER NOT NULL DEFAULT 22,
            key_type TEXT NOT NULL,
            public_key TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_known_hosts_port ON known_hosts(port);
        "#,
    )
    .map_err(|e| format!("Failed to initialize database schema: {}", e))?;

    // Migration: ensure os_name column exists on hosts
    let _ = conn.execute("ALTER TABLE hosts ADD COLUMN os_name TEXT", []);

    // Migration: copy any previously created is_sftp hosts into sftp_connections and purge them from hosts
    let _ = conn.execute(
        r#"
        INSERT OR IGNORE INTO sftp_connections (id, label, port, hostname_encrypted, username_encrypted, password_encrypted, os_name, created_at, updated_at)
        SELECT id, label, port, hostname_encrypted, username_encrypted, password_encrypted, os_name, created_at, updated_at
        FROM hosts WHERE is_sftp = 1
        "#,
        [],
    );
    let _ = conn.execute("DELETE FROM hosts WHERE is_sftp = 1", []);

    println!("[db] Initialized SQLite tables at {:?}", db_path);

    Ok(DbState(Mutex::new(conn)))
}
