#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod analysis;
mod commands;
mod curseforge;
mod download;
mod instance;
mod java;
mod launch;
mod loader;
mod mcmod;
mod mirror;
mod modpack;
mod preflight;
mod settings;
mod system;
mod translate;
mod update;
mod version;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use tauri::Manager;

#[cfg(target_os = "windows")]
fn registry_proxy() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
        .ok()?;
    let server: String = key.get_value("ProxyServer").ok()?;
    // ProxyServer 可能是 "127.0.0.1:7897"，也可能是 "http=...;https=..." 这种分协议写法。
    let host = server
        .split(';')
        .find_map(|part| part.strip_prefix("http="))
        .unwrap_or_else(|| server.as_str());
    normalize_proxy(host)
}

#[cfg(not(target_os = "windows"))]
fn registry_proxy() -> Option<String> {
    None
}

/// 统一成 `http://host:port`，非 http(s) 协议或格式不对时返回 None。
fn normalize_proxy(value: &str) -> Option<String> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("socks") {
        return None;
    }
    let host = text
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let addr: std::net::SocketAddr = host.parse().ok()?;
    Some(format!("http://{}", addr))
}

/// 探测端口是不是真的在监听。代理软件关闭后注册表仍可能留着地址，
/// 端口不通时必须回退直连，否则所有请求都会失败。
fn probe_proxy(proxy: &str) -> bool {
    let host = proxy
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    let Ok(addr) = host.parse::<std::net::SocketAddr>() else {
        return false;
    };
    std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

/// 自动模式：环境变量 > 注册表地址 > 常见本地代理端口。
/// 只按 HTTP 代理探测，SOCKS 端口（1080/1086）不参与，避免协议不匹配。
fn auto_proxy() -> Option<String> {
    let mut candidates: Vec<String> = Vec::new();

    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(value) = std::env::var(key) {
            if let Some(proxy) = normalize_proxy(&value) {
                candidates.push(proxy);
            }
        }
    }

    if let Some(proxy) = registry_proxy() {
        candidates.push(proxy);
    }

    // Clash / Clash Verge / v2rayN / Shadowsocks 的常见 HTTP 混合端口。
    for port in [7897, 7890, 10809, 10808, 8889, 2080] {
        candidates.push(format!("http://127.0.0.1:{port}"));
    }

    candidates.sort();
    candidates.dedup();
    candidates
        .into_iter()
        .find(|candidate| probe_proxy(candidate))
}

fn resolve_proxy(settings: &settings::Settings) -> Option<String> {
    match settings.proxy_mode.as_str() {
        "direct" => None,
        "manual" => normalize_proxy(&settings.proxy_url),
        _ => auto_proxy(),
    }
}

/// 国内直连更快的域名不进代理，避免开着全局代理反而拖慢下载。
/// 加载器元数据与 maven 也列在这里：本地代理若只转发 HTTP、HTTPS 一律失败，
/// 这些源会表现为"没有可用的加载器版本"，而直连是通的。
const NO_PROXY: &str =
    "localhost,127.0.0.1,::1,.mcmod.cn,.bangbang93.com,.mojang.com,.minecraft.net,\
.minecraftforge.net,.neoforged.net,.fabricmc.net,.quiltmc.org";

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
        let settings = settings::load();
        let http = build_http_client(&settings);
        Self {
            http,
            settings: Arc::new(Mutex::new(settings)),
            tasks: Arc::new(Mutex::new(HashMap::new())),
            cache: Arc::new(Mutex::new(None)),
            accounts: Arc::new(Mutex::new(account::load())),
            game: Arc::new(Mutex::new(Vec::new())),
        }
    }
}

fn build_http_client(settings: &settings::Settings) -> reqwest::Client {
    let mut builder = reqwest::Client::builder()
        .user_agent(concat!("TurfLauncher/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60));

    match resolve_proxy(settings) {
        Some(address) => match reqwest::Proxy::all(&address) {
            Ok(proxy) => {
                let proxy = proxy.no_proxy(reqwest::NoProxy::from_string(NO_PROXY));
                builder = builder.proxy(proxy);
                eprintln!("[net] 使用代理 {address}");
            }
            Err(error) => eprintln!("[net] 代理地址无效 {address}：{error}，改为直连"),
        },
        None => eprintln!("[net] 直连模式"),
    }

    builder.build().unwrap_or_else(|_| reqwest::Client::new())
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
        .plugin(tauri_plugin_opener::init())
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
            commands::launcher_layout,
            commands::save_settings,
            commands::open_game_dir,
            commands::detect_java,
            commands::probe_java,
            commands::install_java,
            commands::system_memory,
            commands::system_info,
            commands::disk_space,
            commands::open_url,
            commands::preflight,
            commands::repair_version,
            commands::start_game,
            commands::stop_game,
            commands::game_status,
            commands::list_accounts,
            commands::add_offline_account,
            commands::offline_uuid,
            commands::select_account,
            commands::remove_account,
            commands::update_account,
            commands::add_authlib_account,
            commands::start_microsoft_login,
            commands::finish_microsoft_login,
            commands::instance_overview,
            commands::instance_resources,
            commands::resource_install_dir,
            commands::set_resource_icon,
            commands::set_resource_enabled,
            commands::delete_resource,
            commands::delete_instance,
            commands::open_path,
            commands::read_instance_log,
            commands::analyze_instance_log,
            commands::launch_log_tail,
            commands::set_instance_isolated,
            commands::instance_settings,
            commands::set_instance_settings,
            commands::effective_settings,
            commands::translate_text,
            commands::translate_query,
            commands::game_memory,
            commands::list_loader_versions,
            commands::install_loader,
            commands::preview_modpack,
            commands::import_modpack,
            commands::install_modpack_url,
            commands::search_curseforge,
            commands::curseforge_detail,
            commands::curseforge_files,
            commands::open_external,
            commands::check_update,
            commands::fetch_announcements,
            commands::report_launch,
            update::check_launcher_update,
            update::download_launcher_update,
            update::cancel_launcher_update,
            update::install_launcher_update,
            mcmod::lookup_project_zh,
            mcmod::search_mcmod,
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

#[cfg(test)]
mod tests {
    use super::*;

    /// 加载器元数据与 maven 必须直连：本地代理只转发 HTTP 时，走代理会拿到空列表，
    /// 界面表现为「没有可用的 Forge / Fabric」，而直连是通的。
    #[test]
    fn loader_hosts_bypass_proxy() {
        for host in [
            ".minecraftforge.net",
            ".neoforged.net",
            ".fabricmc.net",
            ".quiltmc.org",
        ] {
            assert!(
                NO_PROXY.contains(host),
                "{host} 不在 NO_PROXY 里，走本地代理会拿不到加载器版本"
            );
        }
    }
}
