use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use russh::client::{self, Handler};
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::keys::{decode_secret_key, PublicKeyOrCertificate};
use russh::{ChannelMsg, Pty};
use rusqlite::params;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc;

use crate::db::DbState;
use crate::vault::VaultState;

pub enum SshCommand {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

pub struct SshSession {
    sender: mpsc::UnboundedSender<SshCommand>,
    closed_explicitly: Arc<AtomicBool>,
    pub handle: Arc<russh::client::Handle<ClientHandler>>,
}

#[derive(Clone, Default)]
pub struct SshSessionManager {
    sessions: Arc<Mutex<HashMap<String, SshSession>>>,
}

impl SshSessionManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn get_handle(&self, id: &str) -> Option<Arc<russh::client::Handle<ClientHandler>>> {
        let lock = self.sessions.lock().ok()?;
        lock.get(id).map(|s| s.handle.clone())
    }

    pub fn contains(&self, id: &str) -> bool {
        if let Ok(lock) = self.sessions.lock() {
            lock.contains_key(id)
        } else {
            false
        }
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.get(id) {
            session
                .sender
                .send(SshCommand::Data(data.to_vec()))
                .map_err(|e| format!("Failed to send data to SSH session: {}", e))?;
            Ok(())
        } else {
            Err(format!("SSH Session {} not found", id))
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.get(id) {
            session
                .sender
                .send(SshCommand::Resize { cols, rows })
                .map_err(|e| format!("Failed to send resize to SSH session: {}", e))?;
            Ok(())
        } else {
            Err(format!("SSH Session {} not found", id))
        }
    }

    pub fn close(&self, id: &str) -> Result<(), String> {
        let mut lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.remove(id) {
            session.closed_explicitly.store(true, Ordering::SeqCst);
            let _ = session.sender.send(SshCommand::Close);
        }
        Ok(())
    }
}

pub struct ClientHandler {
    pub app: AppHandle,
    pub tab_id: String,
    pub hostname: String,
    pub port: u16,
    pub remote_banner: Arc<Mutex<Option<String>>>,
}

impl Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        crate::host_verification::verify_server_key(
            &self.app,
            &self.tab_id,
            &self.hostname,
            self.port,
            server_public_key,
        )
        .await
    }

    async fn kex_done(
        &mut self,
        _shared_secret: Option<&[u8]>,
        _names: &russh::Names,
        session: &mut russh::client::Session,
    ) -> Result<(), Self::Error> {
        let banner = String::from_utf8_lossy(session.remote_sshid()).to_string();
        if let Ok(mut lock) = self.remote_banner.lock() {
            *lock = Some(banner);
        }
        Ok(())
    }

    async fn auth_banner(
        &mut self,
        banner: &str,
        _session: &mut russh::client::Session,
    ) -> Result<(), Self::Error> {
        if let Ok(mut lock) = self.remote_banner.lock() {
            if let Some(existing) = lock.as_mut() {
                existing.push(' ');
                existing.push_str(banner);
            } else {
                *lock = Some(banner.to_string());
            }
        }
        Ok(())
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn spawn_ssh_session(
    app: AppHandle,
    ssh_manager: State<'_, SshSessionManager>,
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    id: String,
    host_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let closed_explicitly = Arc::new(AtomicBool::new(false));

    let emit_err = |app: &AppHandle, id: &str, msg: &str| {
        let _ = app.emit(&format!("pty-output-{}", id), format!("\r\n{}\r\n", msg));
    };

    // Check if previous session exists with this id and close it
    if let Ok(mut lock) = ssh_manager.sessions.lock() {
        if let Some(prev) = lock.remove(&id) {
            prev.closed_explicitly.store(true, Ordering::SeqCst);
            let _ = prev.sender.send(SshCommand::Close);
        }
    }

    // 1. Fetch host details from SQLite
    let (hostname, port, username, password, key_id, mut existing_os) = {
        let conn = db
            .0
            .lock()
            .map_err(|e| format!("Database lock error: {}", e))?;

        let mut stmt = conn
            .prepare(
                "SELECT hostname_encrypted, port, username_encrypted, password_encrypted, key_id, os_name 
                 FROM hosts WHERE id = ?1",
            )
            .map_err(|e| format!("Failed to prepare host lookup query: {}", e))?;

        let row = stmt
            .query_row(params![host_id], |row| {
                let host_enc: Vec<u8> = row.get(0)?;
                let port: u16 = row.get(1)?;
                let user_enc: Option<Vec<u8>> = row.get(2)?;
                let pass_enc: Option<Vec<u8>> = row.get(3)?;
                let key_id: Option<String> = row.get(4)?;
                let os_name: Option<String> = row.get(5)?;
                Ok((host_enc, port, user_enc, pass_enc, key_id, os_name))
            })
            .map_err(|e| format!("Host '{}' not found in database: {}", host_id, e))?;

        let host_raw = vault.0.decrypt(&row.0)?;
        let host = String::from_utf8(host_raw.to_vec())
            .map_err(|e| format!("Corrupt hostname in vault: {}", e))?;

        let user = if let Some(u_enc) = row.2 {
            let u_raw = vault.0.decrypt(&u_enc)?;
            String::from_utf8(u_raw.to_vec()).unwrap_or_else(|_| "root".to_string())
        } else {
            "root".to_string()
        };

        let pass = if let Some(p_enc) = row.3 {
            let p_raw = vault.0.decrypt(&p_enc)?;
            Some(p_raw)
        } else {
            None
        };

        (host, row.1, user, pass, row.4, row.5)
    };

    // If host already has an OS detected, notify frontend right away
    if let Some(ref os) = existing_os {
        let _ = app.emit(
            "host-os-detected",
            serde_json::json!({
                "hostId": host_id,
                "osName": os,
                "tabId": id,
            }),
        );
    }

    // 2. Fetch and decode private key if key_id is set
    let maybe_keypair = if let Some(ref kid) = key_id {
        if !kid.trim().is_empty() {
            let conn = db
                .0
                .lock()
                .map_err(|e| format!("Database lock error: {}", e))?;

            let key_enc: Vec<u8> = conn
                .query_row(
                    "SELECT private_key_encrypted FROM keys WHERE id = ?1",
                    params![kid],
                    |row| row.get(0),
                )
                .map_err(|e| format!("SSH Key '{}' not found in vault: {}", kid, e))?;

            let key_raw = vault.0.decrypt(&key_enc)?;
            let key_str = std::str::from_utf8(&key_raw)
                .map_err(|e| format!("Decrypted key is not valid UTF-8: {}", e))?;

            let pass_str = password.as_ref().and_then(|p| std::str::from_utf8(p).ok());
            let decoded = match decode_secret_key(key_str, pass_str) {
                Ok(k) => k,
                Err(_) => decode_secret_key(key_str, None)
                    .map_err(|e| format!("Failed to parse private key: {}", e))?,
            };

            Some(decoded)
        } else {
            None
        }
    } else {
        None
    };

    println!(
        "[SSH] Connecting to {}:{} as user '{}' with key auth={}",
        hostname,
        port,
        username,
        maybe_keypair.is_some()
    );

    // 3. Connect TCP and establish SSH Handshake
    let config = client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(15)),
        keepalive_max: 3,
        ..Default::default()
    };

    let addrs = format!("{}:{}", hostname, port);
    let remote_banner = Arc::new(Mutex::new(None));
    let handler = ClientHandler {
        app: app.clone(),
        tab_id: id.clone(),
        hostname: hostname.clone(),
        port,
        remote_banner: remote_banner.clone(),
    };
    let mut session = match client::connect(Arc::new(config), addrs.as_str(), handler).await {
        Ok(s) => s,
        Err(e) => {
            let err_msg = format!("Connection to {}:{} failed: {}", hostname, port, e);
            emit_err(&app, &id, &format!("\x1b[31m[SSH Connection Error]\x1b[0m {}", err_msg));
            return Err(err_msg);
        }
    };

    // Method 1: Check SSH Banner (Software Version) if OS not yet known
    if existing_os.is_none() {
        let banner_str = remote_banner
            .lock()
            .ok()
            .and_then(|b| b.clone())
            .unwrap_or_default();
        println!("[SSH] Remote software version / banner: {}", banner_str);
        if let Some(banner_os) = crate::os_detector::detect_from_banner(&banner_str) {
            println!("[SSH] Identified OS from banner: {}", banner_os);
            existing_os = Some(banner_os.to_string());
            if let Ok(conn) = db.0.lock() {
                let _ = conn.execute(
                    "UPDATE hosts SET os_name = ?1 WHERE id = ?2",
                    params![banner_os, host_id],
                );
            }
            let _ = app.emit(
                "host-os-detected",
                serde_json::json!({
                    "hostId": host_id,
                    "osName": banner_os,
                    "tabId": id,
                }),
            );
        }
    }

    // 4. Authenticate using Key or Password
    let mut authenticated = false;

    if let Some(key) = maybe_keypair {
        let best_rsa_hash = session.best_supported_rsa_hash().await.ok().flatten().flatten();
        let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key), best_rsa_hash);

        match session.authenticate_publickey(&username, key_with_alg).await {
            Ok(auth_res) => {
                if auth_res.success() {
                    authenticated = true;
                    println!("[SSH] Public key authentication succeeded for {}", username);
                } else {
                    println!("[SSH] Public key authentication rejected by server for {}", username);
                }
            }
            Err(e) => {
                let err_msg = format!("Public key authentication request error: {}", e);
                emit_err(&app, &id, &format!("\x1b[31m[SSH Auth Error]\x1b[0m {}", err_msg));
                return Err(err_msg);
            }
        }
    }

    if !authenticated {
        if let Some(pass_bytes) = password {
            if let Ok(pass_str) = std::str::from_utf8(&pass_bytes) {
                match session.authenticate_password(&username, pass_str).await {
                    Ok(auth_res) => {
                        if auth_res.success() {
                            authenticated = true;
                            println!("[SSH] Password authentication succeeded for {}", username);
                        }
                    }
                    Err(e) => {
                        let err_msg = format!("Password authentication request error: {}", e);
                        emit_err(&app, &id, &format!("\x1b[31m[SSH Auth Error]\x1b[0m {}", err_msg));
                        return Err(err_msg);
                    }
                }
            }
        }
    }

    if !authenticated {
        let err_msg = format!(
            "Authentication failed for {}@{}:{}. Key or password was rejected by the server.",
            username, hostname, port
        );
        emit_err(&app, &id, &format!("\x1b[31m[SSH Error]\x1b[0m {}", err_msg));
        return Err(err_msg);
    }

    // 5. Open interactive channel, request PTY and login shell
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open SSH session channel: {}", e))?;

    let pty_modes: Vec<(Pty, u32)> = Vec::new();
    channel
        .request_pty(
            true,
            "xterm-256color",
            cols.max(1) as u32,
            rows.max(1) as u32,
            0,
            0,
            &pty_modes,
        )
        .await
        .map_err(|e| format!("Failed to request PTY: {}", e))?;

    channel
        .request_shell(true)
        .await
        .map_err(|e| format!("Failed to request shell: {}", e))?;

    println!("[SSH] Remote shell started for session {}", id);

    let session = Arc::new(session);

    // Method 2: Active remote probe via background exec channel if OS is still unresolved
    if existing_os.is_none() {
        let bg_app = app.clone();
        let bg_host_id = host_id.clone();
        let bg_tab_id = id.clone();
        let probe_session = session.clone();
        tokio::spawn(async move {
            println!("[SSH] Launching active background OS probe for host '{}'", bg_host_id);
            if let Some(detected_os) = crate::os_detector::detect_os_via_exec(&probe_session).await {
                println!("[SSH] Active probe detected OS: '{}' for host '{}'", detected_os, bg_host_id);
                if let Some(db_state) = bg_app.try_state::<crate::db::DbState>() {
                    if let Ok(conn) = db_state.0.lock() {
                        let _ = conn.execute(
                            "UPDATE hosts SET os_name = ?1 WHERE id = ?2",
                            rusqlite::params![detected_os, bg_host_id],
                        );
                    }
                }
                let _ = bg_app.emit(
                    "host-os-detected",
                    serde_json::json!({
                        "hostId": bg_host_id,
                        "osName": detected_os,
                        "tabId": bg_tab_id,
                    }),
                );
            } else {
                println!("[SSH] Active OS probe completed with no specific match for host '{}'", bg_host_id);
            }
        });
    }

    // 6. Setup channel communication channels
    let (tx, mut rx) = mpsc::unbounded_channel::<SshCommand>();

    {
        let mut sessions = ssh_manager
            .sessions
            .lock()
            .map_err(|e| format!("Failed to lock session manager: {}", e))?;

        sessions.insert(
            id.clone(),
            SshSession {
                sender: tx,
                closed_explicitly: closed_explicitly.clone(),
                handle: session.clone(),
            },
        );
    }

    // 7. Background Tokio task for streaming stdout/stderr and processing stdin/resizing
    let session_id = id.clone();
    let app_handle = app.clone();
    let sessions_clone = ssh_manager.sessions.clone();
    let closed_flag = closed_explicitly.clone();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                cmd = rx.recv() => {
                    match cmd {
                        Some(SshCommand::Data(data)) => {
                            if let Err(e) = channel.data(&data[..]).await {
                                eprintln!("[SSH] Error sending data to channel {}: {:?}", session_id, e);
                                break;
                            }
                        }
                        Some(SshCommand::Resize { cols, rows }) => {
                            if let Err(e) = channel.window_change(cols as u32, rows as u32, 0, 0).await {
                                eprintln!("[SSH] Error resizing window for channel {}: {:?}", session_id, e);
                            }
                        }
                        Some(SshCommand::Close) | None => {
                            let _ = channel.close().await;
                            break;
                        }
                    }
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { ref data }) => {
                            let s = String::from_utf8_lossy(data);
                            let _ = app_handle.emit(&format!("pty-output-{}", session_id), s.as_ref());
                        }
                        Some(ChannelMsg::ExtendedData { ref data, .. }) => {
                            let s = String::from_utf8_lossy(data);
                            let _ = app_handle.emit(&format!("pty-output-{}", session_id), s.as_ref());
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | Some(ChannelMsg::ExitStatus { .. }) => {
                            println!("[SSH] Channel EOF/Close/Exit for session {}", session_id);
                            break;
                        }
                        None => {
                            println!("[SSH] Channel terminated for session {}", session_id);
                            break;
                        }
                        _ => {}
                    }
                }
            }
        }

        println!(
            "[SSH] Session loop ended for {}, closed_explicitly={}",
            session_id,
            closed_flag.load(Ordering::SeqCst)
        );

        if let Ok(mut lock) = sessions_clone.lock() {
            lock.remove(&session_id);
        }

        if !closed_flag.load(Ordering::SeqCst) {
            println!("[SSH] Emitting pty-exit-{}", session_id);
            let _ = app_handle.emit(&format!("pty-exit-{}", session_id), ());
        }
    });

    Ok(())
}
