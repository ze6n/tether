#[cfg(target_os = "windows")]
use winreg::enums::*;
#[cfg(target_os = "windows")]
use winreg::RegKey;

#[cfg(target_os = "windows")]
const MENU_TITLE: &str = "Open in Tether Tab";

#[cfg(target_os = "windows")]
const SUBKEYS: &[&str] = &[
    "Software\\Classes\\Directory\\shell\\Tether",
    "Software\\Classes\\Directory\\Background\\shell\\Tether",
    "Software\\Classes\\Drive\\shell\\Tether",
];

#[cfg(target_os = "windows")]
fn expected_command_string() -> Result<String, String> {
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_path = current_exe.to_str().ok_or("Invalid executable path")?;
    Ok(format!("\"{}\" \"%V\"", exe_path))
}

#[cfg(target_os = "windows")]
pub fn register_windows_context_menu() -> Result<(), String> {
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_path = current_exe.to_str().ok_or("Invalid executable path")?;
    let command_str = format!("\"{}\" \"%V\"", exe_path);

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    for subkey in SUBKEYS {
        let (key, _) = hkcu.create_subkey(subkey).map_err(|e| e.to_string())?;
        key.set_value("", &MENU_TITLE).map_err(|e| e.to_string())?;
        key.set_value("Icon", &exe_path).map_err(|e| e.to_string())?;

        let (cmd_key, _) = key.create_subkey("command").map_err(|e| e.to_string())?;
        cmd_key.set_value("", &command_str).map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[cfg(target_os = "windows")]
pub fn register_app_paths() -> Result<(), String> {
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_path = current_exe.to_str().ok_or("Invalid executable path")?;
    let exe_name = current_exe
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid executable path")?;
    let subkey = format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{exe_name}"
    );

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu.create_subkey(&subkey).map_err(|e| e.to_string())?;
    key.set_value("", &exe_path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_windows_context_menu_registered() -> bool {
    let Ok(expected_cmd) = expected_command_string() else {
        return false;
    };
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for subkey in SUBKEYS {
        let Ok(key) = hkcu.open_subkey(subkey) else {
            return false;
        };
        let Ok(cmd_key) = key.open_subkey("command") else {
            return false;
        };
        let Ok(current_cmd): Result<String, _> = cmd_key.get_value("") else {
            return false;
        };
        if current_cmd != expected_cmd {
            return false;
        }
    }
    true
}
