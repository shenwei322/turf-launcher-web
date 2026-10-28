use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::{
    account::{self, AccountInfo, AccountList, AccountStore, DeviceCode},
    download::{self, InstalledVersion, ManifestView, TaskProgress},
    instance::{self, InstanceOverview, InstanceResources},
    java::{self, JavaInfo},
    launch::{self, GameStatus},
    loader::LoaderVersion,
    mirror::{self, Mirror, MirrorProbe},
    settings::{self, Settings},
    system, AppState,
};

fn settings_of(state: &State<'_, AppState>) -> Settings {
    state
        .settings
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

#[tauri::command]
pub async fn list_versions(
    state: State<'_, AppState>,
    force: bool,
) -> Result<ManifestView, String> {
    let mirror = Mirror::from_settings(&settings_of(&state));
    download::fetch_versions(state.inner(), &mirror, force).await
}

/// 无论 `autoMirror` 是否开启都实测一遍，界面需要显示每一项的延迟。
#[tauri::command]
pub async fn probe_mirrors(state: State<'_, AppState>) -> Result<Vec<MirrorProbe>, String> {
    let settings = settings_of(&state);
    let probes = mirror::probe(&state.http, &settings).await;
    if settings.auto_mirror {
        mirror::apply_preferred(&probes);
    }
    Ok(probes)
}

#[tauri::command]
pub fn list_installed(state: State<'_, AppState>) -> Vec<InstalledVersion> {
    let settings = settings_of(&state);
    download::installed_versions(&PathBuf::from(settings.game_dir))
}

#[tauri::command]
pub fn start_download(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
    instance_id: Option<String>,
) -> Result<(), String> {
    match instance_id {
        Some(name) => download::start_named(&app, state.inner(), &version_id, &name),
        None => download::start(&app, state.inner(), &version_id),
    }
}

#[tauri::command]
pub fn pause_download(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    download::pause(&app, state.inner(), &task_id)
}

#[tauri::command]
pub fn resume_download(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    download::resume(&app, state.inner(), &task_id)
}

#[tauri::command]
pub fn cancel_download(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    download::cancel(&app, state.inner(), &task_id)
}

#[tauri::command]
pub fn list_downloads(state: State<'_, AppState>) -> Vec<TaskProgress> {
    download::list_tasks(state.inner())
}
#[tauri::command]
pub fn clear_finished_downloads(state: State<'_, AppState>) {
    download::clear_finished(state.inner());
}

#[tauri::command]
pub fn start_file_download(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    label: String,
    url: String,
    dest_dir: String,
    file_name: String,
    sha1: Option<String>,
    size: Option<u64>,
) -> Result<(), String> {
    let safe_name = PathBuf::from(&file_name)
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.trim().is_empty())
        .ok_or("文件名无效")?;

    download::start_file(
        &app,
        state.inner(),
        download::FileTask {
            task_id,
            label,
            url,
            dest: PathBuf::from(dest_dir).join(safe_name),
            sha1: sha1.unwrap_or_default(),
            size: size.unwrap_or(0),
        },
    )
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    settings_of(&state)
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    let sanitized = settings.sanitized();
    settings::save(&sanitized)?;
    *state
        .settings
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = sanitized.clone();
    Ok(sanitized)
}

#[tauri::command]
pub fn open_game_dir(state: State<'_, AppState>) -> Result<(), String> {
    system::open_dir(&PathBuf::from(settings_of(&state).game_dir))
}

#[tauri::command]
pub async fn detect_java(state: State<'_, AppState>) -> Result<Vec<JavaInfo>, String> {
    let configured = settings_of(&state).java_path;
    let mut list = tauri::async_runtime::spawn_blocking(java::scan)
        .await
        .map_err(|error| format!("扫描 Java 失败：{error}"))?;

    let configured = configured.trim();
    if !configured.is_empty()
        && !list
            .iter()
            .any(|info| info.path.eq_ignore_ascii_case(configured))
    {
        if let Some(info) = java::probe_path(configured) {
            list.insert(0, info);
        }
    }

    Ok(list)
}

#[tauri::command]
pub async fn start_game(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
) -> Result<GameStatus, String> {
    let settings = settings_of(&state);
    let http = state.http.clone();
    let accounts = state.accounts.clone();
    let account = tauri::async_runtime::spawn_blocking(move || {
        let mut store = accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        tauri::async_runtime::block_on(account::ensure_active(&http, &mut store)).map(|account| {
            *accounts.lock().unwrap_or_else(|error| error.into_inner()) = store;
            account
        })
    })
    .await
    .map_err(|error| format!("准备账户失败：{error}"))??;
    let status = launch::launch(&state.game, &settings, &account, &version_id)?;
    let _ = app.emit("game://status", &status);
    Ok(status)
}

#[tauri::command]
pub fn stop_game(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    launch::stop(&state.game)?;
    let _ = app.emit("game://stopped", ());
    Ok(())
}

#[tauri::command]
pub fn game_status(state: State<'_, AppState>) -> Option<GameStatus> {
    launch::status(&state.game)
}

#[tauri::command]
pub fn open_download_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("download-queue") {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        &app,
        "download-queue",
        WebviewUrl::App("index.html#download-window".into()),
    )
    .title("下载队列")
    .inner_size(600.0, 460.0)
    .min_inner_size(520.0, 360.0)
    .decorations(false)
    .resizable(true)
    .center()
    .build()
    .map(|_| ())
    .map_err(|error| format!("打开下载窗口失败：{error}"))
}

fn accounts_of(state: &State<'_, AppState>) -> AccountStore {
    state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

#[tauri::command]
pub fn list_accounts(state: State<'_, AppState>) -> AccountList {
    let store = accounts_of(&state);
    AccountList {
        accounts: account::infos(&store),
        active_id: store.active_id,
    }
}

#[tauri::command]
pub fn add_offline_account(
    state: State<'_, AppState>,
    username: String,
) -> Result<AccountInfo, String> {
    let mut store = accounts_of(&state);
    let info = account::add_offline(&mut store, &username)?;
    *state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = store;
    Ok(info)
}

#[tauri::command]
pub fn select_account(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut store = accounts_of(&state);
    account::select(&mut store, &id)?;
    *state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = store;
    Ok(())
}

#[tauri::command]
pub fn remove_account(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut store = accounts_of(&state);
    account::remove(&mut store, &id)?;
    *state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = store;
    Ok(())
}

#[tauri::command]
pub async fn start_microsoft_login(state: State<'_, AppState>) -> Result<DeviceCode, String> {
    account::start_device(&state.http).await
}

#[tauri::command]
pub async fn finish_microsoft_login(
    state: State<'_, AppState>,
    device: DeviceCode,
) -> Result<AccountInfo, String> {
    let mut store = accounts_of(&state);
    let info = account::add_device_account(&mut store, &state.http, &device).await?;
    *state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = store;
    Ok(info)
}

#[tauri::command]
pub fn instance_overview(
    state: State<'_, AppState>,
    version_id: String,
) -> Result<InstanceOverview, String> {
    instance::overview(&PathBuf::from(settings_of(&state).game_dir), &version_id)
}

#[tauri::command]
pub fn instance_resources(state: State<'_, AppState>, version_id: String) -> InstanceResources {
    instance::resources(&PathBuf::from(settings_of(&state).game_dir), &version_id)
}

#[tauri::command]
pub fn set_resource_enabled(path: String, enabled: bool) -> Result<String, String> {
    instance::set_enabled(&path, enabled)
}

#[tauri::command]
pub fn delete_resource(path: String) -> Result<(), String> {
    instance::delete_file(&path)
}

#[tauri::command]
pub fn delete_instance(state: State<'_, AppState>, version_id: String) -> Result<(), String> {
    instance::delete_instance(&PathBuf::from(settings_of(&state).game_dir), &version_id)
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    system::open_dir(&PathBuf::from(path))
}

#[tauri::command]
pub fn read_instance_log(state: State<'_, AppState>, name: String) -> Result<Vec<String>, String> {
    instance::read_log(&PathBuf::from(settings_of(&state).game_dir), &name)
}

#[tauri::command]
pub fn game_memory(state: State<'_, AppState>) -> Option<u64> {
    launch::status(&state.game).and_then(|status| instance::process_memory(status.pid))
}

#[tauri::command]
pub async fn list_loader_versions(
    app: AppHandle,
    loader: String,
) -> Result<Vec<LoaderVersion>, String> {
    let state = app.state::<AppState>();
    let http = state.http.clone();
    drop(state);
    crate::loader::list_loaders(&http, &loader).await
}

#[tauri::command]
pub async fn install_loader(
    state: State<'_, AppState>,
    loader: String,
    game_version: String,
    loader_version: String,
    instance_name: Option<String>,
) -> Result<String, String> {
    let settings = settings_of(&state);
    let http = state.http.clone();
    let mirror = Mirror::from_settings(&settings);
    crate::loader::install(
        &http,
        &mirror,
        &settings,
        &loader,
        &game_version,
        &loader_version,
        instance_name.as_deref(),
    )
    .await
}
