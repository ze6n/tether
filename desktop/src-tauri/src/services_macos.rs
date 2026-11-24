#![cfg(target_os = "macos")]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use objc2::declare::ClassBuilder;
use objc2::runtime::{AnyClass, AnyObject, Sel};
use objc2::{class, msg_send, sel};
use objc2_foundation::ns_string;

static INITIAL_FOLDER: Mutex<Option<String>> = Mutex::new(None);
static APP_HANDLE: Mutex<Option<AppHandle>> = Mutex::new(None);
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);

extern "C" {
    fn NSUpdateDynamicServices();
}

extern "C" fn open_tab_method(
    _this: *mut AnyObject,
    _cmd: Sel,
    pboard: *mut AnyObject,
    _user_data: *mut AnyObject,
    _error: *mut *mut AnyObject,
) {
    if pboard.is_null() {
        return;
    }

    unsafe {
        let mut resolved_path: Option<String> = None;

        // 1. Try NSURL from pasteboard directly
        let ns_url: *mut AnyObject = msg_send![class!(NSURL), URLFromPasteboard: pboard];
        if !ns_url.is_null() {
            let path_ns: *mut AnyObject = msg_send![ns_url, path];
            if !path_ns.is_null() {
                let utf8: *const std::os::raw::c_char = msg_send![path_ns, UTF8String];
                if !utf8.is_null() {
                    if let Ok(s) = std::ffi::CStr::from_ptr(utf8).to_str() {
                        if !s.is_empty() {
                            resolved_path = Some(s.to_string());
                        }
                    }
                }
            }
        }

        // 2. Try NSFilenamesPboardType (returns an NSArray of path strings)
        if resolved_path.is_none() {
            let filenames_type = ns_string!("NSFilenamesPboardType");
            let file_list: *mut AnyObject = msg_send![pboard, propertyListForType: filenames_type];
            if !file_list.is_null() {
                let count: usize = msg_send![file_list, count];
                if count > 0 {
                    let first_item: *mut AnyObject = msg_send![file_list, objectAtIndex: 0usize];
                    if !first_item.is_null() {
                        let utf8: *const std::os::raw::c_char = msg_send![first_item, UTF8String];
                        if !utf8.is_null() {
                            if let Ok(s) = std::ffi::CStr::from_ptr(utf8).to_str() {
                                resolved_path = Some(s.to_string());
                            }
                        }
                    }
                }
            }
        }

        // 3. Try NSPasteboardTypeFileURL / NSURL if not found via filenames
        if resolved_path.is_none() {
            let file_url_type = ns_string!("public.file-url");
            let url_str: *mut AnyObject = msg_send![pboard, stringForType: file_url_type];
            if !url_str.is_null() {
                let ns_url: *mut AnyObject = msg_send![class!(NSURL), URLWithString: url_str];
                if !ns_url.is_null() {
                    let path_ns: *mut AnyObject = msg_send![ns_url, path];
                    if !path_ns.is_null() {
                        let utf8: *const std::os::raw::c_char = msg_send![path_ns, UTF8String];
                        if !utf8.is_null() {
                            if let Ok(s) = std::ffi::CStr::from_ptr(utf8).to_str() {
                                resolved_path = Some(s.to_string());
                            }
                        }
                    }
                }
            }
        }

        // 4. Fallback: string for plain text (in case path string was passed directly)
        if resolved_path.is_none() {
            let str_type = ns_string!("public.plain-text");
            let plain_str: *mut AnyObject = msg_send![pboard, stringForType: str_type];
            if !plain_str.is_null() {
                let utf8: *const std::os::raw::c_char = msg_send![plain_str, UTF8String];
                if !utf8.is_null() {
                    if let Ok(s) = std::ffi::CStr::from_ptr(utf8).to_str() {
                        let trimmed = s.trim().trim_start_matches("file://");
                        if std::path::Path::new(trimmed).exists() {
                            resolved_path = Some(trimmed.to_string());
                        }
                    }
                }
            }
        }

        if let Some(folder_path) = resolved_path {
            let path_obj = std::path::Path::new(&folder_path);
            let target_dir = if path_obj.is_file() {
                path_obj
                    .parent()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or(folder_path)
            } else {
                folder_path
            };

            println!("[macOS Service] openTab received path: {}", target_dir);

            // Bring app to focus
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let _: () = msg_send![ns_app, activateIgnoringOtherApps: true];

            if let Ok(app_lock) = APP_HANDLE.lock() {
                if let Some(ref app) = *app_lock {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            }

            if FRONTEND_READY.load(Ordering::SeqCst) {
                if let Ok(app_lock) = APP_HANDLE.lock() {
                    if let Some(ref app) = *app_lock {
                        let _ = app.emit("open-folder-tab", &target_dir);
                    }
                }
            } else if let Ok(mut lock) = INITIAL_FOLDER.lock() {
                *lock = Some(target_dir);
            }
        }
    }
}

pub fn init_services_provider(app: &AppHandle) {
    if let Ok(mut lock) = APP_HANDLE.lock() {
        *lock = Some(app.clone());
    }

    let class_name = c"TetherServicesProvider";
    let cls: *const AnyClass = if let Some(existing) = AnyClass::get(class_name) {
        existing
    } else {
        let superclass = class!(NSObject);
        if let Some(mut builder) = ClassBuilder::new(class_name, superclass) {
            unsafe {
                builder.add_method(
                    sel!(openTab:userData:error:),
                    open_tab_method as extern "C" fn(_, _, _, _, _),
                );
            }
            builder.register()
        } else {
            eprintln!("[macOS Service] Failed to create TetherServicesProvider class");
            return;
        }
    };

    unsafe {
        let provider: *mut AnyObject = msg_send![cls, new];
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![ns_app, setServicesProvider: provider];
        NSUpdateDynamicServices();
        println!("[macOS Service] Successfully registered services provider");
    }
}

pub fn get_pending_initial_folder() -> Option<String> {
    FRONTEND_READY.store(true, Ordering::SeqCst);
    INITIAL_FOLDER.lock().ok().and_then(|mut lock| lock.take())
}
