use std::time::Duration;
use russh::client::Msg;
use russh::{Channel, ChannelMsg};
use tokio::time::timeout;

/// Mapping from detected keywords to canonical OS identifiers
const OS_MAP: &[(&str, &str)] = &[
    ("ubuntu", "ubuntu"),
    ("debian", "debian"),
    ("centos", "centos"),
    ("darwin", "osx"),
    ("osx", "osx"),
    ("macos", "osx"),
    ("arch", "arch"),
    ("fedora", "fedora"),
    ("redhat", "redhat"),
    ("red hat", "redhat"),
    ("rhel", "redhat"),
    ("rocky", "rocky"),
    ("almalinux", "alma"),
    ("alma", "alma"),
    ("alpine", "alpine"),
    ("amazon", "amazon"),
    ("amzn", "amazon"),
    ("raspbian", "raspbian"),
    ("raspberry", "raspbian"),
    ("suse", "suse"),
    ("opensuse", "suse"),
    ("gentoo", "gentoo"),
    ("mageia", "mageia"),
    ("freebsd", "freebsd"),
    ("openbsd", "openbsd"),
    ("netbsd", "netbsd"),
    ("android", "android"),
    ("windows", "windows"),
    ("win", "windows"),
    ("msys_nt", "windows"),
    ("mingw", "windows"),
    ("cygwin", "windows"),
    ("mikrotik", "routeros"),
    ("routeros", "routeros"),
    ("cisco", "cisco"),
    ("linux", "linux"),
];

const POSIX_PROBE_SCRIPT: &str = r#"HISTFILE=;
SA_OS_TYPE="Linux"
REAL_OS_NAME=`uname`
if [ "$REAL_OS_NAME" != "$SA_OS_TYPE" ] ;
then
echo `uname`
else
DISTRIB_ID="`cat /etc/*release`"
echo $DISTRIB_ID;
fi;
exit;
"#;

const FISH_PROBE_SCRIPT: &str = r#"if set name (uname) = "Linux"
    cat /etc/*release
else
    uname
end
"#;

const ROUTEROS_PROBE_SCRIPT: &str = ":put [/system resource get platform]\n";

/// Method 1: Zero-Execution banner detection from SSH software identification string
pub fn detect_from_banner(server_id: &str) -> Option<&'static str> {
    let lower = server_id.to_lowercase();
    if lower.contains("cisco") {
        Some("cisco")
    } else if lower.contains("open_ssh_for_windows")
        || lower.contains("openssh_for_windows")
        || lower.contains("msys_nt")
        || lower.contains("windows")
    {
        Some("windows")
    } else if lower.contains("routeros") || lower.contains("mikrotik") {
        Some("routeros")
    } else {
        None
    }
}

/// Helper to execute a non-interactive command on an SSH channel and collect output
async fn run_channel_exec(
    mut channel: Channel<Msg>,
    command: &str,
    timeout_duration: Duration,
) -> Result<(u32, String), String> {
    channel
        .exec(true, command)
        .await
        .map_err(|e| format!("Failed to exec on channel: {}", e))?;

    let read_future = async {
        let mut output = String::new();
        let mut exit_code: u32 = 0;

        loop {
            match channel.wait().await {
                Some(ChannelMsg::Data { ref data }) => {
                    output.push_str(&String::from_utf8_lossy(data));
                }
                Some(ChannelMsg::ExtendedData { ref data, .. }) => {
                    output.push_str(&String::from_utf8_lossy(data));
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => {
                    exit_code = exit_status;
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                    break;
                }
                _ => {}
            }
        }
        (exit_code, output)
    };

    timeout(timeout_duration, read_future)
        .await
        .map_err(|_| "Command execution timed out".to_string())
}

/// Parse raw probe output to a canonical OS identifier
pub fn parse_os(raw_output: &str) -> Option<&'static str> {
    let trimmed = raw_output.trim();
    if trimmed.is_empty() {
        return None;
    }

    let lower = trimmed.to_lowercase();

    // 1. Direct exact or prefix match against OS_MAP (e.g., uname returned "Darwin" -> "osx")
    for &(key, canonical) in OS_MAP {
        if lower == key || lower.starts_with(key) {
            return Some(canonical);
        }
    }

    // 2. Windows / MinGW / MSYS check
    if lower.contains("msys_nt") || lower.contains("mingw") || lower.contains("windows") {
        return Some("windows");
    }

    // 3. Parse key-value tokens from /etc/*release (NAME="...", ID=..., etc.)
    // We inspect each line and each word
    for line in trimmed.lines() {
        let clean_line = line.trim();
        if clean_line.is_empty() {
            continue;
        }

        let parts: Vec<&str> = clean_line.splitn(2, '=').collect();
        if parts.len() == 2 {
            let key = parts[0].trim().to_uppercase();
            let val = parts[1].trim().trim_matches('"').trim_matches('\'').to_lowercase();

            if key == "ID" || key == "ID_LIKE" || key == "NAME" {
                for &(os_key, canonical) in OS_MAP {
                    if val == os_key || val.contains(os_key) {
                        return Some(canonical);
                    }
                }
            }
        }
    }

    // 4. Fallback search: check if any OS key appears as a substring in the output
    for &(key, canonical) in OS_MAP {
        if key == "linux" || key == "win" {
            continue; // Skip generic ones in loose substring search
        }
        if lower.contains(key) {
            return Some(canonical);
        }
    }

    // 5. Generic Linux fallback if output mentions Linux
    if lower.contains("linux") {
        return Some("linux");
    }

    None
}

/// Method 2: Active remote shell probe over a non-interactive SSH channel
pub async fn detect_os_via_exec(
    session: &russh::client::Handle<crate::ssh::ClientHandler>,
) -> Option<String> {
    let timeout_dur = Duration::from_secs(5);

    // Step A: Remote shell detector ("echo $SHELL")
    let shell_channel = session.channel_open_session().await.ok()?;
    let (shell_exit, shell_output) = run_channel_exec(shell_channel, "echo $SHELL", timeout_dur).await.ok()?;

    let (script, _is_routeros) = if shell_exit == 127 {
        // Command not found: non-POSIX shell (MikroTik RouterOS)
        (ROUTEROS_PROBE_SCRIPT, true)
    } else {
        let raw_shell = shell_output.trim();
        let shell_name = raw_shell.rsplit('/').next().unwrap_or("").to_lowercase();

        // Check if /bin/sh symlinks to fish
        let final_shell = if shell_name == "sh" {
            if let Ok(sym_channel) = session.channel_open_session().await {
                if let Ok((0, target)) = run_channel_exec(sym_channel, &format!("readlink -f {}", raw_shell), timeout_dur).await {
                    target.trim().rsplit('/').next().unwrap_or("sh").to_lowercase()
                } else {
                    shell_name
                }
            } else {
                shell_name
            }
        } else {
            shell_name
        };

        if final_shell.contains("fish") {
            (FISH_PROBE_SCRIPT, false)
        } else {
            (POSIX_PROBE_SCRIPT, false)
        }
    };

    // Step B: Execute silent probe script
    let probe_channel = session.channel_open_session().await.ok()?;
    let (_code, probe_output) = run_channel_exec(probe_channel, script, timeout_dur).await.ok()?;

    // Step C: Parse output
    parse_os(&probe_output).map(|s| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_from_banner() {
        assert_eq!(detect_from_banner("SSH-2.0-Cisco-1.25"), Some("cisco"));
        assert_eq!(detect_from_banner("SSH-2.0-OpenSSH_for_Windows_8.1"), Some("windows"));
        assert_eq!(detect_from_banner("SSH-2.0-ROUTEROS_7.2"), Some("routeros"));
        assert_eq!(detect_from_banner("SSH-2.0-MikroTik_v6"), Some("routeros"));
        assert_eq!(detect_from_banner("SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.1"), None);
    }

    #[test]
    fn test_parse_os_direct() {
        assert_eq!(parse_os("Darwin\n"), Some("osx"));
        assert_eq!(parse_os("FreeBSD\n"), Some("freebsd"));
        assert_eq!(parse_os("OpenBSD\n"), Some("openbsd"));
        assert_eq!(parse_os("Linux\n"), Some("linux"));
    }

    #[test]
    fn test_parse_os_release_files() {
        let ubuntu_release = r#"
DISTRIB_ID=Ubuntu
DISTRIB_RELEASE=22.04
DISTRIB_CODENAME=jammy
DISTRIB_DESCRIPTION="Ubuntu 22.04.3 LTS"
PRETTY_NAME="Ubuntu 22.04.3 LTS"
NAME="Ubuntu"
VERSION_ID="22.04"
VERSION="22.04.3 LTS (Jammy Jellyfish)"
ID=ubuntu
ID_LIKE=debian
"#;
        assert_eq!(parse_os(ubuntu_release), Some("ubuntu"));

        let debian_release = r#"
PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"
NAME="Debian GNU/Linux"
VERSION_ID="12"
VERSION="12 (bookworm)"
ID=debian
"#;
        assert_eq!(parse_os(debian_release), Some("debian"));

        let arch_release = r#"
NAME="Arch Linux"
PRETTY_NAME="Arch Linux"
ID=arch
BUILD_ID=rolling
"#;
        assert_eq!(parse_os(arch_release), Some("arch"));

        let centos_release = r#"
NAME="CentOS Linux"
VERSION="8"
ID="centos"
ID_LIKE="rhel fedora"
"#;
        assert_eq!(parse_os(centos_release), Some("centos"));

        let rocky_release = r#"
NAME="Rocky Linux"
VERSION="9.2 (Blue Onyx)"
ID="rocky"
ID_LIKE="rhel centos fedora"
"#;
        assert_eq!(parse_os(rocky_release), Some("rocky"));

        let alma_release = r#"
NAME="AlmaLinux"
VERSION="9.2 (Turquoise Kodkod)"
ID="almalinux"
ID_LIKE="rhel centos fedora"
"#;
        assert_eq!(parse_os(alma_release), Some("alma"));

        let alpine_release = r#"
NAME="Alpine Linux"
ID=alpine
VERSION_ID=3.18.3
PRETTY_NAME="Alpine Linux v3.18"
"#;
        assert_eq!(parse_os(alpine_release), Some("alpine"));

        let amazon_release = r#"
NAME="Amazon Linux"
VERSION="2023"
ID="amzn"
ID_LIKE="fedora"
"#;
        assert_eq!(parse_os(amazon_release), Some("amazon"));

        let suse_release = r#"
NAME="openSUSE Leap"
VERSION="15.5"
ID="opensuse-leap"
ID_LIKE="suse opensuse"
"#;
        assert_eq!(parse_os(suse_release), Some("suse"));
    }

    #[test]
    fn test_parse_os_windows_and_routeros() {
        assert_eq!(parse_os("MSYS_NT-10.0-22621"), Some("windows"));
        assert_eq!(parse_os("MINGW64_NT-10.0-19045"), Some("windows"));
        assert_eq!(parse_os("MikroTik RouterOS x86"), Some("routeros"));
    }
}
