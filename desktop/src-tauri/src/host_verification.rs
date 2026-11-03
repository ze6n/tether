use rusqlite::params;
use russh::keys::{HashAlg, PublicKeyOrCertificate};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use crate::db::DbState;
use crate::vault::VaultState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostVerifyPayload {
    #[serde(rename = "verificationId")]
    pub verification_id: String,
    #[serde(rename = "tabId")]
    pub tab_id: String,
    pub hostname: String,
    pub port: u16,
    #[serde(rename = "keyType")]
    pub key_type: String,
    pub fingerprint: String,
    pub status: String, // "not_found" | "mismatch"
    #[serde(rename = "previousFingerprint")]
    pub previous_fingerprint: Option<String>,
}

#[derive(Clone, Default)]
pub struct HostVerificationManager {
    channels: Arc<Mutex<HashMap<String, oneshot::Sender<String>>>>,
}

impl HostVerificationManager {
    pub fn new() -> Self {
        Self {
            channels: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn register(&self, verification_id: String, tx: oneshot::Sender<String>) {
        if let Ok(mut lock) = self.channels.lock() {
            lock.insert(verification_id, tx);
        }
    }

    pub fn respond(&self, verification_id: &str, action: String) -> bool {
        if let Ok(mut lock) = self.channels.lock() {
            if let Some(tx) = lock.remove(verification_id) {
                let _ = tx.send(action);
                return true;
            }
        }
        false
    }
}

pub fn extract_key_details(key: &PublicKeyOrCertificate) -> (String, String, String) {
    match key {
        PublicKeyOrCertificate::PublicKey { key, .. } => {
            let alg = key.algorithm().to_string();
            let fp = key.fingerprint(HashAlg::Sha256).to_string();
            let openssh = key.to_openssh().unwrap_or_default();
            (alg, fp, openssh)
        }
        PublicKeyOrCertificate::Certificate(cert) => {
            let alg = cert.algorithm().to_string();
            let fp = cert.public_key().fingerprint(HashAlg::Sha256).to_string();
            let openssh = cert.to_openssh().unwrap_or_default();
            (alg, fp, openssh)
        }
    }
}

pub async fn verify_server_key(
    app: &AppHandle,
    tab_id: &str,
    hostname: &str,
    port: u16,
    server_public_key: &PublicKeyOrCertificate,
) -> Result<bool, russh::Error> {
    let (key_type, fingerprint, openssh_pub) = extract_key_details(server_public_key);

    let db = match app.try_state::<DbState>() {
        Some(d) => d,
        None => return Ok(false),
    };
    let vault = match app.try_state::<VaultState>() {
        Some(v) => v,
        None => return Ok(false),
    };

    // 1. Check known_hosts table in SQLite
    let existing_match = {
        let conn = match db.0.lock() {
            Ok(c) => c,
            Err(_) => return Ok(false),
        };

        let mut stmt = match conn.prepare(
            "SELECT id, hostname_encrypted, port, public_key, fingerprint FROM known_hosts WHERE port = ?1"
        ) {
            Ok(s) => s,
            Err(_) => return Ok(false),
        };

        let rows = stmt.query_map(params![port], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, u16>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        });

        let mut matched: Option<(String, String, String)> = None; // (id, stored_pubkey, stored_fp)
        if let Ok(mapped) = rows {
            for item in mapped.flatten() {
                if let Ok(dec_host) = vault.0.decrypt(&item.1) {
                    if let Ok(dec_host_str) = std::str::from_utf8(&dec_host) {
                        if dec_host_str.eq_ignore_ascii_case(hostname) {
                            matched = Some((item.0, item.3, item.4));
                            break;
                        }
                    }
                }
            }
        }
        matched
    };

    // 2. Evaluate check result
    let (status, prev_fp, existing_id) = match existing_match {
        Some((id, ref stored_pub, ref stored_fp)) => {
            // Compare public keys: normalized by whitespace
            let stored_norm = stored_pub.split_whitespace().collect::<Vec<_>>().join(" ");
            let presented_norm = openssh_pub.split_whitespace().collect::<Vec<_>>().join(" ");

            if !stored_norm.is_empty() && stored_norm == presented_norm {
                // Perfect match! Proceed silently.
                return Ok(true);
            }
            ("mismatch", Some(stored_fp.clone()), Some(id))
        }
        None => ("not_found", None, None),
    };

    // 3. Prompt user via Frontend Modal
    let verify_mgr = match app.try_state::<HostVerificationManager>() {
        Some(m) => m,
        None => return Ok(false),
    };

    let rand_num: u32 = rand::random();
    let verification_id = format!(
        "verify_{}_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
        rand_num
    );

    let (tx, rx) = oneshot::channel::<String>();
    verify_mgr.register(verification_id.clone(), tx);

    let payload = HostVerifyPayload {
        verification_id: verification_id.clone(),
        tab_id: tab_id.to_string(),
        hostname: hostname.to_string(),
        port,
        key_type: key_type.clone(),
        fingerprint: fingerprint.clone(),
        status: status.to_string(),
        previous_fingerprint: prev_fp,
    };

    if let Err(e) = app.emit("ssh-host-verify-request", &payload) {
        eprintln!("[known_hosts] Failed to emit ssh-host-verify-request: {}", e);
        return Ok(false);
    }

    // 4. Wait for user response with 35-second timeout
    let action = match tokio::time::timeout(Duration::from_secs(35), rx).await {
        Ok(Ok(act)) => act,
        _ => "reject".to_string(),
    };

    match action.as_str() {
        "accept_save" => {
            // Save or overwrite in SQLite
            if let Ok(conn) = db.0.lock() {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let record_id = existing_id.unwrap_or_else(|| format!("kh_{}", now));

                if let Ok(hostname_encrypted) = vault.0.encrypt(hostname.as_bytes()) {
                    let _ = conn.execute(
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
                            record_id,
                            hostname_encrypted,
                            port,
                            key_type,
                            openssh_pub,
                            fingerprint,
                            now
                        ],
                    );
                }
            }
            Ok(true)
        }
        _ => {
            // "reject" or timeout
            Ok(false)
        }
    }
}

#[tauri::command]
pub fn respond_host_verification(
    verify_mgr: tauri::State<'_, HostVerificationManager>,
    verification_id: String,
    action: String,
) -> Result<bool, String> {
    Ok(verify_mgr.respond(&verification_id, action))
}
