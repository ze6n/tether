use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::Emitter;

pub struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn std::io::Write + Send>,
    _child: Box<dyn Child + Send + Sync>,
    closed_explicitly: Arc<AtomicBool>,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn spawn(
        &self,
        app_handle: tauri::AppHandle,
        id: String,
        cols: u16,
        rows: u16,
        cwd: Option<String>,
    ) -> Result<(), String> {
        let closed_explicitly = Arc::new(AtomicBool::new(false));

        if let Ok(mut lock) = self.sessions.lock() {
            if let Some(prev) = lock.remove(&id) {
                prev.closed_explicitly.store(true, Ordering::SeqCst);
            }
        }

        let pty_system = native_pty_system();
        let size = PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        };

        let pair = pty_system.openpty(size).map_err(|e| e.to_string())?;

        let shell = std::env::var("SHELL").unwrap_or_else(|_| {
            #[cfg(target_os = "windows")]
            {
                "cmd.exe".to_string()
            }
            #[cfg(target_os = "macos")]
            {
                "/bin/zsh".to_string()
            }
            #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
            {
                "/bin/bash".to_string()
            }
        });

        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_else(|_| ".".to_string());

        let mut cmd = CommandBuilder::new(&shell);
        if let Some(ref dir) = cwd {
            if std::path::Path::new(dir).is_dir() {
                cmd.cwd(dir);
            } else {
                cmd.cwd(&home);
            }
        } else {
            cmd.cwd(&home);
        }

        #[cfg(not(target_os = "windows"))]
        {
            cmd.arg("-l");
        }

        let current_path = std::env::var("PATH").unwrap_or_else(|_| {
            "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin".to_string()
        });
        cmd.env("PATH", current_path);
        cmd.env("HOME", &home);
        cmd.env("SHELL", &shell);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "Tether");
        cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
        if std::env::var("LANG").is_err() {
            cmd.env("LANG", "en_US.UTF-8");
        }

        let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

        {
            let mut sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            sessions.insert(
                id.clone(),
                PtySession {
                    master: pair.master,
                    writer,
                    _child: child,
                    closed_explicitly: closed_explicitly.clone(),
                },
            );
        }

        println!("[PTY] Spawned session: {}", id);

        let app = app_handle.clone();
        let session_id = id.clone();
        let sessions_clone = self.sessions.clone();
        let closed_flag = closed_explicitly.clone();

        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut leftover = Vec::new();

            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        println!("[PTY] EOF (read 0) for session {}", session_id);
                        break;
                    }
                    Ok(n) => {
                        let mut data = Vec::with_capacity(leftover.len() + n);
                        data.extend_from_slice(&leftover);
                        data.extend_from_slice(&buf[..n]);
                        leftover.clear();

                        match std::str::from_utf8(&data) {
                            Ok(valid_str) => {
                                let _ = app.emit(&format!("pty-output-{}", session_id), valid_str);
                            }
                            Err(e) => {
                                let valid_up_to = e.valid_up_to();
                                if valid_up_to > 0 {
                                    if let Ok(s) = std::str::from_utf8(&data[..valid_up_to]) {
                                        let _ = app.emit(&format!("pty-output-{}", session_id), s);
                                    }
                                }
                                if e.error_len().is_none() {
                                    leftover.extend_from_slice(&data[valid_up_to..]);
                                } else {
                                    let s = String::from_utf8_lossy(&data[valid_up_to..]);
                                    let _ = app.emit(&format!("pty-output-{}", session_id), s.as_ref());
                                }
                            }
                        }
                    }
                    Err(e) => {
                        println!("[PTY] Reader error for session {}: {:?}", session_id, e);
                        break;
                    }
                }
            }

            println!(
                "[PTY] Reader loop ended for session {}, closed_explicitly={}",
                session_id,
                closed_flag.load(Ordering::SeqCst)
            );

            if let Ok(mut lock) = sessions_clone.lock() {
                lock.remove(&session_id);
            }
            if !closed_flag.load(Ordering::SeqCst) {
                println!("[PTY] Emitting pty-exit-{}", session_id);
                let _ = app.emit(&format!("pty-exit-{}", session_id), ());
            }
        });

        Ok(())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let mut lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.get_mut(id) {
            session
                .writer
                .write_all(data.as_bytes())
                .map_err(|e| e.to_string())?;
            session.writer.flush().map_err(|e| e.to_string())?;
            Ok(())
        } else {
            Err(format!("Session {} not found", id))
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let mut lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.get_mut(id) {
            session
                .master
                .resize(PtySize {
                    rows: rows.max(1),
                    cols: cols.max(1),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| e.to_string())?;
            Ok(())
        } else {
            Err(format!("Session {} not found", id))
        }
    }

    pub fn close(&self, id: &str) -> Result<(), String> {
        let mut lock = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(session) = lock.remove(id) {
            session.closed_explicitly.store(true, Ordering::SeqCst);
        }
        Ok(())
    }
}

#[tauri::command]
pub fn spawn_pty(
    app: tauri::AppHandle,
    state: tauri::State<PtyManager>,
    id: String,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
) -> Result<(), String> {
    state.spawn(app, id, cols, rows, cwd)
}

#[tauri::command]
pub fn write_pty(
    pty_state: tauri::State<PtyManager>,
    ssh_state: tauri::State<crate::ssh::SshSessionManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    if ssh_state.contains(&id) {
        ssh_state.write(&id, data.as_bytes())
    } else {
        pty_state.write(&id, &data)
    }
}

#[tauri::command]
pub fn resize_pty(
    pty_state: tauri::State<PtyManager>,
    ssh_state: tauri::State<crate::ssh::SshSessionManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    if ssh_state.contains(&id) {
        ssh_state.resize(&id, cols, rows)
    } else {
        pty_state.resize(&id, cols, rows)
    }
}

#[tauri::command]
pub fn close_pty(
    pty_state: tauri::State<PtyManager>,
    ssh_state: tauri::State<crate::ssh::SshSessionManager>,
    id: String,
) -> Result<(), String> {
    if ssh_state.contains(&id) {
        ssh_state.close(&id)
    } else {
        pty_state.close(&id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_shell_stays_alive() {
        let pty_system = native_pty_system();
        let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
        let pair = pty_system.openpty(size).unwrap();
        let mut cmd = CommandBuilder::new("/bin/zsh");
        cmd.arg("-l");
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let writer = pair.master.take_writer().unwrap();

        let session = PtySession {
            master: pair.master,
            writer,
            _child: child,
            closed_explicitly: Arc::new(AtomicBool::new(false)),
        };

        let handle = std::thread::spawn(move || {
            let mut buf = [0u8; 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        println!("EOF reached!");
                        return true;
                    }
                    Ok(n) => {
                        println!("Read {} bytes", n);
                    }
                    Err(e) => {
                        println!("Err: {:?}", e);
                        return true;
                    }
                }
            }
        });

        std::thread::sleep(std::time::Duration::from_secs(2));
        println!("Checking if reader thread is still running...");
        assert!(!handle.is_finished(), "Shell should NOT have exited within 2 seconds!");
        drop(session);
    }
}
