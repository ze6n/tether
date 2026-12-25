pub mod fs_local;
pub mod crypto;
pub mod db;
pub mod history;
pub mod host_verification;
pub mod os_detector;
pub mod pty;
pub mod sftp;
pub mod ssh;
mod ssh_config;
mod ssh_discovery;
mod ssh_watcher;
pub mod vault;

pub mod context_menu_win;

#[cfg(target_os = "macos")]
pub mod services_macos;

static CLI_INITIAL_FOLDER: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
static CLI_FRONTEND_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn resolve_folder_arg(arg: &str) -> Option<String> {
    let trimmed = arg.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }

    #[cfg(target_os = "windows")]
    let normalized = {
        let bytes = trimmed.as_bytes();
        if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            format!("{}\\", trimmed)
        } else {
            trimmed.to_string()
        }
    };
    #[cfg(not(target_os = "windows"))]
    let normalized = trimmed.to_string();

    let path = std::path::Path::new(&normalized);
    if path.is_dir() {
        Some(normalized)
    } else if path.is_file() {
        path.parent().map(|p| p.to_string_lossy().to_string())
    } else {
        None
    }
}

fn resolve_folder_from_args<I>(args: I) -> Option<String>
where
    I: IntoIterator<Item = String>,
{
    let mut iter = args.into_iter();
    let mut expect_dir_value = false;

    while let Some(arg) = iter.next() {
        if expect_dir_value {
            expect_dir_value = false;
            if let Some(folder) = resolve_folder_arg(&arg) {
                return Some(folder);
            }
            continue;
        }

        if let Some(dir) = arg.strip_prefix("--working-directory=") {
            if let Some(folder) = resolve_folder_arg(dir) {
                return Some(folder);
            }
        } else if let Some(dir) = arg.strip_prefix("--cwd=") {
            if let Some(folder) = resolve_folder_arg(dir) {
                return Some(folder);
            }
        } else if arg == "--working-directory" || arg == "--cwd" {
            expect_dir_value = true;
        } else if arg.starts_with('-') {
            continue;
        } else if let Some(folder) = resolve_folder_arg(&arg) {
            return Some(folder);
        }
    }

    None
}

#[tauri::command]
fn get_initial_folder_tab() -> Option<String> {
    CLI_FRONTEND_READY.store(true, std::sync::atomic::Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    if let Some(folder) = services_macos::get_pending_initial_folder() {
        return Some(folder);
    }
    CLI_INITIAL_FOLDER.lock().ok().and_then(|mut lock| lock.take())
}

#[tauri::command]
fn read_clipboard() -> Result<String, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard.get_text().map_err(|e| e.to_string())
}

#[tauri::command]
fn write_clipboard(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard.set_text(text).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn set_traffic_lights_hidden(window: &tauri::WebviewWindow, hidden: bool) {
    if let Ok(ns_win) = window.ns_window() {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        let ns_win = ns_win as *const AnyObject;
        unsafe {
            // NSWindowCloseButton = 0, NSWindowMiniaturizeButton = 1, NSWindowZoomButton = 2
            for btn_id in 0..=2 {
                let btn: *mut AnyObject = msg_send![ns_win, standardWindowButton: btn_id];
                if !btn.is_null() {
                    let _: () = msg_send![btn, setHidden: hidden];
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn set_traffic_lights_alpha(window: &tauri::WebviewWindow, alpha: f64) {
    if let Ok(ns_win) = window.ns_window() {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        let ns_win = ns_win as *const AnyObject;
        unsafe {
            for btn_id in 0..=2 {
                let btn: *mut AnyObject = msg_send![ns_win, standardWindowButton: btn_id];
                if !btn.is_null() {
                    let _: () = msg_send![btn, setAlphaValue: alpha];
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn is_ns_window_fullscreen(ns_win: *const objc2::runtime::AnyObject) -> bool {
    use objc2::msg_send;
    unsafe {
        let style_mask: usize = msg_send![ns_win, styleMask];
        // NSWindowStyleMaskFullScreen = 1 << 14
        (style_mask & (1 << 14)) != 0
    }
}

#[cfg(target_os = "macos")]
fn center_traffic_lights(window: &tauri::WebviewWindow) {
    if let Ok(ns_win) = window.ns_window() {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        use objc2_foundation::NSRect;
        let ns_win = ns_win as *const AnyObject;
        if is_ns_window_fullscreen(ns_win) {
            return;
        }
        unsafe {
            let close: *mut AnyObject = msg_send![ns_win, standardWindowButton: 0];
            let miniaturize: *mut AnyObject = msg_send![ns_win, standardWindowButton: 1];
            let zoom: *mut AnyObject = msg_send![ns_win, standardWindowButton: 2];

            if !close.is_null() && !miniaturize.is_null() && !zoom.is_null() {
                let superview: *mut AnyObject = msg_send![close, superview];
                if !superview.is_null() {
                    let container: *mut AnyObject = msg_send![superview, superview];
                    if !container.is_null() {
                        let win_frame: NSRect = msg_send![ns_win, frame];
                        let titlebar_height: f64 = 40.0;
                        let mut container_frame: NSRect = msg_send![container, frame];
                        let target_container_y = win_frame.size.height - titlebar_height;
                        if (container_frame.size.height - titlebar_height).abs() > 0.1 || (container_frame.origin.y - target_container_y).abs() > 0.1 {
                            container_frame.size.height = titlebar_height;
                            container_frame.origin.y = target_container_y;
                            let _: () = msg_send![container, setFrame: container_frame];
                        }

                        let mut superview_frame: NSRect = msg_send![superview, frame];
                        if (superview_frame.size.height - titlebar_height).abs() > 0.1 || superview_frame.origin.y.abs() > 0.1 {
                            superview_frame.size.height = titlebar_height;
                            superview_frame.origin.y = 0.0;
                            let _: () = msg_send![superview, setFrame: superview_frame];
                        }

                        let close_frame: NSRect = msg_send![close, frame];
                        let btn_height = close_frame.size.height;
                        let target_y = (titlebar_height - btn_height) / 2.0;

                        let buttons = [close, miniaturize, zoom];
                        let x_start = 16.0;
                        let spacing = 20.0;

                        for (i, btn) in buttons.iter().enumerate() {
                            let f: NSRect = msg_send![*btn, frame];
                            let target_x = x_start + (i as f64 * spacing);
                            if (f.origin.x - target_x).abs() > 0.1 || (f.origin.y - target_y).abs() > 0.1 {
                                let mut new_origin = f.origin;
                                new_origin.x = target_x;
                                new_origin.y = target_y;
                                let _: () = msg_send![*btn, setFrameOrigin: new_origin];
                            }
                        }
                    }
                }
            }
        }
    }
}

#[tauri::command]
fn show_traffic_lights(window: tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(ns_win) = win.ns_window() {
                let ns_win = ns_win as *const objc2::runtime::AnyObject;
                if !is_ns_window_fullscreen(ns_win) {
                    center_traffic_lights(&win);
                }
            }
            set_traffic_lights_hidden(&win, false);
            set_traffic_lights_alpha(&win, 1.0);
        });
    }
}

#[cfg(target_os = "macos")]
fn set_window_fullscreen_backdrop(window: &tauri::WebviewWindow, is_fullscreen_or_animating: bool) {
    if let Ok(ns_win) = window.ns_window() {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        let ns_win = ns_win as *const AnyObject;
        unsafe {
            let content_view: *mut AnyObject = msg_send![ns_win, contentView];
            if !content_view.is_null() {
                let effect_view: *mut AnyObject = msg_send![content_view, viewWithTag: 91376254isize];
                if !effect_view.is_null() {
                    let _: () = msg_send![effect_view, setHidden: is_fullscreen_or_animating];
                }
            }
            if is_fullscreen_or_animating {
                let black: *mut AnyObject = msg_send![objc2::class!(NSColor), blackColor];
                let _: () = msg_send![ns_win, setBackgroundColor: black];
            } else {
                let clear: *mut AnyObject = msg_send![objc2::class!(NSColor), clearColor];
                let _: () = msg_send![ns_win, setBackgroundColor: clear];
            }
            let _: () = msg_send![ns_win, invalidateShadow];
        }
    }
}

#[cfg(target_os = "macos")]
fn set_window_layer_styling(window: &tauri::WebviewWindow, is_fullscreen: bool) {
    if let Ok(ns_win) = window.ns_window() {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        let ns_win = ns_win as *const AnyObject;
        unsafe {
            let scale: f64 = msg_send![ns_win, backingScaleFactor];
            let radius: f64 = if is_fullscreen { 0.0 } else { 10.0 };
            let border_w: f64 = if is_fullscreen { 0.0 } else { 1.0 / scale.max(1.0) };

            let border_color: *mut AnyObject = msg_send![
                objc2::class!(NSColor),
                colorWithWhite: 1.0f64,
                alpha: 0.15f64
            ];
            let cg_color: *mut AnyObject = msg_send![border_color, CGColor];

            let content_view: *mut AnyObject = msg_send![ns_win, contentView];
            if !content_view.is_null() {
                let _: () = msg_send![content_view, setWantsLayer: true];
                let cv_layer: *mut AnyObject = msg_send![content_view, layer];
                if !cv_layer.is_null() {
                    let _: () = msg_send![cv_layer, setCornerRadius: radius];
                    let _: () = msg_send![cv_layer, setMasksToBounds: true];
                    let _: () = msg_send![cv_layer, setBorderWidth: border_w];
                    let _: () = msg_send![cv_layer, setBorderColor: cg_color];
                }
            }
        }
    }

    let _ = window.with_webview(move |webview| {
        unsafe {
            use objc2::msg_send;
            use objc2::runtime::AnyObject;
            let wk_webview = webview.inner() as *const AnyObject;
            let _: () = msg_send![wk_webview, setWantsLayer: true];
            let wv_layer: *mut AnyObject = msg_send![wk_webview, layer];
            if !wv_layer.is_null() {
                let ns_win: *mut AnyObject = msg_send![wk_webview, window];
                let scale: f64 = if !ns_win.is_null() {
                    msg_send![ns_win, backingScaleFactor]
                } else {
                    2.0
                };

                let radius: f64 = if is_fullscreen { 0.0 } else { 10.0 };
                let border_w: f64 = if is_fullscreen { 0.0 } else { 1.0 / scale.max(1.0) };

                let border_color: *mut AnyObject = msg_send![
                    objc2::class!(NSColor),
                    colorWithWhite: 1.0f64,
                    alpha: 0.15f64
                ];
                let cg_color: *mut AnyObject = msg_send![border_color, CGColor];

                let _: () = msg_send![wv_layer, setCornerRadius: radius];
                let _: () = msg_send![wv_layer, setMasksToBounds: true];
                let _: () = msg_send![wv_layer, setBorderWidth: border_w];
                let _: () = msg_send![wv_layer, setBorderColor: cg_color];
            }
        }
    });
}

#[cfg(target_os = "macos")]
fn setup_window_fullscreen_listeners(window: &tauri::WebviewWindow) {
    use objc2_foundation::{ns_string, NSNotificationCenter};
    use block2::RcBlock;
    use tauri::Emitter;
    use std::ptr::NonNull;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    if let Ok(ns_win) = window.ns_window() {
        use objc2::runtime::AnyObject;
        let ns_win_ptr = ns_win as *const AnyObject;
        let center = NSNotificationCenter::defaultCenter();

        let in_transition = Arc::new(AtomicBool::new(false));

        // 1. Entering fullscreen: hide buttons & make window opaque black immediately BEFORE zoom begins
        let w_enter = window.clone();
        let trans_enter = in_transition.clone();
        let block_will_enter = RcBlock::new(move |_note: NonNull<objc2_foundation::NSNotification>| {
            trans_enter.store(true, Ordering::SeqCst);
            set_traffic_lights_alpha(&w_enter, 0.0);
            set_window_fullscreen_backdrop(&w_enter, true);
            set_window_layer_styling(&w_enter, true);
        });
        unsafe {
            let _ = center.addObserverForName_object_queue_usingBlock(
                Some(ns_string!("NSWindowWillEnterFullScreenNotification")),
                Some(&*ns_win_ptr),
                None,
                &block_will_enter,
            );
        }

        // 2. Entered fullscreen: now that window is in fullscreen space, glide tabs left and enable buttons for menubar
        let w_did_enter = window.clone();
        let trans_did_enter = in_transition.clone();
        let block_did_enter = RcBlock::new(move |_note: NonNull<objc2_foundation::NSNotification>| {
            trans_did_enter.store(false, Ordering::SeqCst);
            let _ = w_did_enter.emit("fullscreen-changed", true);
            set_traffic_lights_hidden(&w_did_enter, false);
            set_traffic_lights_alpha(&w_did_enter, 1.0);
        });
        unsafe {
            let _ = center.addObserverForName_object_queue_usingBlock(
                Some(ns_string!("NSWindowDidEnterFullScreenNotification")),
                Some(&*ns_win_ptr),
                None,
                &block_did_enter,
            );
        }

        // 3. Exiting fullscreen: keep window opaque black, open tab spacer, and hide buttons so they don't flash at default position
        let w_will_exit = window.clone();
        let trans_will_exit = in_transition.clone();
        let block_will_exit = RcBlock::new(move |_note: NonNull<objc2_foundation::NSNotification>| {
            trans_will_exit.store(true, Ordering::SeqCst);
            set_window_fullscreen_backdrop(&w_will_exit, true);
            let _ = w_will_exit.emit("fullscreen-changed", false);
            set_traffic_lights_alpha(&w_will_exit, 0.0);
        });
        unsafe {
            let _ = center.addObserverForName_object_queue_usingBlock(
                Some(ns_string!("NSWindowWillExitFullScreenNotification")),
                Some(&*ns_win_ptr),
                None,
                &block_will_exit,
            );
        }

        // 4. Finished exiting fullscreen: window is back on desktop, restore desktop vibrancy, center buttons and reveal smoothly
        let w_did_exit = window.clone();
        let trans_did_exit = in_transition.clone();
        let block_did_exit = RcBlock::new(move |_note: NonNull<objc2_foundation::NSNotification>| {
            trans_did_exit.store(false, Ordering::SeqCst);
            set_window_fullscreen_backdrop(&w_did_exit, false);
            set_window_layer_styling(&w_did_exit, false);
            center_traffic_lights(&w_did_exit);
            set_traffic_lights_hidden(&w_did_exit, false);
            set_traffic_lights_alpha(&w_did_exit, 1.0);
        });
        unsafe {
            let _ = center.addObserverForName_object_queue_usingBlock(
                Some(ns_string!("NSWindowDidExitFullScreenNotification")),
                Some(&*ns_win_ptr),
                None,
                &block_did_exit,
            );
        }

        // 5. Window resized in windowed mode (skip if in fullscreen transition)
        let w_resize = window.clone();
        let trans_resize = in_transition.clone();
        let block_resize = RcBlock::new(move |_note: NonNull<objc2_foundation::NSNotification>| {
            if !trans_resize.load(Ordering::SeqCst) {
                if let Ok(ns_win) = w_resize.ns_window() {
                    let ns_win = ns_win as *const objc2::runtime::AnyObject;
                    if !is_ns_window_fullscreen(ns_win) {
                        center_traffic_lights(&w_resize);
                        set_traffic_lights_hidden(&w_resize, false);
                        set_traffic_lights_alpha(&w_resize, 1.0);
                    }
                }
            }
        }); 
        unsafe {
            let _ = center.addObserverForName_object_queue_usingBlock(
                Some(ns_string!("NSWindowDidResizeNotification")),
                Some(&*ns_win_ptr),
                None,
                &block_resize,
            );
        }
    }
} 

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        use tauri::{Emitter, Manager};
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        if let Some(folder) = resolve_folder_from_args(argv.into_iter().skip(1)) {
            let _ = app.emit("open-folder-tab", folder);
        }
    }));

    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_snap_layout::init()
                .button_id("titlebar-maximize")
                .build(),
        )
        .manage(pty::PtyManager::new())
        .manage(ssh::SshSessionManager::new())
        .manage(sftp::SftpManager::new())
        .manage(vault::VaultState(crypto::VaultKeyManager::new()))
        .manage(fs_local::FsLocalState::default())
        .manage(host_verification::HostVerificationManager::new())
        .setup(|app| {
            use tauri::Manager;

            if let Some(folder) = resolve_folder_from_args(std::env::args().skip(1)) {
                if let Ok(mut lock) = CLI_INITIAL_FOLDER.lock() {
                    *lock = Some(folder);
                }
            }

            #[cfg(target_os = "macos")]
            {
                services_macos::init_services_provider(app.handle());
            }

            #[cfg(target_os = "windows")]
            {
                if !context_menu_win::is_windows_context_menu_registered() {
                    let _ = context_menu_win::register_windows_context_menu();
                }
                let _ = context_menu_win::register_app_paths();
            }

            let db_state = db::init_db(app.handle())?;
            app.manage(db_state);
            app.manage(ssh_watcher::WatchState::default());
            ssh_watcher::start(app.handle());

            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                {
                    set_traffic_lights_hidden(&window, false);
                    set_traffic_lights_alpha(&window, 1.0);
                    center_traffic_lights(&window);

                    use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState};
                    let _ = apply_vibrancy(
                        &window,
                        NSVisualEffectMaterial::UnderWindowBackground,
                        Some(NSVisualEffectState::Active),
                        None,
                    );

                    // Configure native Cocoa NSWindow with DarkAqua appearance, transparency, and shadow
                    if let Ok(ns_win) = window.ns_window() {
                        use objc2::msg_send;
                        use objc2::runtime::AnyObject;
                        use objc2_foundation::ns_string;
                        let ns_win = ns_win as *const AnyObject;
                        unsafe {
                            let dark_appearance: *mut AnyObject = msg_send![
                                objc2::class!(NSAppearance),
                                appearanceNamed: ns_string!("NSAppearanceNameDarkAqua")
                            ];
                            let _: () = msg_send![ns_win, setAppearance: dark_appearance];

                            let content_view: *mut AnyObject = msg_send![ns_win, contentView];
                            if !content_view.is_null() {
                                let _: () = msg_send![content_view, setAppearance: dark_appearance];

                                let effect_view: *mut AnyObject = msg_send![content_view, viewWithTag: 91376254isize];
                                if !effect_view.is_null() {
                                    let _: () = msg_send![effect_view, setAppearance: dark_appearance];
                                }
                            }

                            let clear_color: *mut AnyObject = msg_send![objc2::class!(NSColor), clearColor];
                            let _: () = msg_send![ns_win, setBackgroundColor: clear_color];
                            let _: () = msg_send![ns_win, setHasShadow: true];
                            let _: () = msg_send![ns_win, invalidateShadow];
                        }
                    }

                    // Set WKWebView to DarkAqua, drawsBackground to NO, and underPageBackgroundColor to clearColor
                    let _ = window.with_webview(|webview| {
                        unsafe {
                            use objc2::msg_send;
                            use objc2::runtime::AnyObject;
                            use objc2_foundation::ns_string;
                            let wk_webview = webview.inner() as *const AnyObject;

                            let dark_appearance: *mut AnyObject = msg_send![
                                objc2::class!(NSAppearance),
                                appearanceNamed: ns_string!("NSAppearanceNameDarkAqua")
                            ];
                            let _: () = msg_send![wk_webview, setAppearance: dark_appearance];

                            let no_bool: *mut AnyObject = msg_send![objc2::class!(NSNumber), numberWithBool: false];
                            let _: () = msg_send![wk_webview, setValue: no_bool, forKey: ns_string!("drawsBackground")];

                            let clear_color: *mut AnyObject = msg_send![objc2::class!(NSColor), clearColor];
                            let _: () = msg_send![wk_webview, setUnderPageBackgroundColor: clear_color];
                        }
                    });

                    let is_fs = if let Ok(ns_win) = window.ns_window() {
                        is_ns_window_fullscreen(ns_win as *const objc2::runtime::AnyObject)
                    } else {
                        false
                    };
                    set_window_fullscreen_backdrop(&window, is_fs);
                    set_window_layer_styling(&window, is_fs);

                    setup_window_fullscreen_listeners(&window);
                }

                #[cfg(any(target_os = "windows", target_os = "linux"))]
                {
                    let _ = window.set_decorations(false);
                }

                #[cfg(target_os = "windows")]
                {
                    use window_vibrancy::apply_mica;
                    let _ = apply_mica(&window, Some(true));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_folder_tab,
            show_traffic_lights,
            read_clipboard,
            write_clipboard,
            pty::spawn_pty,
            pty::write_pty,
            pty::resize_pty,
            pty::close_pty,
            ssh::spawn_ssh_session,
            history::get_terminal_history,
            vault::get_keys,
            vault::get_key_private,
            vault::save_key,
            vault::delete_key,
            ssh_watcher::get_pending_ssh_hosts,
            ssh_watcher::review_ssh_hosts,
            vault::get_hosts,
            vault::save_host,
            vault::delete_host,
            vault::get_known_hosts,
            vault::delete_known_host,
            vault::get_sftp_connections,
            vault::save_sftp_connection,
            vault::delete_sftp_connection,
            host_verification::respond_host_verification,
            fs_local::fs_list_directory,
            fs_local::fs_create_directory,
            fs_local::fs_delete_path,
            fs_local::fs_rename,
            sftp::sftp_connect,
            sftp::sftp_disconnect,
            sftp::sftp_list_directory,
            sftp::sftp_create_directory,
            sftp::sftp_delete_path,
            sftp::sftp_rename,
            sftp::start_file_transfer,
            sftp::cancel_file_transfer
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = event {
                use tauri::{Emitter, Manager};
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        let target = if path.is_dir() {
                            Some(path)
                        } else if path.is_file() {
                            path.parent().map(|p| p.to_path_buf())
                        } else {
                            None
                        };
                        if let Some(dir) = target {
                            let dir_str = dir.to_string_lossy().to_string();
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                            if CLI_FRONTEND_READY.load(std::sync::atomic::Ordering::SeqCst) {
                                let _ = app.emit("open-folder-tab", dir_str);
                            } else if let Ok(mut lock) = CLI_INITIAL_FOLDER.lock() {
                                *lock = Some(dir_str);
                            }
                            break;
                        }
                    }
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "ios")))]
            let _ = (app, event);
        });
}
