#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod commands;
mod download;
mod instance;
mod java;
mod launch;
mod loader;
mod mirror;
mod settings;
mod system;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use tauri::Manager;

pub struct AppState {
    pub http: reqwest::Client,
    pub settings: Arc<Mutex<settings::Settings>>,
    pub tasks: Arc<Mutex<HashMap<String, Arc<download::TaskHandle>>>>,
    pub cache: Arc<Mutex<Option<download::ManifestCache>>>,
    pub accounts: Arc<Mutex<account::AccountStore>>,
    pub game: launch::GameState,
}

impl AppState {
    fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("TurfLauncher/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            http,
            settings: Arc::new(Mutex::new(settings::load())),
            tasks: Arc::new(Mutex::new(HashMap::new())),
            cache: Arc::new(Mutex::new(None)),
            accounts: Arc::new(Mutex::new(account::load())),
            game: Arc::new(Mutex::new(None)),
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_rounded_corners(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }

    if let Ok(hwnd) = window.hwnd() {
        // DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2
        let preference: i32 = 2;
        // DWMWA_BORDER_COLOR = 34, DWMWA_COLOR_NONE = 0xFFFFFFFE
        let border: u32 = 0xFFFF_FFFE;

        unsafe {
            DwmSetWindowAttribute(
                hwnd.0 as isize,
                33,
                &preference as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
            DwmSetWindowAttribute(
                hwnd.0 as isize,
                34,
                &border as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::list_versions,
            commands::probe_mirrors,
            commands::list_installed,
            commands::start_download,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::list_downloads,
            commands::clear_finished_downloads,
            commands::start_file_download,
            commands::get_settings,
            commands::save_settings,
            commands::open_game_dir,
            commands::detect_java,
            commands::start_game,
            commands::stop_game,
            commands::game_status,
            commands::open_download_window,
            commands::list_accounts,
            commands::add_offline_account,
            commands::select_account,
            commands::remove_account,
            commands::start_microsoft_login,
            commands::finish_microsoft_login,
            commands::instance_overview,
            commands::instance_resources,
            commands::set_resource_enabled,
            commands::delete_resource,
            commands::delete_instance,
            commands::open_path,
            commands::read_instance_log,
            commands::game_memory,
            commands::list_loader_versions,
            commands::install_loader,
        ])
        .setup(|app| {
            #[cfg(target_os = "windows")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    apply_rounded_corners(&window);
                }
            }

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<AppState>();
                let settings = state
                    .settings
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .clone();
                if !settings.auto_mirror {
                    return;
                }
                let probes = mirror::probe(&state.http, &settings).await;
                mirror::apply_preferred(&probes);
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Turf Launcher");
}
