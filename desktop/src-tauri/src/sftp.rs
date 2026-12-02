use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};
use russh::client::{self, Handler};
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::keys::{decode_secret_key, PublicKeyOrCertificate};
use russh_sftp::client::SftpSession;
use rusqlite::params;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{Mutex as TokioMutex, RwLock};
use tokio_util::sync::CancellationToken;

use crate::db::DbState;
use crate::fs_local::FsLocalState;
use crate::vault::VaultState;

#[derive(Debug, Clone, Serialize)]
pub struct RemoteFileItem {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub is_hidden: bool,
    pub size: u64,
    pub modified_timestamp: Option<u64>,
    pub permissions: u32,
    pub permissions_str: String,
    pub extension: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RemoteDirectoryListing {
    pub current_path: String,
    pub parent_path: Option<String>,
    pub home_path: String,
    pub items: Vec<RemoteFileItem>,
    pub icons: HashMap<String, String>,
}

#[derive(Clone)]
pub struct SftpActiveSession {
    pub sftp: Arc<SftpSession>,
    pub home_path: String,
}

#[derive(Clone, Default)]
pub struct SftpManager {
    sessions: Arc<RwLock<HashMap<String, SftpActiveSession>>>,
    cancellations: Arc<TokioMutex<HashMap<String, CancellationToken>>>,
}

impl SftpManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            cancellations: Arc::new(TokioMutex::new(HashMap::new())),
        }
    }
}

struct SftpClientHandler {
    pub app: AppHandle,
    pub host_id: String,
    pub hostname: String,
    pub port: u16,
}

impl Handler for SftpClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        crate::host_verification::verify_server_key(
            &self.app,
            &format!("sftp-{}", self.host_id),
            &self.hostname,
            self.port,
            server_public_key,
        )
        .await
    }
}

fn determine_kind(ext: Option<&str>, is_dir: bool) -> String {
    if is_dir {
        return "Folder".to_string();
    }
    match ext.map(|s| s.to_lowercase()).as_deref() {
        Some("rs") => "Rust Source File".to_string(),
        Some("ts") | Some("tsx") => "TypeScript Source".to_string(),
        Some("js") | Some("jsx") => "JavaScript Script".to_string(),
        Some("py") => "Python Script".to_string(),
        Some("json") => "JSON Document".to_string(),
        Some("sh") | Some("bash") | Some("zsh") => "Shell Script".to_string(),
        Some("md") | Some("markdown") => "Markdown Document".to_string(),
        Some("txt") | Some("log") => "Plain Text Document".to_string(),
        Some("pdf") => "PDF Document".to_string(),
        Some("png") | Some("jpg") | Some("jpeg") | Some("webp") | Some("svg") => "Image".to_string(),
        Some("zip") | Some("tar") | Some("gz") | Some("bz2") | Some("xz") | Some("tgz") => "Archive".to_string(),
        Some("conf") | Some("yaml") | Some("yml") | Some("toml") | Some("ini") => "Configuration File".to_string(),
        Some("html") | Some("htm") => "HTML Document".to_string(),
        Some("css") | Some("scss") => "CSS Stylesheet".to_string(),
        Some(e) => format!("{} File", e.to_uppercase()),
        None => "File".to_string(),
    }
}

#[derive(Serialize)]
pub struct SftpConnectResult {
    pub host_id: String,
    pub home_path: String,
}

#[tauri::command]
pub async fn sftp_connect(
    app: AppHandle,
    sftp_manager: State<'_, SftpManager>,
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    host_id: String,
) -> Result<SftpConnectResult, String> {
    // 1. Fetch host from SQLite and decrypt credentials (check sftp_connections first, then fallback to hosts)
    let (hostname, port, username, password, key_id) = {
        let conn = db
            .0
            .lock()
            .map_err(|e| format!("Database lock error: {}", e))?;

        // First attempt: look in dedicated sftp_connections table
        type SftpConnectionRow = (Vec<u8>, u16, Option<Vec<u8>>, Option<Vec<u8>>);
        let sftp_row: Option<SftpConnectionRow> = conn
            .query_row(
                "SELECT hostname_encrypted, port, username_encrypted, password_encrypted FROM sftp_connections WHERE id = ?1",
                params![host_id],
                |row| {
                    let host_enc: Vec<u8> = row.get(0)?;
                    let port: u16 = row.get(1)?;
                    let user_enc: Option<Vec<u8>> = row.get(2)?;
                    let pass_enc: Option<Vec<u8>> = row.get(3)?;
                    Ok((host_enc, port, user_enc, pass_enc))
                },
            )
            .ok();

        if let Some((host_enc, port, user_enc, pass_enc)) = sftp_row {
            let host_raw = vault.0.decrypt(&host_enc)?;
            let host = String::from_utf8(host_raw.to_vec())
                .map_err(|e| format!("Corrupt hostname in vault: {}", e))?;

            let user = if let Some(u_enc) = user_enc {
                let u_raw = vault.0.decrypt(&u_enc)?;
                String::from_utf8(u_raw.to_vec()).unwrap_or_else(|_| "root".to_string())
            } else {
                "root".to_string()
            };

            let pass = if let Some(p_enc) = pass_enc {
                let p_raw = vault.0.decrypt(&p_enc)?;
                Some(p_raw)
            } else {
                None
            };

            (host, port, user, pass, None)
        } else {
            // Second attempt: fallback to terminal hosts table
            let mut stmt = conn
                .prepare(
                    "SELECT hostname_encrypted, port, username_encrypted, password_encrypted, key_id 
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
                    Ok((host_enc, port, user_enc, pass_enc, key_id))
                })
                .map_err(|e| format!("Host or SFTP connection '{}' not found in database: {}", host_id, e))?;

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

            (host, row.1, user, pass, row.4)
        }
    };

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

    // 3. Connect TCP & establish SSH Handshake
    let config = client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(15)),
        keepalive_max: 3,
        ..Default::default()
    };

    let addrs = format!("{}:{}", hostname, port);
    let handler = SftpClientHandler {
        app: app.clone(),
        host_id: host_id.clone(),
        hostname: hostname.clone(),
        port,
    };
    let mut session = match client::connect(Arc::new(config), addrs.as_str(), handler).await {
        Ok(s) => s,
        Err(e) => return Err(format!("Connection to {}:{} failed: {}", hostname, port, e)),
    };

    // 4. Authenticate
    let mut authenticated = false;

    if let Some(key) = maybe_keypair {
        let best_rsa_hash = session.best_supported_rsa_hash().await.ok().flatten().flatten();
        let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key), best_rsa_hash);

        if let Ok(auth_res) = session.authenticate_publickey(&username, key_with_alg).await {
            if auth_res.success() {
                authenticated = true;
            }
        }
    }

    if !authenticated {
        if let Some(pass_bytes) = password {
            if let Ok(pass_str) = std::str::from_utf8(&pass_bytes) {
                if let Ok(auth_res) = session.authenticate_password(&username, pass_str).await {
                    if auth_res.success() {
                        authenticated = true;
                    }
                }
            }
        }
    }

    if !authenticated {
        return Err(format!(
            "Authentication failed for {}@{}:{}. Key or password was rejected.",
            username, hostname, port
        ));
    }

    // 5. Open channel, request sftp subsystem, and create SftpSession
    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open channel for SFTP: {}", e))?;

    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("Failed to request SFTP subsystem from server: {}", e))?;

    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("Failed to initialize SFTP session: {}", e))?;

    // Canonicalize "." to get the user's home directory
    let home_path = match sftp.canonicalize(".").await {
        Ok(p) => p,
        Err(_) => "/".to_string(),
    };

    let sftp_arc = Arc::new(sftp);

    {
        let mut lock = sftp_manager.sessions.write().await;
        lock.insert(
            host_id.clone(),
            SftpActiveSession {
                sftp: sftp_arc,
                home_path: home_path.clone(),
            },
        );
    }

    Ok(SftpConnectResult {
        host_id,
        home_path,
    })
}

#[tauri::command]
pub async fn sftp_disconnect(
    sftp_manager: State<'_, SftpManager>,
    host_id: String,
) -> Result<(), String> {
    let mut lock = sftp_manager.sessions.write().await;
    if let Some(session) = lock.remove(&host_id) {
        let _ = session.sftp.close().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_list_directory(
    sftp_manager: State<'_, SftpManager>,
    fs_state: State<'_, FsLocalState>,
    host_id: String,
    path: Option<String>,
    show_hidden: bool,
) -> Result<RemoteDirectoryListing, String> {
    let active_session = {
        let lock = sftp_manager.sessions.read().await;
        lock.get(&host_id)
            .cloned()
            .ok_or_else(|| format!("SFTP session for host '{}' not found", host_id))?
    };

    let sftp = active_session.sftp;
    let target_path = match path {
        Some(ref p) if !p.trim().is_empty() => p.clone(),
        _ => active_session.home_path.clone(),
    };

    // Canonicalize the requested path
    let canonical_path = match sftp.canonicalize(&target_path).await {
        Ok(p) => p,
        Err(_) => target_path.clone(),
    };

    let parent_path = if canonical_path == "/" {
        None
    } else {
        Path::new(&canonical_path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
    };

    let read_dir = sftp
        .read_dir(&canonical_path)
        .await
        .map_err(|e| format!("Failed to read remote directory '{}': {}", canonical_path, e))?;

    let mut items = Vec::new();
    let mut icons: HashMap<String, String> = HashMap::new();

    // Cache folder icon once using the exact same native macOS / OS rasterizer
    if let Some(folder_icon) = fs_state.icon_cache.get_or_create("folder", true, false) {
        icons.insert("folder".to_string(), folder_icon);
    }

    for entry in read_dir {
        let filename = entry.file_name();
        if filename == "." || filename == ".." {
            continue;
        }

        let is_hidden = filename.starts_with('.');
        if is_hidden && !show_hidden {
            continue;
        }

        let file_type = entry.file_type();
        let is_dir = file_type.is_dir();
        let is_symlink = file_type.is_symlink();

        let metadata = entry.metadata();
        let size = metadata.size.unwrap_or(0);
        let modified_timestamp = metadata.mtime.map(|t| t as u64);
        let permissions = metadata.permissions.unwrap_or(0o644);
        let permissions_str = format!("{}{}", if is_dir { 'd' } else { '-' }, metadata.permissions());

        let extension = Path::new(&filename)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_string());

        let kind = determine_kind(extension.as_deref(), is_dir);

        // Fetch / cache native OS icon for this extension
        let icon_key = if is_dir {
            "folder".to_string()
        } else {
            extension.as_deref().unwrap_or("default").to_lowercase()
        };

        if let std::collections::hash_map::Entry::Vacant(e) = icons.entry(icon_key) {
            if let Some(b64) = fs_state.icon_cache.get_or_create(e.key(), is_dir, false) {
                e.insert(b64);
            }
        }

        items.push(RemoteFileItem {
            name: filename,
            path: entry.path(),
            is_dir,
            is_symlink,
            is_hidden,
            size,
            modified_timestamp,
            permissions,
            permissions_str,
            extension,
            kind,
        });
    }

    Ok(RemoteDirectoryListing {
        current_path: canonical_path,
        parent_path,
        home_path: active_session.home_path,
        items,
        icons,
    })
}

#[derive(Clone, Serialize)]
pub struct TransferProgressPayload {
    pub id: String,
    pub source_path: String,
    pub target_path: String,
    pub direction: String,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
    pub status: String,
    pub error: Option<String>,
}

async fn compute_local_dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![path.to_path_buf()];

    while let Some(current) = stack.pop() {
        if let Ok(mut read_dir) = tokio::fs::read_dir(&current).await {
            while let Ok(Some(entry)) = read_dir.next_entry().await {
                if let Ok(meta) = entry.metadata().await {
                    if meta.is_dir() {
                        stack.push(entry.path());
                    } else {
                        total += meta.len();
                    }
                }
            }
        }
    }
    total
}

async fn compute_remote_dir_size(sftp: &russh_sftp::client::SftpSession, path: &str) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![path.to_string()];

    while let Some(current) = stack.pop() {
        if let Ok(read_dir) = sftp.read_dir(&current).await {
            for entry in read_dir {
                let name = entry.file_name();
                if name == "." || name == ".." {
                    continue;
                }
                let child_path = if current == "/" {
                    format!("/{}", name)
                } else {
                    format!("{}/{}", current.trim_end_matches('/'), name)
                };
                if entry.file_type().is_dir() {
                    stack.push(child_path);
                } else {
                    total += entry.metadata().size.unwrap_or(0);
                }
            }
        }
    }
    total
}

#[allow(clippy::too_many_arguments)]
async fn upload_file_chunked<F>(
    sftp: &russh_sftp::client::SftpSession,
    src: &Path,
    dst: &str,
    cancellation_token: &CancellationToken,
    transferred_ref: &mut u64,
    total_bytes: u64,
    last_emit: &mut Instant,
    bytes_since_emit: &mut u64,
    emit_progress: &F,
) -> Result<(), String>
where
    F: Fn(u64, u64, u64, &str, Option<String>) + Send + Sync,
{
    if cancellation_token.is_cancelled() {
        return Err("Transfer cancelled".to_string());
    }

    let mut local_file = tokio::fs::File::open(src)
        .await
        .map_err(|e| format!("Failed to open local file {:?}: {}", src, e))?;

    let mut remote_file = sftp
        .create(dst)
        .await
        .map_err(|e| format!("Failed to create remote file '{}': {}", dst, e))?;

    let mut buffer = vec![0u8; 128 * 1024];

    loop {
        if cancellation_token.is_cancelled() {
            let _ = remote_file.close().await;
            return Err("Transfer cancelled".to_string());
        }

        match local_file.read(&mut buffer).await {
            Ok(0) => break,
            Ok(n) => {
                if let Err(e) = remote_file.write_all(&buffer[..n]).await {
                    let _ = remote_file.close().await;
                    return Err(format!("Failed to write to remote file: {}", e));
                }

                *transferred_ref += n as u64;
                *bytes_since_emit += n as u64;

                if last_emit.elapsed() >= Duration::from_millis(150) {
                    let elapsed_secs = last_emit.elapsed().as_secs_f64();
                    let speed = if elapsed_secs > 0.0 {
                        (*bytes_since_emit as f64 / elapsed_secs) as u64
                    } else {
                        0
                    };
                    emit_progress(*transferred_ref, total_bytes, speed, "transferring", None);
                    *last_emit = Instant::now();
                    *bytes_since_emit = 0;
                }
            }
            Err(e) => {
                let _ = remote_file.close().await;
                return Err(format!("Failed to read local file: {}", e));
            }
        }
    }

    let _ = remote_file.close().await;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn upload_dir_recursive<'a, F>(
    sftp: &'a russh_sftp::client::SftpSession,
    src: &'a Path,
    dst: &'a str,
    cancellation_token: &'a CancellationToken,
    transferred_ref: &'a mut u64,
    total_bytes: u64,
    last_emit: &'a mut Instant,
    bytes_since_emit: &'a mut u64,
    emit_progress: &'a F,
) -> Result<(), String>
where
    F: Fn(u64, u64, u64, &str, Option<String>) + Send + Sync,
{
    if cancellation_token.is_cancelled() {
        return Err("Transfer cancelled".to_string());
    }

    let _ = sftp.create_dir(dst).await;

    let mut dir = tokio::fs::read_dir(src)
        .await
        .map_err(|e| format!("Failed to read directory {:?}: {}", src, e))?;

    while let Some(entry) = dir.next_entry().await.map_err(|e| e.to_string())? {
        if cancellation_token.is_cancelled() {
            return Err("Transfer cancelled".to_string());
        }

        let child_src = entry.path();
        let filename = entry.file_name().to_string_lossy().to_string();
        let child_dst = if dst == "/" {
            format!("/{}", filename)
        } else {
            format!("{}/{}", dst.trim_end_matches('/'), filename)
        };

        let meta = entry.metadata().await.map_err(|e| e.to_string())?;
        if meta.is_dir() {
            Box::pin(upload_dir_recursive(
                sftp,
                &child_src,
                &child_dst,
                cancellation_token,
                transferred_ref,
                total_bytes,
                last_emit,
                bytes_since_emit,
                emit_progress,
            ))
            .await?;
        } else {
            upload_file_chunked(
                sftp,
                &child_src,
                &child_dst,
                cancellation_token,
                transferred_ref,
                total_bytes,
                last_emit,
                bytes_since_emit,
                emit_progress,
            )
            .await?;
        }
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_file_chunked<F>(
    sftp: &russh_sftp::client::SftpSession,
    src: &str,
    dst: &Path,
    cancellation_token: &CancellationToken,
    transferred_ref: &mut u64,
    total_bytes: u64,
    last_emit: &mut Instant,
    bytes_since_emit: &mut u64,
    emit_progress: &F,
) -> Result<(), String>
where
    F: Fn(u64, u64, u64, &str, Option<String>) + Send + Sync,
{
    if cancellation_token.is_cancelled() {
        return Err("Transfer cancelled".to_string());
    }

    if let Some(parent) = dst.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    let mut remote_file = sftp
        .open(src)
        .await
        .map_err(|e| format!("Failed to open remote file '{}': {}", src, e))?;

    let mut local_file = tokio::fs::File::create(dst)
        .await
        .map_err(|e| format!("Failed to create local file {:?}: {}", dst, e))?;

    let mut buffer = vec![0u8; 128 * 1024];

    loop {
        if cancellation_token.is_cancelled() {
            let _ = remote_file.close().await;
            return Err("Transfer cancelled".to_string());
        }

        match remote_file.read(&mut buffer).await {
            Ok(0) => break,
            Ok(n) => {
                if let Err(e) = local_file.write_all(&buffer[..n]).await {
                    let _ = remote_file.close().await;
                    return Err(format!("Failed to write to local file: {}", e));
                }

                *transferred_ref += n as u64;
                *bytes_since_emit += n as u64;

                if last_emit.elapsed() >= Duration::from_millis(150) {
                    let elapsed_secs = last_emit.elapsed().as_secs_f64();
                    let speed = if elapsed_secs > 0.0 {
                        (*bytes_since_emit as f64 / elapsed_secs) as u64
                    } else {
                        0
                    };
                    emit_progress(*transferred_ref, total_bytes, speed, "transferring", None);
                    *last_emit = Instant::now();
                    *bytes_since_emit = 0;
                }
            }
            Err(e) => {
                let _ = remote_file.close().await;
                return Err(format!("Failed to read remote file: {}", e));
            }
        }
    }

    let _ = remote_file.close().await;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_dir_recursive<'a, F>(
    sftp: &'a russh_sftp::client::SftpSession,
    src: &'a str,
    dst: &'a Path,
    cancellation_token: &'a CancellationToken,
    transferred_ref: &'a mut u64,
    total_bytes: u64,
    last_emit: &'a mut Instant,
    bytes_since_emit: &'a mut u64,
    emit_progress: &'a F,
) -> Result<(), String>
where
    F: Fn(u64, u64, u64, &str, Option<String>) + Send + Sync,
{
    if cancellation_token.is_cancelled() {
        return Err("Transfer cancelled".to_string());
    }

    tokio::fs::create_dir_all(dst)
        .await
        .map_err(|e| format!("Failed to create local directory {:?}: {}", dst, e))?;

    let read_dir = sftp
        .read_dir(src)
        .await
        .map_err(|e| format!("Failed to read remote directory '{}': {}", src, e))?;

    for entry in read_dir {
        if cancellation_token.is_cancelled() {
            return Err("Transfer cancelled".to_string());
        }

        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }

        let child_src = if src == "/" {
            format!("/{}", name)
        } else {
            format!("{}/{}", src.trim_end_matches('/'), name)
        };
        let child_dst = dst.join(&name);

        if entry.file_type().is_dir() {
            Box::pin(download_dir_recursive(
                sftp,
                &child_src,
                &child_dst,
                cancellation_token,
                transferred_ref,
                total_bytes,
                last_emit,
                bytes_since_emit,
                emit_progress,
            ))
            .await?;
        } else {
            download_file_chunked(
                sftp,
                &child_src,
                &child_dst,
                cancellation_token,
                transferred_ref,
                total_bytes,
                last_emit,
                bytes_since_emit,
                emit_progress,
            )
            .await?;
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn start_file_transfer(
    app: AppHandle,
    sftp_manager: State<'_, SftpManager>,
    transfer_id: String,
    host_id: String,
    direction: String,
    source_path: String,
    target_path: String,
) -> Result<(), String> {
    let active_session = {
        let lock = sftp_manager.sessions.read().await;
        lock.get(&host_id)
            .cloned()
            .ok_or_else(|| format!("SFTP session for host '{}' not found", host_id))?
    };

    let cancellation_token = CancellationToken::new();
    {
        let mut lock = sftp_manager.cancellations.lock().await;
        lock.insert(transfer_id.clone(), cancellation_token.clone());
    }

    let tid = transfer_id.clone();
    let dir = direction.clone();
    let src = source_path.clone();
    let dst = target_path.clone();
    let app_handle = app.clone();
    let cancellations = sftp_manager.cancellations.clone();

    tokio::spawn(async move {
        let sftp = active_session.sftp;
        let emit_progress = |transferred: u64, total: u64, speed: u64, status: &str, err: Option<String>| {
            let _ = app_handle.emit(
                "transfer-progress",
                TransferProgressPayload {
                    id: tid.clone(),
                    source_path: src.clone(),
                    target_path: dst.clone(),
                    direction: dir.clone(),
                    transferred_bytes: transferred,
                    total_bytes: total,
                    speed_bps: speed,
                    status: status.to_string(),
                    error: err,
                },
            );
        };

        let result: Result<(), String> = if dir == "upload" {
            let src_path = Path::new(&src);
            let meta = match tokio::fs::metadata(src_path).await {
                Ok(m) => m,
                Err(e) => {
                    emit_progress(0, 0, 0, "failed", Some(format!("Cannot read source: {}", e)));
                    return;
                }
            };

            let mut transferred = 0u64;
            let mut last_emit = Instant::now();
            let mut bytes_since_emit = 0u64;

            if meta.is_dir() {
                let total_bytes = compute_local_dir_size(src_path).await;
                emit_progress(0, total_bytes, 0, "transferring", None);

                match upload_dir_recursive(
                    &sftp,
                    src_path,
                    &dst,
                    &cancellation_token,
                    &mut transferred,
                    total_bytes,
                    &mut last_emit,
                    &mut bytes_since_emit,
                    &emit_progress,
                )
                .await
                {
                    Ok(()) => {
                        emit_progress(transferred, total_bytes, 0, "completed", None);
                        Ok(())
                    }
                    Err(e) => {
                        let status = if cancellation_token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        };
                        emit_progress(transferred, total_bytes, 0, status, Some(e.clone()));
                        Err(e)
                    }
                }
            } else {
                let total_bytes = meta.len();
                emit_progress(0, total_bytes, 0, "transferring", None);

                match upload_file_chunked(
                    &sftp,
                    src_path,
                    &dst,
                    &cancellation_token,
                    &mut transferred,
                    total_bytes,
                    &mut last_emit,
                    &mut bytes_since_emit,
                    &emit_progress,
                )
                .await
                {
                    Ok(()) => {
                        emit_progress(total_bytes, total_bytes, 0, "completed", None);
                        Ok(())
                    }
                    Err(e) => {
                        let status = if cancellation_token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        };
                        emit_progress(transferred, total_bytes, 0, status, Some(e.clone()));
                        Err(e)
                    }
                }
            }
        } else {
            // Download: remote -> local
            let dst_path = Path::new(&dst);
            let remote_meta = match sftp.metadata(&src).await {
                Ok(m) => m,
                Err(e) => {
                    emit_progress(0, 0, 0, "failed", Some(format!("Cannot stat remote source: {}", e)));
                    return;
                }
            };

            let mut transferred = 0u64;
            let mut last_emit = Instant::now();
            let mut bytes_since_emit = 0u64;

            if remote_meta.is_dir() {
                let total_bytes = compute_remote_dir_size(&sftp, &src).await;
                emit_progress(0, total_bytes, 0, "transferring", None);

                match download_dir_recursive(
                    &sftp,
                    &src,
                    dst_path,
                    &cancellation_token,
                    &mut transferred,
                    total_bytes,
                    &mut last_emit,
                    &mut bytes_since_emit,
                    &emit_progress,
                )
                .await
                {
                    Ok(()) => {
                        emit_progress(transferred, total_bytes, 0, "completed", None);
                        Ok(())
                    }
                    Err(e) => {
                        let status = if cancellation_token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        };
                        emit_progress(transferred, total_bytes, 0, status, Some(e.clone()));
                        Err(e)
                    }
                }
            } else {
                let total_bytes = remote_meta.size.unwrap_or(0);
                emit_progress(0, total_bytes, 0, "transferring", None);

                match download_file_chunked(
                    &sftp,
                    &src,
                    dst_path,
                    &cancellation_token,
                    &mut transferred,
                    total_bytes,
                    &mut last_emit,
                    &mut bytes_since_emit,
                    &emit_progress,
                )
                .await
                {
                    Ok(()) => {
                        emit_progress(total_bytes, total_bytes, 0, "completed", None);
                        Ok(())
                    }
                    Err(e) => {
                        let status = if cancellation_token.is_cancelled() {
                            "cancelled"
                        } else {
                            "failed"
                        };
                        emit_progress(transferred, total_bytes, 0, status, Some(e.clone()));
                        Err(e)
                    }
                }
            }
        };

        let _ = result;
        let mut lock = cancellations.lock().await;
        lock.remove(&tid);
    });

    Ok(())
}

#[tauri::command]
pub async fn cancel_file_transfer(
    sftp_manager: State<'_, SftpManager>,
    transfer_id: String,
) -> Result<(), String> {
    let mut lock = sftp_manager.cancellations.lock().await;
    if let Some(token) = lock.remove(&transfer_id) {
        token.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_create_directory(
    sftp_manager: State<'_, SftpManager>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    let active_session = {
        let lock = sftp_manager.sessions.read().await;
        lock.get(&host_id)
            .cloned()
            .ok_or_else(|| format!("SFTP session for host '{}' not found", host_id))?
    };

    active_session
        .sftp
        .create_dir(&path)
        .await
        .map_err(|e| format!("Failed to create remote directory: {}", e))
}

#[tauri::command]
pub async fn sftp_rename(
    sftp_manager: State<'_, SftpManager>,
    host_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let active_session = {
        let lock = sftp_manager.sessions.read().await;
        lock.get(&host_id)
            .cloned()
            .ok_or_else(|| format!("SFTP session for host '{}' not found", host_id))?
    };

    active_session
        .sftp
        .rename(&old_path, &new_path)
        .await
        .map_err(|e| format!("Failed to rename remote item: {}", e))
}

#[tauri::command]
pub async fn sftp_delete_path(
    sftp_manager: State<'_, SftpManager>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    let active_session = {
        let lock = sftp_manager.sessions.read().await;
        lock.get(&host_id)
            .cloned()
            .ok_or_else(|| format!("SFTP session for host '{}' not found", host_id))?
    };
    let sftp = &active_session.sftp;

    let meta = match sftp.metadata(&path).await {
        Ok(m) => m,
        Err(_) => {
            return sftp
                .remove_file(&path)
                .await
                .map_err(|e| format!("Failed to delete remote file: {}", e));
        }
    };

    if meta.file_type().is_dir() {
        let mut files_to_delete = Vec::new();
        let mut dirs_to_delete = Vec::new();
        let mut stack = vec![path.clone()];

        while let Some(current) = stack.pop() {
            if let Ok(read_dir) = sftp.read_dir(&current).await {
                for entry in read_dir {
                    let name = entry.file_name();
                    if name == "." || name == ".." {
                        continue;
                    }
                    let child_path = if current == "/" {
                        format!("/{}", name)
                    } else {
                        format!("{}/{}", current.trim_end_matches('/'), name)
                    };
                    if entry.file_type().is_dir() {
                        dirs_to_delete.push(child_path.clone());
                        stack.push(child_path);
                    } else {
                        files_to_delete.push(child_path);
                    }
                }
            }
        }

        for file in files_to_delete {
            let _ = sftp.remove_file(&file).await;
        }

        dirs_to_delete.sort_by_key(|a| std::cmp::Reverse(a.len()));
        for dir in dirs_to_delete {
            let _ = sftp.remove_dir(&dir).await;
        }

        sftp.remove_dir(&path)
            .await
            .map_err(|e| format!("Failed to delete remote directory: {}", e))
    } else {
        sftp.remove_file(&path)
            .await
            .map_err(|e| format!("Failed to delete remote file: {}", e))
    }
}
