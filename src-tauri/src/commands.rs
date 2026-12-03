use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    account::{self, AccountInfo, AccountList, AccountStore, DeviceCode},
    analysis,
    curseforge::{self, CurseForgeDetail, CurseForgeFile, CurseForgeHit},
    download::{self, InstalledVersion, ManifestView, TaskProgress},
    instance::{self, InstanceOverview, InstanceResources},
    java::{self, JavaEntry},
    launch::{self, GameStatus},
    loader::LoaderVersion,
    mirror::{self, Mirror, MirrorProbe},
    modpack, preflight,
    settings::{self, Settings},
    system::{self, MemoryInfo, SystemInfo},
    translate, AppState,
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
    isolated: Option<bool>,
) -> Result<(), String> {
    let isolated = isolated.unwrap_or(true);
    match instance_id {
        Some(name) => download::start_named(&app, state.inner(), &version_id, &name, isolated),
        None => download::start(&app, state.inner(), &version_id),
    }
}

/// 切换实例的版本隔离：只写 turf.json，下次启动生效。
#[tauri::command]
pub fn instance_settings(
    state: State<'_, AppState>,
    version_id: String,
) -> instance::InstanceOverride {
    let game_dir = PathBuf::from(settings_of(&state).game_dir);
    instance::override_of(&game_dir, &version_id)
}

#[tauri::command]
pub fn effective_settings(state: State<'_, AppState>, version_id: String) -> Settings {
    let settings = settings_of(&state);
    let game_dir = PathBuf::from(&settings.game_dir);
    settings.effective(&instance::override_of(&game_dir, &version_id))
}

#[tauri::command]
pub fn set_instance_settings(
    state: State<'_, AppState>,
    version_id: String,
    memory_mb: Option<u32>,
    java_path: Option<String>,
    java_args: Option<String>,
) -> Result<(), String> {
    let game_dir = PathBuf::from(settings_of(&state).game_dir);
    instance::set_override(
        &game_dir,
        &version_id,
        &instance::InstanceOverride {
            memory_mb,
            java_path,
            java_args,
        },
    )
}

#[tauri::command]
pub fn set_instance_isolated(
    state: State<'_, AppState>,
    version_id: String,
    isolated: bool,
) -> Result<(), String> {
    let settings = settings_of(&state);
    crate::instance::set_isolated(
        std::path::Path::new(&settings.game_dir),
        &version_id,
        isolated,
    )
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
pub fn launcher_layout() -> settings::Layout {
    settings::layout().clone()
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
pub async fn detect_java(
    state: State<'_, AppState>,
    deep: Option<bool>,
) -> Result<Vec<JavaEntry>, String> {
    let configured = settings_of(&state).java_path;
    let deep = deep.unwrap_or(false);
    let mut list = tauri::async_runtime::spawn_blocking(move || java::entries(deep))
        .await
        .map_err(|error| format!("扫描 Java 失败：{error}"))?;

    let configured = configured.trim();
    if !configured.is_empty()
        && !list
            .iter()
            .any(|info| info.path.eq_ignore_ascii_case(configured))
    {
        if let Some(info) = java::probe_path(configured) {
            list.insert(
                0,
                JavaEntry {
                    path: info.path,
                    version: info.version,
                    major: info.major,
                    vendor: info.vendor,
                    valid: true,
                },
            );
        }
    }

    Ok(list)
}

#[tauri::command]
pub async fn probe_java(path: String) -> Result<JavaEntry, String> {
    let entry = tauri::async_runtime::spawn_blocking(move || java::probe_path(&path))
        .await
        .map_err(|error| format!("检测 Java 失败：{error}"))?;

    entry
        .map(|info| JavaEntry {
            path: info.path,
            version: info.version,
            major: info.major,
            vendor: info.vendor,
            valid: true,
        })
        .ok_or_else(|| "该文件无法作为 Java 运行：请选择 bin 目录下的 java.exe".to_owned())
}

#[tauri::command]
pub fn system_memory() -> MemoryInfo {
    system::memory()
}

#[tauri::command]
pub fn system_info() -> SystemInfo {
    system::info()
}

#[tauri::command]
pub fn disk_space(path: String) -> Option<system::DiskSpace> {
    system::disk_space(PathBuf::from(path).as_path())
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    system::open_url(&url)
}

#[tauri::command]
pub fn preflight(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
) -> Result<preflight::PreflightReport, String> {
    let settings = settings_of(&state);
    let account = account::active(&accounts_of(&state));
    Ok(preflight::check(
        &settings,
        &version_id,
        !account.username.trim().is_empty(),
        &account.server,
        Some(&app),
    ))
}

#[tauri::command]
pub fn repair_version(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
) -> Result<(), String> {
    download::spawn_repair(&app, state.inner(), &version_id)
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
    let account = {
        // 锁只用于拷贝/写回，不能在 await 期间持有。
        let mut store = accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let account = account::ensure_active(&http, &mut store).await?;
        *accounts.lock().unwrap_or_else(|error| error.into_inner()) = store;
        account
    };
    let status = launch::launch(&app, &state.game, &settings, &account, &version_id)?;
    let _ = app.emit("game://status", &status);
    Ok(status)
}

#[tauri::command]
pub fn stop_game(app: AppHandle, state: State<'_, AppState>, pid: u32) -> Result<(), String> {
    launch::stop(&state.game, pid)?;
    let _ = app.emit("game://stopped", pid);
    Ok(())
}

#[tauri::command]
pub fn game_status(state: State<'_, AppState>) -> Vec<GameStatus> {
    launch::status(&state.game)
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
pub fn offline_uuid(username: String) -> String {
    account::offline_uuid(username.trim())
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
pub fn update_account(
    state: State<'_, AppState>,
    id: String,
    username: Option<String>,
    uuid: Option<String>,
) -> Result<AccountInfo, String> {
    let mut store = accounts_of(&state);
    let info = account::update(&mut store, &id, username.as_deref(), uuid.as_deref())?;
    *state
        .accounts
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = store;
    Ok(info)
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
pub async fn add_authlib_account(
    state: State<'_, AppState>,
    server: String,
    username: String,
    password: String,
) -> Result<AccountInfo, String> {
    let http = state.http.clone();
    let accounts = state.accounts.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = accounts
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        tauri::async_runtime::block_on(account::add_authlib(
            &mut store, &http, &server, &username, &password,
        ))
        .map(|info| {
            *accounts.lock().unwrap_or_else(|error| error.into_inner()) = store;
            info
        })
    })
    .await
    .map_err(|error| format!("第三方登录失败：{error}"))?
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
pub fn set_resource_icon(
    state: State<'_, AppState>,
    version_id: String,
    file_name: String,
    icon_url: Option<String>,
) -> Result<(), String> {
    let game_dir = PathBuf::from(settings_of(&state).game_dir);
    instance::set_resource_icon(&game_dir, &version_id, &file_name, icon_url.as_deref())
}

#[tauri::command]
pub fn resource_install_dir(
    state: State<'_, AppState>,
    version_id: String,
    kind: String,
) -> Result<String, String> {
    let dir = instance::resource_dir(
        &PathBuf::from(settings_of(&state).game_dir),
        &version_id,
        &kind,
    )?;
    Ok(dir.to_string_lossy().into_owned())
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
pub fn read_instance_log(
    state: State<'_, AppState>,
    name: String,
    version_id: Option<String>,
) -> Result<Vec<String>, String> {
    let game_dir = PathBuf::from(settings_of(&state).game_dir);
    // 隔离实例的日志在 versions/<id>/logs，未隔离/未指定时退回全局目录。
    let root = version_id
        .as_deref()
        .and_then(|id| instance::game_root(&game_dir, id))
        .unwrap_or(game_dir);
    instance::read_log(&root, &name)
}

#[tauri::command]
pub fn analyze_instance_log(
    state: State<'_, AppState>,
    version_id: String,
) -> Result<analysis::LogAnalysis, String> {
    let game_dir = PathBuf::from(settings_of(&state).game_dir);
    analysis::analyze(&game_dir, &version_id)
}

#[tauri::command]
pub fn launch_log_tail(state: State<'_, AppState>, limit: usize) -> Result<Vec<String>, String> {
    let path = PathBuf::from(settings_of(&state).game_dir)
        .join("logs")
        .join("turf-launcher.log");
    // 游戏输出可能夹带非 UTF-8 字节，read_to_string 会整体失败，这里按有损解码处理。
    let bytes = std::fs::read(&path).map_err(|error| format!("读取启动日志失败：{error}"))?;
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    // 只取最后一次启动之后的内容，避免把上一次会话的日志混进失败弹窗。
    let begin = lines
        .iter()
        .rposition(|line| line.starts_with("===== 启动"))
        .unwrap_or(0);
    let session = &lines[begin..];
    let start = session.len().saturating_sub(limit.clamp(1, 2000));
    Ok(session[start..]
        .iter()
        .map(|line| (*line).to_owned())
        .collect())
}

#[tauri::command]
pub async fn translate_text(state: State<'_, AppState>, text: String) -> Result<String, String> {
    let api = settings_of(&state).translate_api;
    let http = state.http.clone();
    translate::translate(&http, &api, &text).await
}

/// 搜索兜底：把中文关键词翻成英文，供 Modrinth / CurseForge 检索。
/// 与 translate_text 共用接口配置，仅目标语言不同。
/// 搜索对延迟敏感，超时就放弃翻译（前端会回退到原关键词），不阻塞列表。
#[tauri::command]
pub async fn translate_query(state: State<'_, AppState>, text: String) -> Result<String, String> {
    let api = settings_of(&state).translate_api;
    let http = state.http.clone();
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        translate::translate_to_en(&http, &api, &text),
    )
    .await
    .map_err(|_| "翻译超时，已使用原关键词搜索".to_owned())?
}

#[tauri::command]
pub fn game_memory(_state: State<'_, AppState>, pid: u32) -> Option<u64> {
    instance::process_memory(pid)
}

#[tauri::command]
pub async fn list_loader_versions(
    app: AppHandle,
    loader: String,
    game_version: Option<String>,
) -> Result<Vec<LoaderVersion>, String> {
    let state = app.state::<AppState>();
    let http = state.http.clone();
    drop(state);
    crate::loader::list_loaders(&http, &loader, game_version.as_deref()).await
}

#[tauri::command]
pub async fn install_loader(
    state: State<'_, AppState>,
    loader: String,
    game_version: String,
    loader_version: String,
    instance_name: Option<String>,
    isolated: Option<bool>,
) -> Result<String, String> {
    let settings = settings_of(&state);
    let http = state.http.clone();
    let mirror = Mirror::from_settings(&settings);
    let version_id = crate::loader::install(
        &http,
        &mirror,
        &settings,
        &loader,
        &game_version,
        &loader_version,
        instance_name.as_deref(),
    )
    .await?;
    crate::instance::set_isolated(
        std::path::Path::new(&settings.game_dir),
        &version_id,
        isolated.unwrap_or(true),
    )?;
    Ok(version_id)
}

#[tauri::command]
pub fn preview_modpack(
    _state: State<'_, AppState>,
    path: String,
) -> Result<modpack::PackPreview, String> {
    // MCIM 镜像不要求 API Key，预览始终可用。
    let has_key = true;
    modpack::preview(std::path::Path::new(&path), has_key)
}

#[tauri::command]
pub async fn import_modpack(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    instance_name: Option<String>,
    icon_url: Option<String>,
) -> Result<modpack::ImportReport, String> {
    let settings = settings_of(&state);
    let http = state.http.clone();
    // 任务表用 Arc 克隆而不是借用 State：借用会跨 await 持有 State<'_, _>，
    // 生成的 future 过不了 command 的 Send + 'static 约束。
    let tasks = state.tasks.clone();
    let report_app = app.clone();
    let report: download::ProgressSink = std::sync::Arc::new(move |progress| {
        let _ = report_app.emit("download://progress", progress);
    });
    modpack::import(
        &app,
        state.inner(),
        report,
        &http,
        &settings,
        std::path::Path::new(&path),
        instance_name.as_deref(),
        icon_url.as_deref(),
        &tasks,
    )
    .await
}

/// 从下载中心安装整合包：先下载文件，再按清单要求准备游戏版本与加载器。
#[tauri::command]
pub async fn install_modpack_url(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    file_name: String,
    sha1: Option<String>,
    size: Option<u64>,
    instance_name: Option<String>,
    icon_url: Option<String>,
) -> Result<modpack::ImportReport, String> {
    let settings = settings_of(&state);
    let http = state.http.clone();
    let tasks = state.tasks.clone();
    let report_app = app.clone();
    let report: download::ProgressSink = std::sync::Arc::new(move |progress| {
        let _ = report_app.emit("download://progress", progress);
    });
    modpack::install_from_url(
        &app,
        state.inner(),
        report,
        &http,
        &settings,
        &url,
        &file_name,
        sha1.as_deref().unwrap_or_default(),
        size.unwrap_or(0),
        instance_name.as_deref(),
        icon_url.as_deref(),
        &tasks,
    )
    .await
}

#[tauri::command]
pub async fn search_curseforge(
    state: State<'_, AppState>,
    kind: String,
    query: String,
    game_version: Option<String>,
    loader: Option<String>,
    sort: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<Vec<CurseForgeHit>, String> {
    let settings = settings_of(&state);
    let key = settings.curseforge_api_key.trim().to_owned();
    let http = state.http.clone();
    let (hits, _) = curseforge::search(
        &http,
        &key,
        &kind,
        &query,
        game_version.as_deref(),
        loader.as_deref(),
        sort.as_deref(),
        offset.unwrap_or(0),
        limit.unwrap_or(20),
    )
    .await?;
    Ok(hits)
}

#[tauri::command]
pub async fn curseforge_detail(
    state: State<'_, AppState>,
    mod_id: String,
) -> Result<CurseForgeDetail, String> {
    let key = curseforge_key(&state)?;
    let http = state.http.clone();
    curseforge::detail(&http, &key, &mod_id).await
}

#[tauri::command]
pub async fn curseforge_files(
    state: State<'_, AppState>,
    mod_id: String,
    game_version: Option<String>,
    loader: Option<String>,
) -> Result<Vec<CurseForgeFile>, String> {
    let key = curseforge_key(&state)?;
    let http = state.http.clone();
    curseforge::files(
        &http,
        &key,
        &mod_id,
        game_version.as_deref(),
        loader.as_deref(),
    )
    .await
}

fn curseforge_key(state: &State<'_, AppState>) -> Result<String, String> {
    // 空 key 时由 curseforge::get_json 直接走 MCIM 公共镜像。
    Ok(settings_of(state).curseforge_api_key.trim().to_owned())
}

/// 走 Rust 侧直接调系统默认浏览器，避开前端 ACL scope 未命中时的静默失败。
#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("只支持 http/https 链接".to_owned());
    }

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", &url]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(&url);
        command
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(&url);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("打开链接失败：{error}"))
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub has_update: bool,
    pub url: String,
    pub notes: String,
    pub mandatory: bool,
    pub published_at: u64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Announcement {
    pub id: i64,
    pub title: String,
    pub content: String,
    pub pinned: bool,
    pub level: String,
    pub created_at: u64,
    pub expires_at: u64,
}

fn version_parts(value: &str) -> Vec<u64> {
    value
        .trim()
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .split('.')
        .map(|part| part.trim().parse::<u64>().unwrap_or(0))
        .collect()
}

fn version_is_newer(candidate: &str, current: &str) -> bool {
    let left = version_parts(candidate);
    let right = version_parts(current);
    for index in 0..left.len().max(right.len()) {
        let a = left.get(index).copied().unwrap_or(0);
        let b = right.get(index).copied().unwrap_or(0);
        if a != b {
            return a > b;
        }
    }
    false
}

/// 更新服务由自己部署，地址来自设置项；地址从设置读，便于测试服与正式服切换。
fn update_base(settings: &Settings) -> String {
    let value = settings.update_url.trim().trim_end_matches('/');
    if value.is_empty() {
        "https://api.shenv.top".to_owned()
    } else {
        value.to_owned()
    }
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let base = update_base(&settings_of(&state));
    let response = state
        .http
        .get(format!("{base}/api/update/latest"))
        .send()
        .await
        .map_err(|error| format!("连接更新服务失败：{error}"))?;

    if !response.status().is_success() {
        return Err(format!("更新服务返回 HTTP {}", response.status()));
    }

    let body: serde_json::Value = response
        .json()
        .await
        .map_err(|error| format!("解析更新信息失败：{error}"))?;

    let latest = body
        .get("version")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "更新服务里没有版本号".to_owned())?
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .to_owned();

    Ok(UpdateInfo {
        has_update: version_is_newer(&latest, &current),
        latest,
        current,
        url: body
            .get("downloadUrl")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        notes: body
            .get("notes")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        mandatory: body
            .get("mandatory")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false),
        published_at: body
            .get("publishedAt")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0),
    })
}

#[tauri::command]
pub async fn fetch_announcements(state: State<'_, AppState>) -> Result<Vec<Announcement>, String> {
    let base = update_base(&settings_of(&state));
    let response = state
        .http
        .get(format!("{base}/api/announcements"))
        .send()
        .await
        .map_err(|error| format!("连接更新服务失败：{error}"))?;

    if !response.status().is_success() {
        return Err(format!("更新服务返回 HTTP {}", response.status()));
    }

    let body: serde_json::Value = response
        .json()
        .await
        .map_err(|error| format!("解析公告失败：{error}"))?;

    let items = body
        .get("items")
        .and_then(serde_json::Value::as_array)
        .cloned()
        .unwrap_or_default();

    Ok(items
        .into_iter()
        .map(|item| Announcement {
            id: item
                .get("id")
                .and_then(serde_json::Value::as_i64)
                .unwrap_or(0),
            title: item
                .get("title")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            content: item
                .get("content")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            pinned: item
                .get("pinned")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
            level: item
                .get("level")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("info")
                .to_owned(),
            created_at: item
                .get("createdAt")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0),
            expires_at: item
                .get("expiresAt")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0),
        })
        .collect())
}

/// 启动成功后的匿名计数，失败不影响启动流程。
#[tauri::command]
pub async fn report_launch(state: State<'_, AppState>) -> Result<(), String> {
    let base = update_base(&settings_of(&state));
    let _ = state
        .http
        .post(format!("{base}/api/stats/launch"))
        .send()
        .await;
    Ok(())
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaInstallProgress {
    phase: String,
    downloaded: u64,
    total: u64,
    percent: f64,
    speed: u64,
    message: String,
}

fn emit_java_progress(
    app: &AppHandle,
    phase: &str,
    downloaded: u64,
    total: u64,
    speed: u64,
    message: &str,
) {
    let percent = if total > 0 {
        (downloaded as f64 / total as f64 * 100.0).min(100.0)
    } else {
        0.0
    };
    let _ = app.emit(
        "java://install",
        JavaInstallProgress {
            phase: phase.to_owned(),
            downloaded,
            total,
            percent,
            speed,
            message: message.to_owned(),
        },
    );
}

fn find_java_exe(root: &std::path::Path) -> Option<std::path::PathBuf> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = std::fs::read_dir(&dir).ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let is_java = path
                .file_name()
                .map(|name| name.to_string_lossy().eq_ignore_ascii_case("java.exe"))
                .unwrap_or(false);
            let in_bin = path
                .parent()
                .and_then(|parent| parent.file_name())
                .map(|name| name.to_string_lossy().eq_ignore_ascii_case("bin"))
                .unwrap_or(false);
            if is_java && in_bin {
                return Some(path);
            }
        }
    }
    None
}

fn extract_java_zip(
    zip_path: &std::path::Path,
    target: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let file =
        std::fs::File::open(zip_path).map_err(|error| format!("打开 Java 压缩包失败：{error}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|error| format!("读取 Java 压缩包失败：{error}"))?;
    std::fs::create_dir_all(target).map_err(|error| format!("创建 Java 目录失败：{error}"))?;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| format!("读取 Java 压缩项失败：{error}"))?;
        let Some(relative) = entry.enclosed_name().map(|path| path.to_path_buf()) else {
            continue;
        };
        let output = target.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&output)
                .map_err(|error| format!("创建 Java 目录失败：{error}"))?;
            continue;
        }
        if let Some(parent) = output.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("创建 Java 目录失败：{error}"))?;
        }
        let mut file = std::fs::File::create(&output)
            .map_err(|error| format!("写入 Java 文件失败：{error}"))?;
        std::io::copy(&mut entry, &mut file)
            .map_err(|error| format!("解压 Java 文件失败：{error}"))?;
    }

    find_java_exe(target).ok_or_else(|| "Java 压缩包中没有找到 bin/java.exe".to_owned())
}

/// 从 Adoptium 选择并安装 Temurin JRE，安装目录固定在应用数据目录。
#[tauri::command]
pub async fn install_java(app: AppHandle, feature: u32) -> Result<JavaEntry, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    const ALLOWED: [u32; 5] = [8, 11, 17, 21, 25];
    if !ALLOWED.contains(&feature) {
        return Err(format!("不支持的 Java 版本：{feature}"));
    }

    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("读取应用数据目录失败：{error}"))?
        .join("java")
        .join(format!("temurin-{feature}"));
    if let Some(existing) = find_java_exe(&root) {
        if let Some(info) = java::probe(&existing) {
            emit_java_progress(&app, "done", 1, 1, 0, "Java 已安装");
            java::invalidate();
            return Ok(JavaEntry {
                path: info.path,
                version: info.version,
                major: info.major,
                vendor: info.vendor,
                valid: true,
            });
        }
    }

    let client = reqwest::Client::builder()
        .user_agent("TurfLauncher/0.2.3")
        .build()
        .map_err(|error| format!("创建下载客户端失败：{error}"))?;
    let api = format!(
        "https://api.adoptium.net/v3/assets/latest/{feature}/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse"
    );
    emit_java_progress(&app, "resolve", 0, 0, 0, "正在查询 Java 版本");
    let response = client
        .get(&api)
        .send()
        .await
        .map_err(|error| format!("查询 Java 版本失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("查询 Java 版本失败：HTTP {}", response.status()));
    }
    let assets: serde_json::Value = response
        .json()
        .await
        .map_err(|error| format!("解析 Java 版本失败：{error}"))?;
    let first = assets
        .as_array()
        .and_then(|items| items.first())
        .ok_or_else(|| format!("没有找到 Java {feature} 的 Windows x64 安装包"))?;
    let link = first
        .pointer("/binary/package/link")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| "Java 安装包地址缺失".to_owned())?;
    let size = first
        .pointer("/binary/package/size")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let release = first
        .pointer("/release_name")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("Temurin");

    let parent = root
        .parent()
        .ok_or_else(|| "Java 安装目录无效".to_owned())?;
    std::fs::create_dir_all(parent).map_err(|error| format!("创建 Java 目录失败：{error}"))?;
    let zip_path = parent.join(format!("temurin-{feature}.zip"));
    let _ = std::fs::remove_file(&zip_path);

    emit_java_progress(&app, "download", 0, size, 0, &format!("正在下载 {release}"));
    let response = client
        .get(link)
        .send()
        .await
        .map_err(|error| format!("下载 Java 失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("下载 Java 失败：HTTP {}", response.status()));
    }
    let total = response.content_length().unwrap_or(size);
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&zip_path)
        .await
        .map_err(|error| format!("创建 Java 下载文件失败：{error}"))?;
    let started = std::time::Instant::now();
    let mut last_emit = std::time::Instant::now();
    let mut downloaded = 0u64;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| format!("下载 Java 中断：{error}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("写入 Java 安装包失败：{error}"))?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed().as_millis() >= 200 {
            let speed = if started.elapsed().as_secs_f64() > 0.0 {
                (downloaded as f64 / started.elapsed().as_secs_f64()) as u64
            } else {
                0
            };
            emit_java_progress(&app, "download", downloaded, total, speed, "正在下载 Java");
            last_emit = std::time::Instant::now();
        }
    }
    file.flush()
        .await
        .map_err(|error| format!("写入 Java 安装包失败：{error}"))?;
    drop(file);

    emit_java_progress(&app, "install", downloaded, total, 0, "正在解压 Java");
    let zip_for_extract = zip_path.clone();
    let target_for_extract = root.clone();
    let exe = tokio::task::spawn_blocking(move || {
        extract_java_zip(&zip_for_extract, &target_for_extract)
    })
    .await
    .map_err(|error| format!("解压 Java 任务失败：{error}"))??;
    let _ = std::fs::remove_file(&zip_path);

    let info = java::probe(&exe).ok_or_else(|| "安装后的 Java 无法执行".to_owned())?;
    java::invalidate();
    emit_java_progress(&app, "done", downloaded, total, 0, "Java 安装完成");
    Ok(JavaEntry {
        path: info.path,
        version: info.version,
        major: info.major,
        vendor: info.vendor,
        valid: true,
    })
}
