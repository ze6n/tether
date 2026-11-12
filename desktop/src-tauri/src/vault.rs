use crate::crypto::VaultKeyManager;
use crate::db::DbState;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct VaultState(pub VaultKeyManager);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredKeySummary {
    pub id: String,
    pub label: String,
    #[serde(rename = "keyType")]
    pub key_type: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveKeyPayload {
    pub id: Option<String>,
    pub label: String,
    #[serde(rename = "keyType")]
    pub key_type: Option<String>,
    #[serde(rename = "privateKey")]
    pub private_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredHostDto {
    pub id: String,
    pub ip: String,
    pub label: Option<String>,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    #[serde(rename = "keyId")]
    pub key_id: Option<String>,
    #[serde(rename = "osName")]
    pub os_name: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveHostPayload {
    pub id: Option<String>,
    pub ip: String,
    pub label: Option<String>,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    #[serde(rename = "keyId")]
    pub key_id: Option<String>,
    #[serde(rename = "osName")]
    pub os_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSftpConnectionDto {
    pub id: String,
    pub address: String,
    pub label: Option<String>,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    #[serde(rename = "osName")]
    pub os_name: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveSftpPayload {
    pub id: Option<String>,
    pub address: String,
    pub label: Option<String>,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn get_keys(db: State<'_, DbState>) -> Result<Vec<StoredKeySummary>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT id, label, key_type, created_at FROM keys ORDER BY created_at DESC")
        .map_err(|e| format!("Failed to prepare query: {}", e))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(StoredKeySummary {
                id: row.get(0)?,
                label: row.get(1)?,
                key_type: row.get(2)?,
                created_at: row.get(3)?,
            })
        })
        .map_err(|e| format!("Query failed: {}", e))?;

    let mut list = Vec::new();
    for row in rows {
        if let Ok(key) = row {
            list.push(key);
        }
    }
    Ok(list)
}

#[tauri::command]
pub fn get_key_private(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: String,
) -> Result<String, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let blob: Vec<u8> = conn
        .query_row(
            "SELECT private_key_encrypted FROM keys WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Key not found or query failed: {}", e))?;

    let decrypted = vault.0.decrypt(&blob)?;
    String::from_utf8(decrypted.to_vec())
        .map_err(|e| format!("Decrypted key is not valid UTF-8: {}", e))
}

#[tauri::command]
pub fn save_key(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: SaveKeyPayload,
) -> Result<StoredKeySummary, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let now = now_millis();
    let key_id = payload
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("key_{}", now));

    let key_type = payload
        .key_type
        .unwrap_or_else(|| "ED25519".to_string());

    let existing: Option<(Vec<u8>, i64)> = conn
        .query_row(
            "SELECT private_key_encrypted, created_at FROM keys WHERE id = ?1",
            params![key_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok();

    let (encrypted_blob, created_at) = match existing {
        Some((old_blob, old_created_at)) => {
            let blob = if let Some(new_priv) = payload.private_key {
                if !new_priv.trim().is_empty() {
                    vault.0.encrypt(new_priv.as_bytes())?
                } else {
                    old_blob
                }
            } else {
                old_blob
            };
            (blob, old_created_at)
        }
        None => {
            let priv_str = payload.private_key.unwrap_or_default();
            let blob = vault.0.encrypt(priv_str.as_bytes())?;
            (blob, now)
        }
    };

    conn.execute(
        r#"
        INSERT INTO keys (id, label, key_type, private_key_encrypted, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(id) DO UPDATE SET
            label = excluded.label,
            key_type = excluded.key_type,
            private_key_encrypted = excluded.private_key_encrypted,
            updated_at = excluded.updated_at
        "#,
        params![
            key_id,
            payload.label,
            key_type,
            encrypted_blob,
            created_at,
            now
        ],
    )
    .map_err(|e| format!("Failed to save key: {}", e))?;

    Ok(StoredKeySummary {
        id: key_id,
        label: payload.label,
        key_type,
        created_at,
    })
}

#[tauri::command]
pub fn delete_key(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute("DELETE FROM keys WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete key: {}", e))?;

    Ok(())
}

#[tauri::command]
pub fn get_hosts(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
) -> Result<Vec<StoredHostDto>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, label, port, hostname_encrypted, username_encrypted, password_encrypted, key_id, os_name, created_at
            FROM hosts
            ORDER BY created_at DESC
            "#,
        )
        .map_err(|e| format!("Failed to prepare query: {}", e))?;

    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, u16>(2)?,
                row.get::<_, Vec<u8>>(3)?,
                row.get::<_, Option<Vec<u8>>>(4)?,
                row.get::<_, Option<Vec<u8>>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, i64>(8)?,
            ))
        })
        .map_err(|e| format!("Query failed: {}", e))?;

    let mut list = Vec::new();
    for row in rows {
        if let Ok((id, label, port, host_blob, user_blob, pass_blob, key_id, os_name, created_at)) = row {
            let ip = vault
                .0
                .decrypt(&host_blob)
                .map(|dec| String::from_utf8_lossy(&dec).to_string())
                .unwrap_or_else(|_| "decryption_error".to_string());

            let username = match user_blob {
                Some(blob) if !blob.is_empty() => vault
                    .0
                    .decrypt(&blob)
                    .map(|dec| String::from_utf8_lossy(&dec).to_string())
                    .ok(),
                _ => None,
            };

            let password = match pass_blob {
                Some(blob) if !blob.is_empty() => vault
                    .0
                    .decrypt(&blob)
                    .map(|dec| String::from_utf8_lossy(&dec).to_string())
                    .ok(),
                _ => None,
            };

            list.push(StoredHostDto {
                id,
                ip,
                label,
                port,
                username,
                password,
                key_id,
                os_name,
                created_at,
            });
        }
    }

    Ok(list)
}

#[tauri::command]
pub fn save_host(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: SaveHostPayload,
) -> Result<StoredHostDto, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let now = now_millis();
    let host_id = payload
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("host_{}", now));

    let created_at: i64 = conn
        .query_row(
            "SELECT created_at FROM hosts WHERE id = ?1",
            params![host_id],
            |row| row.get(0),
        )
        .unwrap_or(now);

    let hostname_encrypted = vault.0.encrypt(payload.ip.as_bytes())?;

    let username_encrypted = match payload.username.as_deref() {
        Some(u) if !u.trim().is_empty() => Some(vault.0.encrypt(u.as_bytes())?),
        _ => None,
    };

    let password_encrypted = match payload.password.as_deref() {
        Some(p) if !p.trim().is_empty() => Some(vault.0.encrypt(p.as_bytes())?),
        _ => None,
    };

    conn.execute(
        r#"
        INSERT INTO hosts (id, label, port, hostname_encrypted, username_encrypted, password_encrypted, key_id, os_name, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        ON CONFLICT(id) DO UPDATE SET
            label = excluded.label,
            port = excluded.port,
            hostname_encrypted = excluded.hostname_encrypted,
            username_encrypted = excluded.username_encrypted,
            password_encrypted = excluded.password_encrypted,
            key_id = excluded.key_id,
            os_name = COALESCE(excluded.os_name, hosts.os_name),
            updated_at = excluded.updated_at
        "#,
        params![
            host_id,
            payload.label,
            payload.port,
            hostname_encrypted,
            username_encrypted,
            password_encrypted,
            payload.key_id,
            payload.os_name,
            created_at,
            now
        ],
    )
    .map_err(|e| format!("Failed to save host: {}", e))?;

    // Fetch existing or newly assigned os_name
    let resolved_os: Option<String> = conn
        .query_row(
            "SELECT os_name FROM hosts WHERE id = ?1",
            params![host_id],
            |row| row.get(0),
        )
        .ok()
        .flatten();

    Ok(StoredHostDto {
        id: host_id,
        ip: payload.ip,
        label: payload.label,
        port: payload.port,
        username: payload.username,
        password: payload.password,
        key_id: payload.key_id,
        os_name: resolved_os,
        created_at,
    })
}

#[tauri::command]
pub fn get_sftp_connections(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
) -> Result<Vec<StoredSftpConnectionDto>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, label, port, hostname_encrypted, username_encrypted, password_encrypted, os_name, created_at
            FROM sftp_connections
            ORDER BY created_at DESC
            "#,
        )
        .map_err(|e| format!("Failed to prepare query: {}", e))?;

    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, u16>(2)?,
                row.get::<_, Vec<u8>>(3)?,
                row.get::<_, Option<Vec<u8>>>(4)?,
                row.get::<_, Option<Vec<u8>>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })
        .map_err(|e| format!("Query failed: {}", e))?;

    let mut list = Vec::new();
    for row in rows {
        if let Ok((id, label, port, host_blob, user_blob, pass_blob, os_name, created_at)) = row {
            let address = vault
                .0
                .decrypt(&host_blob)
                .map(|dec| String::from_utf8_lossy(&dec).to_string())
                .unwrap_or_else(|_| "decryption_error".to_string());

            let username = match user_blob {
                Some(blob) if !blob.is_empty() => vault
                    .0
                    .decrypt(&blob)
                    .map(|dec| String::from_utf8_lossy(&dec).to_string())
                    .ok(),
                _ => None,
            };

            let password = match pass_blob {
                Some(blob) if !blob.is_empty() => vault
                    .0
                    .decrypt(&blob)
                    .map(|dec| String::from_utf8_lossy(&dec).to_string())
                    .ok(),
                _ => None,
            };

            list.push(StoredSftpConnectionDto {
                id,
                address,
                label,
                port,
                username,
                password,
                os_name,
                created_at,
            });
        }
    }

    Ok(list)
}

#[tauri::command]
pub fn save_sftp_connection(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: SaveSftpPayload,
) -> Result<StoredSftpConnectionDto, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let now = now_millis();
    let conn_id = payload
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("sftp_{}", now));

    let created_at: i64 = conn
        .query_row(
            "SELECT created_at FROM sftp_connections WHERE id = ?1",
            params![conn_id],
            |row| row.get(0),
        )
        .unwrap_or(now);

    let hostname_encrypted = vault.0.encrypt(payload.address.as_bytes())?;

    let username_encrypted = match payload.username.as_deref() {
        Some(u) if !u.trim().is_empty() => Some(vault.0.encrypt(u.as_bytes())?),
        _ => None,
    };

    let password_encrypted = match payload.password.as_deref() {
        Some(p) if !p.trim().is_empty() => Some(vault.0.encrypt(p.as_bytes())?),
        _ => None,
    };

    conn.execute(
        r#"
        INSERT INTO sftp_connections (id, label, port, hostname_encrypted, username_encrypted, password_encrypted, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        ON CONFLICT(id) DO UPDATE SET
            label = excluded.label,
            port = excluded.port,
            hostname_encrypted = excluded.hostname_encrypted,
            username_encrypted = excluded.username_encrypted,
            password_encrypted = excluded.password_encrypted,
            updated_at = excluded.updated_at
        "#,
        params![
            conn_id,
            payload.label,
            payload.port,
            hostname_encrypted,
            username_encrypted,
            password_encrypted,
            created_at,
            now
        ],
    )
    .map_err(|e| format!("Failed to save SFTP connection: {}", e))?;

    let resolved_os: Option<String> = conn
        .query_row(
            "SELECT os_name FROM sftp_connections WHERE id = ?1",
            params![conn_id],
            |row| row.get(0),
        )
        .ok()
        .flatten();

    Ok(StoredSftpConnectionDto {
        id: conn_id,
        address: payload.address,
        label: payload.label,
        port: payload.port,
        username: payload.username,
        password: payload.password,
        os_name: resolved_os,
        created_at,
    })
}

#[tauri::command]
pub fn delete_sftp_connection(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute("DELETE FROM sftp_connections WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete SFTP connection: {}", e))?;

    Ok(())
}

#[tauri::command]
pub fn update_host_os(
    db: State<'_, DbState>,
    host_id: String,
    os_name: String,
) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute(
        "UPDATE hosts SET os_name = ?1, updated_at = ?2 WHERE id = ?3",
        params![os_name, now_millis(), host_id],
    )
    .map_err(|e| format!("Failed to update host OS: {}", e))?;

    Ok(())
}

#[tauri::command]
pub fn delete_host(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute("DELETE FROM hosts WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete host: {}", e))?;

    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredKnownHost {
    pub id: String,
    pub hostname: String,
    pub port: u16,
    #[serde(rename = "keyType")]
    pub key_type: String,
    #[serde(rename = "publicKey")]
    pub public_key: String,
    pub fingerprint: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct SaveKnownHostPayload {
    pub id: Option<String>,
    pub hostname: String,
    pub port: u16,
    #[serde(rename = "keyType")]
    pub key_type: String,
    #[serde(rename = "publicKey")]
    pub public_key: String,
    pub fingerprint: String,
}

#[tauri::command]
pub fn get_known_hosts(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
) -> Result<Vec<StoredKnownHost>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let mut stmt = conn
        .prepare(
            r#"
            SELECT id, hostname_encrypted, port, key_type, public_key, fingerprint, created_at
            FROM known_hosts
            ORDER BY created_at DESC
            "#,
        )
        .map_err(|e| format!("Failed to prepare query: {}", e))?;

    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, u16>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)?,
            ))
        })
        .map_err(|e| format!("Query failed: {}", e))?;

    let mut list = Vec::new();
    for row in rows {
        if let Ok((id, host_blob, port, key_type, public_key, fingerprint, created_at)) = row {
            let hostname = vault
                .0
                .decrypt(&host_blob)
                .map(|dec| String::from_utf8_lossy(&dec).to_string())
                .unwrap_or_else(|_| "decryption_error".to_string());

            list.push(StoredKnownHost {
                id,
                hostname,
                port,
                key_type,
                public_key,
                fingerprint,
                created_at,
            });
        }
    }

    Ok(list)
}

#[tauri::command]
pub fn save_known_host(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    payload: SaveKnownHostPayload,
) -> Result<StoredKnownHost, String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    let now = now_millis();
    let host_id = payload
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("kh_{}", now));

    let hostname_encrypted = vault.0.encrypt(payload.hostname.as_bytes())?;

    conn.execute(
        r#"
        INSERT INTO known_hosts (id, hostname_encrypted, port, key_type, public_key, fingerprint, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(id) DO UPDATE SET
            hostname_encrypted = excluded.hostname_encrypted,
            port = excluded.port,
            key_type = excluded.key_type,
            public_key = excluded.public_key,
            fingerprint = excluded.fingerprint
        "#,
        params![
            host_id,
            hostname_encrypted,
            payload.port,
            payload.key_type,
            payload.public_key,
            payload.fingerprint,
            now
        ],
    )
    .map_err(|e| format!("Failed to save known host: {}", e))?;

    Ok(StoredKnownHost {
        id: host_id,
        hostname: payload.hostname,
        port: payload.port,
        key_type: payload.key_type,
        public_key: payload.public_key,
        fingerprint: payload.fingerprint,
        created_at: now,
    })
}

#[tauri::command]
pub fn delete_known_host(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute("DELETE FROM known_hosts WHERE id = ?1", params![id])
        .map_err(|e| format!("Failed to delete known host: {}", e))?;

    Ok(())
}

#[tauri::command]
pub fn clear_known_hosts(db: State<'_, DbState>) -> Result<(), String> {
    let conn = db
        .0
        .lock()
        .map_err(|e| format!("Failed to lock DB: {}", e))?;

    conn.execute("DELETE FROM known_hosts", [])
        .map_err(|e| format!("Failed to clear known hosts: {}", e))?;

    Ok(())
}

