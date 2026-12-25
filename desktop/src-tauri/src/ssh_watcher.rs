use crate::{
    db::DbState,
    ssh_config::{parse, Candidate},
    ssh_discovery::{scan, Snapshot},
    vault::VaultState,
};
use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{fs, time::sleep};
use zeroize::Zeroizing;

#[derive(Default)]
pub struct WatchState {
    ready: AtomicBool,
    pub hosts_changed: AtomicBool,
}

type Stamp = Option<(SystemTime, u64)>;

async fn stamp(path: &Path) -> std::io::Result<Stamp> {
    match fs::metadata(path).await {
        Ok(meta) if meta.is_file() => Ok(Some((meta.modified()?, meta.len()))),
        Ok(_) => Err(std::io::Error::other("Expected a regular file")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

async fn read_stable(path: &Path, expected: Stamp) -> Result<Vec<Candidate>, String> {
    sleep(Duration::from_millis(350)).await;
    let text = if expected.is_some() {
        Zeroizing::new(fs::read_to_string(path).await.map_err(|e| e.to_string())?)
    } else {
        Zeroizing::new(String::new())
    };
    if stamp(path).await.map_err(|e| e.to_string())? != expected {
        return Err("Config changed during read".into());
    }
    Ok(parse(&text)?)
}

async fn watch(app: AppHandle, path: PathBuf) {
    let state = app.state::<WatchState>();
    let mut last = None;
    loop {
        if let Ok(current) = stamp(&path).await {
            if state.hosts_changed.swap(false, Ordering::AcqRel) {
                last = None;
            }
            if last != Some(current) {
                if let Ok(hosts) = read_stable(&path, current).await {
                    let handle = app.clone();
                    let result = tauri::async_runtime::spawn_blocking(move || {
                        let db = handle.state::<DbState>();
                        let conn = db.0.lock().map_err(|e| e.to_string())?;
                        scan(&conn, &handle.state::<VaultState>().0, hosts)
                    })
                    .await;
                    // Only advance after a successful scan. Retry transient errors next poll.
                    if matches!(result, Ok(Ok(()))) {
                        last = Some(current);
                        state.ready.store(true, Ordering::Release);
                        let _ = app.emit("ssh-config-hosts-discovered", ());
                    }
                }
            }
        }
        sleep(Duration::from_secs(5)).await;
    }
}

pub fn start(app: &AppHandle) {
    if let Ok(home) = app.path().home_dir() {
        tauri::async_runtime::spawn(watch(app.clone(), home.join(".ssh").join("config")));
    }
}

#[tauri::command]
pub fn get_pending_ssh_hosts(
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    state: State<'_, WatchState>,
) -> Result<Vec<Vec<Candidate>>, String> {
    if !state.ready.load(Ordering::Acquire) {
        return Ok(Vec::new());
    }
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    Ok(Snapshot::load(&conn, &vault.0)?
        .unwrap_or_default()
        .groups())
}

#[tauri::command]
pub async fn review_ssh_hosts(
    app: AppHandle,
    db: State<'_, DbState>,
    vault: State<'_, VaultState>,
    state: State<'_, WatchState>,
    reviewed: Vec<Vec<Candidate>>,
    selected: std::collections::BTreeMap<String, String>,
) -> Result<(), String> {
    let path = app
        .path()
        .home_dir()
        .map_err(|e| e.to_string())?
        .join(".ssh/config");
    let expected = stamp(&path).await.map_err(|e| e.to_string())?;
    let current = read_stable(&path, expected).await?;
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let result = crate::vault::import_hosts(&mut conn, &vault.0, current, reviewed, selected);
    state.hosts_changed.store(true, Ordering::Release);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_creation_and_replacement_and_rejects_partial_writes() {
        let dir = std::env::temp_dir().join(format!("tether-watch-{}", rand::random::<u64>()));
        fs::create_dir(&dir).await.unwrap();
        let path = dir.join("config");
        assert_eq!(stamp(&path).await.unwrap(), None);
        assert!(read_stable(&path, None).await.unwrap().is_empty());
        fs::write(&path, "Host first").await.unwrap();
        let old = stamp(&path).await.unwrap();
        let replacement = dir.join("replacement");
        fs::write(&replacement, "Host second\nUser admin")
            .await
            .unwrap();
        fs::rename(&replacement, &path).await.unwrap();
        assert!(read_stable(&path, old).await.is_err());
        let current = stamp(&path).await.unwrap();
        assert_eq!(
            read_stable(&path, current).await.unwrap()[0].alias,
            "second"
        );
        fs::write(&path, "Host second\nPort ").await.unwrap();
        assert!(read_stable(&path, stamp(&path).await.unwrap())
            .await
            .is_err());
        fs::remove_dir_all(dir).await.unwrap();
    }
}
