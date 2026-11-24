use std::collections::HashSet;
use tauri::State;

use crate::ssh::{ClientHandler, SshSessionManager};

/// Parses raw shell history content from bash, zsh, fish, or ash into clean command strings.
/// Returns results in reverse chronological order (newest first) and deduplicated.
pub fn parse_shell_history(raw: &str) -> Vec<String> {
    let mut commands = Vec::new();
    let mut current_multiline: Option<String> = None;

    for line in raw.lines() {
        let trimmed_line = line.trim();
        if trimmed_line.is_empty() {
            continue;
        }

        // Handle multiline continuation from previous line
        if let Some(ref mut multiline) = current_multiline {
            multiline.push('\n');
            if let Some(stripped) = line.strip_suffix('\\') {
                multiline.push_str(stripped);
            } else {
                multiline.push_str(line);
                let cmd = multiline.trim().to_string();
                if !cmd.is_empty() {
                    commands.push(cmd);
                }
                current_multiline = None;
            }
            continue;
        }

        // Filter out bash timestamp comments (#1732219467)
        if trimmed_line.starts_with('#') {
            let after_hash = &trimmed_line[1..];
            if !after_hash.is_empty() && after_hash.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
        }

        // Filter out fish metadata fields (e.g. "when: 1732219467", "paths: ...")
        if trimmed_line.starts_with("when:") || trimmed_line.starts_with("paths:") {
            continue;
        }

        // Handle fish history format: "- cmd: <command>"
        let candidate = if let Some(stripped) = trimmed_line.strip_prefix("- cmd:") {
            stripped.trim()
        } else if trimmed_line.starts_with(": ") {
            // Handle zsh extended history format: ": 1732219467:0;<command>"
            if let Some(semicolon_idx) = trimmed_line.find(';') {
                let meta = &trimmed_line[2..semicolon_idx];
                if meta.chars().all(|c| c.is_ascii_digit() || c == ':') {
                    trimmed_line[semicolon_idx + 1..].trim()
                } else {
                    trimmed_line
                }
            } else {
                trimmed_line
            }
        } else {
            trimmed_line
        };

        if candidate.is_empty() {
            continue;
        }

        // Check if line continues with trailing backslash
        if let Some(stripped) = candidate.strip_suffix('\\') {
            current_multiline = Some(stripped.to_string());
        } else {
            commands.push(candidate.to_string());
        }
    }

    if let Some(multiline) = current_multiline {
        let cmd = multiline.trim().to_string();
        if !cmd.is_empty() {
            commands.push(cmd);
        }
    }

    // Reverse to place newest commands first
    commands.reverse();

    // Deduplicate: preserve only the newest occurrence of each command, up to 1000 items
    let mut seen = HashSet::new();
    let mut deduplicated = Vec::new();
    for cmd in commands {
        if seen.insert(cmd.clone()) {
            deduplicated.push(cmd);
            if deduplicated.len() >= 1000 {
                break;
            }
        }
    }

    deduplicated
}

/// Reads shell history files directly from the local filesystem.
pub fn get_local_shell_history() -> Result<Vec<String>, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .map_err(|_| "Could not determine user home directory".to_string())?;

    let mut all_raw = String::new();

    let candidates = [
        home.join(".zsh_history"),
        home.join(".bash_history"),
        home.join(".local/share/fish/fish_history"),
        home.join(".ash_history"),
        home.join(".sh_history"),
    ];

    let mut found_any = false;
    for path in &candidates {
        if path.exists() {
            if let Ok(bytes) = std::fs::read(path) {
                let content = String::from_utf8_lossy(&bytes);
                all_raw.push_str(&content);
                all_raw.push('\n');
                found_any = true;
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let ps_history = std::path::PathBuf::from(appdata)
                .join("Microsoft\\Windows\\PowerShell\\PSReadLine\\ConsoleHost_history.txt");
            if ps_history.exists() {
                if let Ok(bytes) = std::fs::read(&ps_history) {
                    let content = String::from_utf8_lossy(&bytes);
                    all_raw.push_str(&content);
                    all_raw.push('\n');
                    found_any = true;
                }
            }
        }
    }

    if !found_any {
        return Ok(Vec::new());
    }

    Ok(parse_shell_history(&all_raw))
}

/// Reads shell history from a remote host over an authenticated SSH session.
pub async fn get_remote_shell_history(
    handle: &russh::client::Handle<ClientHandler>,
) -> Result<Vec<String>, String> {
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Failed to open SSH channel for history: {}", e))?;

    let cmd = "tail -n 1000 ~/.zsh_history ~/.bash_history ~/.ash_history ~/.sh_history 2>/dev/null || cat ~/.bash_history 2>/dev/null";

    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("Failed to exec history command: {}", e))?;

    let timeout_duration = std::time::Duration::from_secs(4);
    let read_future = async {
        let mut output = String::new();
        loop {
            match channel.wait().await {
                Some(russh::ChannelMsg::Data { ref data }) => {
                    output.push_str(&String::from_utf8_lossy(data));
                }
                Some(russh::ChannelMsg::ExtendedData { ref data, .. }) => {
                    output.push_str(&String::from_utf8_lossy(data));
                }
                Some(russh::ChannelMsg::Eof) | Some(russh::ChannelMsg::Close) | None => {
                    break;
                }
                _ => {}
            }
        }
        output
    };

    let raw_output = tokio::time::timeout(timeout_duration, read_future)
        .await
        .map_err(|_| "Timed out waiting for remote history output".to_string())?;

    Ok(parse_shell_history(&raw_output))
}

#[tauri::command]
pub async fn get_terminal_history(
    ssh_manager: State<'_, SshSessionManager>,
    tab_id: String,
    host_id: Option<String>,
) -> Result<Vec<String>, String> {
    if host_id.is_some() || ssh_manager.contains(&tab_id) {
        let mut handle = ssh_manager.get_handle(&tab_id);
        if handle.is_none() && host_id.is_some() {
            let start = std::time::Instant::now();
            let timeout = std::time::Duration::from_secs(5);
            while handle.is_none() && start.elapsed() < timeout {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                handle = ssh_manager.get_handle(&tab_id);
            }
        }

        if let Some(handle) = handle {
            get_remote_shell_history(&handle).await
        } else {
            Ok(Vec::new())
        }
    } else {
        get_local_shell_history()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_plain_history() {
        let raw = "git status\ncargo check\nbun run build\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["bun run build", "cargo check", "git status"]);
    }

    #[test]
    fn test_parse_zsh_extended_history() {
        let raw = ": 1732219467:0;git status\n: 1732219468:10;cargo check\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["cargo check", "git status"]);
    }

    #[test]
    fn test_parse_bash_timestamped_history() {
        let raw = "#1732219467\ngit status\n#1732219468\ncargo check\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["cargo check", "git status"]);
    }

    #[test]
    fn test_parse_fish_history() {
        let raw = "- cmd: git status\n  when: 1732219467\n- cmd: cargo check\n  when: 1732219468\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["cargo check", "git status"]);
    }

    #[test]
    fn test_parse_multiline_continuation() {
        let raw = "git commit \\\n-m \"first\"\nls -la\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["ls -la", "git commit \n-m \"first\""]);
    }

    #[test]
    fn test_deduplication_preserves_newest_occurrence() {
        let raw = "git status\ncargo check\ngit status\n";
        let result = parse_shell_history(raw);
        assert_eq!(result, vec!["git status", "cargo check"]);
    }
}
