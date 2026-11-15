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
pub fn unregister_windows_context_menu() -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for subkey in SUBKEYS {
        let _ = hkcu.delete_subkey_all(subkey);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_windows_context_menu_registered() -> bool {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for subkey in SUBKEYS {
        if hkcu.open_subkey(subkey).is_err() {
            return false;
        }
    }
    true
}
