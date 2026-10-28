use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::{
    download::{self, InstalledVersion, ManifestView, TaskProgress},
    java::{self, JavaInfo},
    launch::{self, GameStatus},
    mirror::Mirror,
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
) -> Result<(), String> {
    download::start(&app, state.inner(), &version_id)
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
pub fn start_game(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
) -> Result<GameStatus, String> {
    let settings = settings_of(&state);
    let status = launch::launch(&state.game, &settings, &version_id)?;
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
