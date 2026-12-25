use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::State;

#[cfg(target_os = "macos")]
use objc2::AnyThread;
#[cfg(target_os = "macos")]
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation, NSGraphicsContext, NSImage,
    NSWorkspace,
};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

#[derive(Debug, Clone, Serialize)]
pub struct LocalFileItem {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub is_hidden: bool,
    pub size: u64,
    pub modified_timestamp: Option<u64>,
    pub readonly: bool,
    pub extension: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DirectoryListing {
    pub current_path: String,
    pub parent_path: Option<String>,
    pub home_path: String,
    pub items: Vec<LocalFileItem>,
    pub icons: HashMap<String, String>,
}

/// Global Flyweight in-memory icon cache
#[derive(Debug, Clone, Default)]
pub struct IconCache {
    cache: Arc<Mutex<HashMap<String, String>>>,
}

impl IconCache {
    pub fn new() -> Self {
        Self {
            cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn get_or_create(&self, key: &str, is_dir: bool, is_app: bool) -> Option<String> {
        {
            let lock = self.cache.lock().unwrap();
            if let Some(val) = lock.get(key) {
                return Some(val.clone());
            }
        }

        #[cfg(target_os = "macos")]
        {
            let png_bytes = if is_app {
                get_macos_icon_for_path_png(key)
            } else if is_dir {
                get_macos_folder_icon_png()
            } else {
                get_macos_icon_for_type_png(key)
            };

            if let Some(bytes) = png_bytes {
                use base64::engine::general_purpose::STANDARD as BASE64;
                use base64::Engine;
                let b64 = format!("data:image/png;base64,{}", BASE64.encode(bytes));
                let mut lock = self.cache.lock().unwrap();
                lock.insert(key.to_string(), b64.clone());
                return Some(b64);
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = (is_dir, is_app);
        }

        None
    }
}

pub struct FsLocalState {
    pub icon_cache: IconCache,
}

impl Default for FsLocalState {
    fn default() -> Self {
        Self {
            icon_cache: IconCache::new(),
        }
    }
}

#[cfg(target_os = "macos")]
fn render_image_to_png_32(image: &NSImage) -> Option<Vec<u8>> {
    let target_size = NSSize::new(32.0, 32.0);

    let rep = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(),
            std::ptr::null_mut(),
            32,
            32,
            8,
            4,
            true,
            false,
            objc2_app_kit::NSCalibratedRGBColorSpace,
            0,
            32,
        )?
    };

    rep.setSize(target_size);

    let gctx = NSGraphicsContext::graphicsContextWithBitmapImageRep(&rep)?;

    gctx.saveGraphicsState();
    NSGraphicsContext::setCurrentContext(Some(&gctx));

    let dest_rect = NSRect::new(NSPoint::new(0.0, 0.0), target_size);
    let src_rect = NSRect::new(NSPoint::new(0.0, 0.0), image.size());

    image.drawInRect_fromRect_operation_fraction(
        dest_rect,
        src_rect,
        NSCompositingOperation::Copy,
        1.0,
    );

    gctx.restoreGraphicsState();

    let empty_dict = objc2_foundation::NSDictionary::new();
    let data = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &empty_dict)?
    };

    Some(data.to_vec())
}

#[cfg(target_os = "macos")]
pub fn get_macos_folder_icon_png() -> Option<Vec<u8>> {
    let workspace = NSWorkspace::sharedWorkspace();
    // /System or /Library is guaranteed to exist and returns the standard macOS folder icon
    let path_str = NSString::from_str("/System");
    let img = workspace.iconForFile(&path_str);
    render_image_to_png_32(&img)
}

#[cfg(target_os = "macos")]
pub fn get_macos_icon_for_type_png(extension: &str) -> Option<Vec<u8>> {
    let workspace = NSWorkspace::sharedWorkspace();
    let ext_str = NSString::from_str(extension);
    #[allow(deprecated)]
    let img = workspace.iconForFileType(&ext_str);
    render_image_to_png_32(&img)
}

#[cfg(target_os = "macos")]
pub fn get_macos_icon_for_path_png(path: &str) -> Option<Vec<u8>> {
    let workspace = NSWorkspace::sharedWorkspace();
    let path_str = NSString::from_str(path);
    let img = workspace.iconForFile(&path_str);
    render_image_to_png_32(&img)
}

fn determine_kind(name: &str, is_dir: bool, ext: Option<&str>) -> String {
    if is_dir {
        if ext == Some("app") {
            return "Application".to_string();
        }
        return "Folder".to_string();
    }

    match ext {
        Some("rs") => "Rust Source File".to_string(),
        Some("ts") | Some("tsx") => "TypeScript Source".to_string(),
        Some("js") | Some("jsx") => "JavaScript Source".to_string(),
        Some("json") => "JSON File".to_string(),
        Some("toml") => "TOML Configuration".to_string(),
        Some("yaml") | Some("yml") => "YAML Configuration".to_string(),
        Some("md") => "Markdown Document".to_string(),
        Some("txt") => "Plain Text Document".to_string(),
        Some("pdf") => "PDF Document".to_string(),
        Some("png") | Some("jpg") | Some("jpeg") | Some("gif") | Some("webp") => "Image".to_string(),
        Some("mp4") | Some("mov") | Some("mkv") => "Video".to_string(),
        Some("mp3") | Some("wav") | Some("flac") => "Audio".to_string(),
        Some("zip") | Some("tar") | Some("gz") | Some("7z") => "Archive".to_string(),
        Some("sh") | Some("zsh") | Some("bash") => "Shell Script".to_string(),
        Some(e) => format!("{} File", e.to_uppercase()),
        None => {
            if name.starts_with('.') {
                "Configuration File".to_string()
            } else {
                "Document".to_string()
            }
        }
    }
}

#[tauri::command]
pub async fn fs_list_directory(
    path: Option<String>,
    show_hidden: Option<bool>,
    state: State<'_, FsLocalState>,
) -> Result<DirectoryListing, String> {
    let show_hidden = show_hidden.unwrap_or(false);
    let icon_cache = state.icon_cache.clone();

    tokio::task::spawn_blocking(move || {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .ok()
            .map(PathBuf::from)
            .ok_or_else(|| "Could not locate home directory".to_string())?;

        let target_path = match path {
            Some(ref p) if !p.trim().is_empty() => {
                if p.starts_with("~/") || p == "~" {
                    home.join(p.strip_prefix("~/").unwrap_or(""))
                } else {
                    PathBuf::from(p)
                }
            }
            _ => home.clone(),
        };

        if !target_path.exists() {
            return Err(format!("Path does not exist: {}", target_path.display()));
        }

        let canonical = target_path
            .canonicalize()
            .unwrap_or_else(|_| target_path.clone());

        let parent_path = canonical
            .parent()
            .map(|p| p.to_string_lossy().to_string());

        let read_dir = fs::read_dir(&canonical)
            .map_err(|e| format!("Cannot read directory {}: {}", canonical.display(), e))?;

        let mut items = Vec::new();

        for entry_res in read_dir {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => continue,
            };

            let file_name = entry.file_name().to_string_lossy().to_string();
            let is_hidden = file_name.starts_with('.');

            if !show_hidden && is_hidden {
                continue;
            }

            // Read file type directly from directory entry (d_type on Unix / macOS)
            // without issuing extra stat() syscalls
            let file_type = entry.file_type().ok();
            let is_symlink = file_type.as_ref().map(|ft| ft.is_symlink()).unwrap_or(false);
            let is_dir = file_type.as_ref().map(|ft| ft.is_dir()).unwrap_or(false);

            // Query symlink_metadata only for size and timestamps (does not follow symlinks)
            let metadata = entry.path().symlink_metadata().ok();
            let size = metadata.as_ref().map(|m| m.len()).unwrap_or(0);
            let readonly = metadata
                .as_ref()
                .map(|m| m.permissions().readonly())
                .unwrap_or(false);

            let modified_timestamp = metadata.and_then(|m| {
                m.modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs()))
            });

            let path_buf = entry.path();
            let extension = if is_dir {
                if path_buf.extension().and_then(|s| s.to_str()) == Some("app") {
                    Some("app".to_string())
                } else {
                    None
                }
            } else {
                path_buf
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(|s| s.to_string())
            };

            let kind = determine_kind(&file_name, is_dir, extension.as_deref());

            items.push(LocalFileItem {
                name: file_name,
                path: path_buf.to_string_lossy().to_string(),
                is_dir,
                is_symlink,
                is_hidden,
                size,
                modified_timestamp,
                readonly,
                extension,
                kind,
            });
        }

        // Collect unique icons needed for this listing (Flyweight pattern)
        let mut needed_keys: Vec<(String, bool, bool)> = Vec::new();
        let mut seen_keys = std::collections::HashSet::new();

        for item in &items {
            let is_app = item.extension.as_deref() == Some("app");
            let key = if is_app {
                item.path.clone()
            } else if item.is_dir {
                "folder".to_string()
            } else if let Some(ref ext) = item.extension {
                ext.to_lowercase()
            } else {
                "default".to_string()
            };

            if seen_keys.insert(key.clone()) {
                needed_keys.push((key, item.is_dir, is_app));
            }
        }

        let mut icons = HashMap::new();
        for (key, is_dir, is_app) in needed_keys {
            if let Some(b64) = icon_cache.get_or_create(&key, is_dir, is_app) {
                icons.insert(key, b64);
            }
        }

        Ok(DirectoryListing {
            current_path: canonical.to_string_lossy().to_string(),
            parent_path,
            home_path: home.to_string_lossy().to_string(),
            items,
            icons,
        })
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
pub async fn fs_create_directory(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let path_buf = PathBuf::from(&path);
        if path_buf.exists() {
            return Err("Folder already exists".to_string());
        }
        std::fs::create_dir(&path_buf)
            .map_err(|e| format!("Failed to create directory: {}", e))
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
pub async fn fs_delete_path(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let path_buf = PathBuf::from(&path);
        if !path_buf.exists() {
            return Err("Target path does not exist".to_string());
        }
        if path_buf.is_dir() {
            std::fs::remove_dir_all(&path_buf)
                .map_err(|e| format!("Failed to delete directory: {}", e))
        } else {
            std::fs::remove_file(&path_buf)
                .map_err(|e| format!("Failed to delete file: {}", e))
        }
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
pub async fn fs_rename(old_path: String, new_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let old_p = PathBuf::from(&old_path);
        let new_p = PathBuf::from(&new_path);
        if !old_p.exists() {
            return Err("Original path does not exist".to_string());
        }
        if new_p.exists() {
            return Err("An item with the new name already exists".to_string());
        }
        std::fs::rename(&old_p, &new_p)
            .map_err(|e| format!("Failed to rename item: {}", e))
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_icon_cache_and_macos_icons() {
        let cache = IconCache::new();

        // Test Folder icon
        let folder_icon = cache.get_or_create("folder", true, false);
        #[cfg(target_os = "macos")]
        {
            assert!(folder_icon.is_some(), "Folder icon should be generated on macOS");
            let b64 = folder_icon.unwrap();
            assert!(b64.starts_with("data:image/png;base64,"));
            // Flyweight test: cache should return exact same base64 instantly
            let cached_folder = cache.get_or_create("folder", true, false);
            assert_eq!(cached_folder, Some(b64));
        }

        // Test File extension icon
        let rs_icon = cache.get_or_create("rs", false, false);
        #[cfg(target_os = "macos")]
        {
            assert!(rs_icon.is_some(), "rs icon should be generated on macOS");
            let b64 = rs_icon.unwrap();
            assert!(b64.starts_with("data:image/png;base64,"));
        }
    }
}
