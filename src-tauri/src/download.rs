use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use tauri::{AppHandle, Emitter};
use tokio::{fs, io::AsyncWriteExt};

use crate::{
    mirror::{Mirror, MirrorKind, Source},
    settings::Settings,
    AppState,
};

mod segments;
mod transfer;

pub use transfer::Limits as DownloadLimits;

pub const EVENT_PROGRESS: &str = "download://progress";

const RUN: u8 = 0;
const PAUSE: u8 = 1;
const CANCEL: u8 = 2;

const CACHE_TTL: Duration = Duration::from_secs(600);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProgress {
    pub task_id: String,
    pub version_id: String,
    pub instance_id: String,
    pub phase: String,
    pub done_bytes: u64,
    pub total_bytes: u64,
    pub done_files: u32,
    pub total_files: u32,
    pub speed: u64,
    pub message: String,
    pub error: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionEntry {
    pub id: String,
    pub kind: String,
    pub release_time: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestView {
    pub latest_release: String,
    pub latest_snapshot: String,
    pub versions: Vec<VersionEntry>,
    pub source: String,
    pub cached: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVersion {
    pub id: String,
    /// 实例对应的 Minecraft 版本；社区资源按它筛选可用版本。
    pub game_version: String,
    pub loader: String,
    pub has_jar: bool,
    pub modified: u64,
    /// 整合包资源图标；无图标时为 null。
    pub icon_url: Option<String>,
}

#[derive(Clone, Deserialize)]
struct ManifestEntry {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    url: String,
    #[serde(rename = "releaseTime")]
    release_time: String,
}

#[derive(Clone)]
pub struct ManifestCache {
    pub at: Instant,
    pub latest_release: String,
    pub latest_snapshot: String,
    entries: Vec<ManifestEntry>,
}

pub struct Job {
    pub source: Source,
    pub dest: PathBuf,
    pub size: u64,
    pub sha1: String,
}

#[derive(Clone)]
pub struct NativeJar {
    pub jar: PathBuf,
}

pub struct LegacyAssets {
    pub index_id: String,
    pub objects: Vec<(String, String)>,
    pub virtualize: bool,
    pub map_to_resources: bool,
}

pub struct TaskHandle {
    pub task_id: String,
    pub version_id: String,
    pub instance_id: String,
    flag: AtomicU8,
    done_bytes: AtomicU64,
    total_bytes: AtomicU64,
    done_files: AtomicU32,
    total_files: AtomicU32,
    speed: AtomicU64,
    /// 实例目录是否由本次任务创建：取消时据此决定要不要清理半成品。
    created_dir: AtomicBool,
    /// 是否按版本隔离创建实例（写入 versions/<id>/turf.json）。
    isolated: AtomicBool,
    phase: Mutex<(String, String, String)>,
    notify: tokio::sync::Notify,
}

impl TaskHandle {
    pub fn new(version_id: &str) -> Self {
        Self::named(version_id, version_id)
    }

    pub fn named(version_id: &str, instance_id: &str) -> Self {
        Self {
            task_id: instance_id.to_owned(),
            version_id: version_id.to_owned(),
            instance_id: instance_id.to_owned(),
            flag: AtomicU8::new(RUN),
            done_bytes: AtomicU64::new(0),
            total_bytes: AtomicU64::new(0),
            done_files: AtomicU32::new(0),
            total_files: AtomicU32::new(0),
            speed: AtomicU64::new(0),
            created_dir: AtomicBool::new(false),
            isolated: AtomicBool::new(false),
            phase: Mutex::new((
                "prepare".to_owned(),
                "正在获取版本信息".to_owned(),
                String::new(),
            )),
            notify: tokio::sync::Notify::new(),
        }
    }

    fn flag(&self) -> u8 {
        self.flag.load(Ordering::SeqCst)
    }

    /// 暂停时立刻唤醒正在等待数据的传输循环，不必等当前分片。
    pub(crate) async fn paused(&self) {
        self.notify.notified().await;
    }

    fn is_terminal(&self) -> bool {
        matches!(
            self.phase
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .0
                .as_str(),
            "done" | "error" | "cancelled"
        )
    }

    pub fn set_phase_without_app(&self, phase: &str, message: &str) {
        if let Ok(mut state) = self.phase.lock() {
            state.0 = phase.to_owned();
            state.1 = message.to_owned();
        }
    }

    /// 终态同时写错误文案。导入走自己的收尾流程，前端要拿到具体失败原因，
    /// 不能只靠命令返回的 Err（命令返回时弹窗可能已经关了）。
    pub fn set_phase_error(&self, phase: &str, message: &str, error: &str) {
        if let Ok(mut state) = self.phase.lock() {
            state.0 = phase.to_owned();
            state.1 = message.to_owned();
            state.2 = error.to_owned();
        }
    }

    pub(crate) fn cancelled(&self) -> bool {
        self.flag() == CANCEL
    }

    pub fn set_totals(&self, bytes: u64, files: u32) {
        self.total_bytes.store(bytes, Ordering::Relaxed);
        self.total_files.store(files, Ordering::Relaxed);
    }

    /// 阶段切换时把已完成量归零：下载段与解压段总量不同，累加会直接顶到 100%。
    pub(crate) fn restart_phase(
        &self,
        phase: &str,
        message: &str,
        total_bytes: u64,
        total_files: u32,
    ) {
        self.done_bytes.store(0, Ordering::Relaxed);
        self.done_files.store(0, Ordering::Relaxed);
        self.speed.store(0, Ordering::Relaxed);
        self.set_totals(total_bytes, total_files);
        self.set_phase_without_app(phase, message);
    }

    pub(crate) fn advance_files(&self, count: u32) {
        self.done_files.fetch_add(count, Ordering::Relaxed);
    }

    pub fn progress(&self) -> TaskProgress {
        let (phase, message, error) = self.phase.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let total_bytes = self.total_bytes.load(Ordering::Relaxed);
        TaskProgress {
            task_id: self.task_id.clone(),
            version_id: self.version_id.clone(),
            instance_id: self.instance_id.clone(),
            phase,
            // 分段重试会让同一段字节被重复计数，展示上限按总量收敛。
            done_bytes: self.done_bytes.load(Ordering::Relaxed).min(total_bytes),
            total_bytes,
            done_files: self.done_files.load(Ordering::Relaxed),
            total_files: self.total_files.load(Ordering::Relaxed),
            speed: self.speed.load(Ordering::Relaxed),
            message,
            error,
        }
    }

    pub(crate) fn publish(&self, app: &AppHandle) {
        let _ = app.emit(EVENT_PROGRESS, self.progress());
    }

    fn set_phase(&self, app: &AppHandle, phase: &str, message: &str) {
        {
            let mut state = self.phase.lock().unwrap_or_else(|e| e.into_inner());
            state.0 = phase.to_owned();
            state.1 = message.to_owned();
        }
        self.publish(app);
    }

    fn reset(&self) {
        self.flag.store(RUN, Ordering::SeqCst);
        self.done_bytes.store(0, Ordering::Relaxed);
        self.done_files.store(0, Ordering::Relaxed);
        self.speed.store(0, Ordering::Relaxed);
        let mut state = self.phase.lock().unwrap_or_else(|e| e.into_inner());
        state.0 = "prepare".to_owned();
        state.1 = "正在准备".to_owned();
        state.2.clear();
    }
}

pub fn sanitize_instance(value: &str) -> Result<String, String> {
    let name = value.trim();
    if name.is_empty() {
        return Err("实例名不能为空".to_owned());
    }
    if name == "."
        || name == ".."
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || name.contains('*')
        || name.contains('?')
        || name.contains('"')
        || name.contains('<')
        || name.contains('>')
        || name.contains('|')
    {
        return Err("实例名不能包含路径符号或 : * ? \" < > |".to_owned());
    }
    if name.len() > 64 {
        return Err("实例名不能超过 64 个字符".to_owned());
    }
    // Windows 会吃掉末尾的点与空格，保留设备名建目录直接被拒（os error 5）。
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("实例名不能以点或空格结尾".to_owned());
    }
    if is_reserved_name(name) {
        return Err(format!("「{name}」是 Windows 保留名，请换一个实例名"));
    }
    Ok(name.to_owned())
}

fn is_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
}

pub fn start(app: &AppHandle, state: &AppState, version_id: &str) -> Result<(), String> {
    start_named(app, state, version_id, version_id, false)
}

pub fn start_named(
    app: &AppHandle,
    state: &AppState,
    version_id: &str,
    instance_id: &str,
    isolated: bool,
) -> Result<(), String> {
    let version_id = version_id.trim();
    if version_id.is_empty() {
        return Err("版本号为空".to_owned());
    }
    let instance_id = sanitize_instance(instance_id)?;

    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    if tasks
        .get(&instance_id)
        .is_some_and(|task| !task.is_terminal())
    {
        return Err(format!("实例 {instance_id} 正在下载中"));
    }
    let task = Arc::new(TaskHandle::named(version_id, &instance_id));
    task.isolated.store(isolated, Ordering::SeqCst);
    tasks.insert(instance_id, task.clone());
    drop(tasks);

    let settings = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    spawn_run(app, state, task, settings);
    Ok(())
}

pub fn resume(app: &AppHandle, state: &AppState, task_id: &str) -> Result<(), String> {
    let tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let task = tasks.get(task_id).cloned().ok_or("任务不存在")?;
    drop(tasks);

    if task.flag() != PAUSE {
        return Err("任务不在暂停状态".to_owned());
    }
    task.reset();
    let settings = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    spawn_run(app, state, task, settings);
    Ok(())
}

pub fn pause(app: &AppHandle, state: &AppState, task_id: &str) -> Result<(), String> {
    let tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let task = tasks.get(task_id).cloned().ok_or("任务不存在")?;
    drop(tasks);
    if task.is_terminal() {
        return Ok(());
    }
    task.flag.store(PAUSE, Ordering::SeqCst);
    task.notify.notify_waiters();
    task.set_phase(app, "paused", "已暂停");
    Ok(())
}

pub fn cancel(app: &AppHandle, state: &AppState, task_id: &str) -> Result<(), String> {
    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let Some(task) = tasks.get(task_id).cloned() else {
        return Ok(());
    };
    task.flag.store(CANCEL, Ordering::SeqCst);
    task.notify.notify_waiters();
    task.set_phase(app, "cancelled", "已取消");
    tasks.remove(task_id);
    Ok(())
}

pub fn clear_finished(state: &AppState) {
    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    tasks.retain(|_, task| !task.is_terminal());
}

pub fn list_tasks(state: &AppState) -> Vec<TaskProgress> {
    let tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let mut list: Vec<TaskProgress> = tasks.values().map(|task| task.progress()).collect();
    list.sort_by(|left, right| left.version_id.cmp(&right.version_id));
    list
}

fn spawn_run(app: &AppHandle, state: &AppState, task: Arc<TaskHandle>, settings: Settings) {
    spawn_heartbeat(app, task.clone());

    let http = state.http.clone();
    let app_handle = app.clone();
    let label = if task.instance_id == task.version_id {
        task.version_id.clone()
    } else {
        format!("{}（实例 {}）", task.version_id, task.instance_id)
    };
    let cleanup_dir = Path::new(&settings.game_dir)
        .join("versions")
        .join(&task.instance_id);
    eprintln!("[download] 开始下载 {label}");
    tauri::async_runtime::spawn(async move {
        let result = run_install(app_handle.clone(), http, settings, task.clone()).await;
        // 取消时清理本次新建的半成品实例，避免实例列表里留下缺客户端的空壳。
        if task.flag() == CANCEL && task.created_dir.load(Ordering::SeqCst) {
            let _ = fs::remove_dir_all(&cleanup_dir).await;
        }
        if let Err(message) = result {
            eprintln!("[download] {label} 失败：{message}");
            if task.flag() == RUN {
                task.set_phase(&app_handle, "error", "下载失败");
                if let Ok(mut state) = task.phase.lock() {
                    state.2 = message;
                }
                task.publish(&app_handle);
            } else if task.flag() == PAUSE {
                task.set_phase(&app_handle, "paused", "已暂停");
            }
        } else if task.flag() == CANCEL {
            eprintln!("[download] {label} 已取消");
        } else {
            eprintln!("[download] {label} 完成");
        }
    });
}

/// 进度上报的注入点：领域模块只依赖这个回调，不直接持有 `AppHandle`。
pub(crate) type ProgressSink = Arc<dyn Fn(TaskProgress) + Send + Sync>;

pub(crate) fn spawn_heartbeat(app: &AppHandle, task: Arc<TaskHandle>) {
    let app = app.clone();
    spawn_reporter(
        task,
        Arc::new(move |progress| {
            let _ = app.emit(EVENT_PROGRESS, progress);
        }),
    );
}

pub(crate) fn spawn_reporter(task: Arc<TaskHandle>, report: ProgressSink) {
    tauri::async_runtime::spawn(async move {
        let mut previous = 0u64;
        let mut smoothed = 0f64;
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let progress = task.progress();
            if matches!(
                progress.phase.as_str(),
                "done" | "error" | "cancelled" | "paused"
            ) {
                task.speed.store(0, Ordering::Relaxed);
                report(task.progress());
                break;
            }
            let current = progress.done_bytes;
            let instant = current.saturating_sub(previous) as f64 * 2.0;
            smoothed = if smoothed <= 0.0 {
                instant
            } else {
                smoothed * 0.6 + instant * 0.4
            };
            previous = current;
            task.speed.store(smoothed.round() as u64, Ordering::Relaxed);
            report(task.progress());
        }
    });
}

pub struct FileTask {
    pub task_id: String,
    pub label: String,
    pub url: String,
    pub dest: PathBuf,
    pub sha1: String,
    pub size: u64,
}

pub fn start_file(app: &AppHandle, state: &AppState, file: FileTask) -> Result<(), String> {
    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    if tasks
        .get(&file.task_id)
        .is_some_and(|task| !task.is_terminal())
    {
        return Err("该资源正在下载中".to_owned());
    }
    let task = Arc::new(TaskHandle::new(&file.label));
    tasks.insert(file.task_id.clone(), task.clone());
    drop(tasks);

    spawn_heartbeat(app, task.clone());

    let http = state.http.clone();
    let settings = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let job = Job {
            source: Source::Url(file.url),
            dest: file.dest,
            size: file.size,
            sha1: file.sha1,
        };
        task.set_totals(job.size, 1);
        task.set_phase(&app_handle, "download", "正在下载");

        let mirror = Mirror::from_settings(&settings);
        let limits = transfer::Limits::new(settings.connections);
        match download_job(&http, &mirror, &task, &job, settings.verify_files, &limits).await {
            Ok(()) => task.set_phase(&app_handle, "done", "下载完成"),
            Err(JobError::Aborted) => {}
            Err(JobError::Failed(message)) => {
                task.set_phase(&app_handle, "error", "下载失败");
                if let Ok(mut state) = task.phase.lock() {
                    state.2 = message;
                }
                task.publish(&app_handle);
            }
        }
    });

    Ok(())
}

pub struct Plan {
    pub version_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub jobs: Vec<Job>,
    pub natives: Vec<NativeJar>,
    pub legacy: Option<LegacyAssets>,
}

pub async fn build_plan_named(
    http: &reqwest::Client,
    mirror: &Mirror,
    game_dir: &Path,
    version_id: &str,
    instance_id: &str,
    task: Option<&TaskHandle>,
) -> Result<Plan, String> {
    let instance_id = sanitize_instance(instance_id)?;
    let note = |message: &str| {
        if let Some(task) = task {
            task.set_phase_without_app("prepare", message);
        }
    };

    note("正在获取版本清单");
    let cache = fetch_manifest(http, mirror).await?;
    let entry = cache
        .entries
        .iter()
        .find(|entry| entry.id == version_id)
        .cloned()
        .ok_or_else(|| format!("版本 {version_id} 不在清单中"))?;

    note("正在读取版本 JSON");
    let version_json = fetch_bytes(
        http,
        mirror,
        &Source::VersionJson {
            id: entry.id.clone(),
            official: entry.url.clone(),
        },
    )
    .await?;
    let json: serde_json::Value = serde_json::from_slice(&version_json)
        .map_err(|error| format!("版本 JSON 解析失败：{error}"))?;

    if let Some(parent) = json.get("inheritsFrom").and_then(|value| value.as_str()) {
        return Err(format!("该版本继承自 {parent}，请改用加载器安装"));
    }

    let version_dir = game_dir.join("versions").join(&instance_id);
    let libraries_dir = game_dir.join("libraries");
    let assets_dir = game_dir.join("assets");
    // 记录目录是不是本次任务新建的：取消时只清理自己造出来的半成品，不动已有实例。
    if !version_dir.exists() {
        if let Some(task) = task {
            task.created_dir.store(true, Ordering::SeqCst);
        }
    }
    fs::create_dir_all(&version_dir)
        .await
        .map_err(|error| format!("创建版本目录失败：{error}"))?;
    if let Some(task) = task {
        if task.isolated.load(Ordering::SeqCst) {
            crate::instance::set_isolated(game_dir, &instance_id, true)?;
        }
    }
    fs::write(
        version_dir.join(format!("{instance_id}.json")),
        &version_json,
    )
    .await
    .map_err(|error| format!("写入版本 JSON 失败：{error}"))?;

    note("正在解析依赖库");
    let mut jobs: Vec<Job> = Vec::new();
    let mut natives: Vec<NativeJar> = Vec::new();

    if let Some(client) = json.pointer("/downloads/client") {
        jobs.push(Job {
            source: Source::Client {
                id: version_id.to_owned(),
                official: string_at(client, "url"),
            },
            dest: version_dir.join(format!("{instance_id}.jar")),
            size: client
                .get("size")
                .and_then(|value| value.as_u64())
                .unwrap_or(0),
            sha1: string_at(client, "sha1"),
        });
    }

    collect_libraries(&json, &libraries_dir, &mut jobs, &mut natives);

    if let Some(file) = json.pointer("/logging/client/file") {
        let name = string_at(file, "id");
        if !name.is_empty() {
            jobs.push(Job {
                source: Source::Url(string_at(file, "url")),
                dest: assets_dir.join("log_configs").join(&name),
                size: file
                    .get("size")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0),
                sha1: string_at(file, "sha1"),
            });
        }
    }

    let mut legacy: Option<LegacyAssets> = None;
    if let Some(asset_index) = json.get("assetIndex") {
        let index_id = string_at(asset_index, "id");
        let official = string_at(asset_index, "url");
        note("正在读取资源索引");
        let index_bytes = fetch_bytes(http, mirror, &Source::AssetIndex { official }).await?;
        let index_path = assets_dir.join("indexes").join(format!("{index_id}.json"));
        if let Some(parent) = index_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|error| format!("创建资源索引目录失败：{error}"))?;
        }
        fs::write(&index_path, &index_bytes)
            .await
            .map_err(|error| format!("写入资源索引失败：{error}"))?;

        let index: serde_json::Value = serde_json::from_slice(&index_bytes)
            .map_err(|error| format!("资源索引解析失败：{error}"))?;
        let objects_dir = assets_dir.join("objects");
        let mut legacy_objects = Vec::new();

        note("正在枚举游戏资源");
        if let Some(objects) = index.get("objects").and_then(|value| value.as_object()) {
            for (name, object) in objects {
                let hash = string_at(object, "hash");
                if hash.len() < 2 {
                    continue;
                }
                let size = object
                    .get("size")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0);
                jobs.push(Job {
                    source: Source::Asset { hash: hash.clone() },
                    dest: objects_dir.join(&hash[..2]).join(&hash),
                    size,
                    sha1: hash.clone(),
                });
                legacy_objects.push((name.clone(), hash));
            }
        }

        let virtualize = index
            .get("virtual")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
        let map_to_resources = index
            .get("map_to_resources")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
        if virtualize || map_to_resources {
            legacy = Some(LegacyAssets {
                index_id,
                objects: legacy_objects,
                virtualize,
                map_to_resources,
            });
        }
    }

    Ok(Plan {
        version_dir,
        assets_dir,
        jobs,
        natives,
        legacy,
    })
}

pub struct LibraryJob {
    pub path: String,
    pub url: String,
    pub size: u64,
    pub sha1: String,
}

pub fn libraries_of(version_json: &Path) -> Result<Vec<LibraryJob>, String> {
    let text = std::fs::read_to_string(version_json)
        .map_err(|error| format!("读取版本 JSON 失败：{error}"))?;
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| format!("版本 JSON 解析失败：{error}"))?;
    let Some(libraries) = json.get("libraries").and_then(|value| value.as_array()) else {
        return Ok(Vec::new());
    };
    let mut jobs = Vec::new();
    for library in libraries {
        if !rules_allow(library.get("rules")) {
            continue;
        }
        let path = library
            .pointer("/downloads/artifact/path")
            .and_then(|value| value.as_str())
            .map(|value| value.to_owned());
        let artifact = library.pointer("/downloads/artifact");

        if let (Some(path), Some(artifact)) = (path, artifact) {
            let url = artifact
                .get("url")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            if url.is_empty() {
                continue;
            }
            jobs.push(LibraryJob {
                path,
                url: url.to_owned(),
                size: artifact
                    .get("size")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0),
                sha1: artifact
                    .get("sha1")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_owned(),
            });
            continue;
        }

        let Some(name) = library.get("name").and_then(|value| value.as_str()) else {
            continue;
        };
        let base = library
            .get("url")
            .and_then(|value| value.as_str())
            .unwrap_or("https://libraries.minecraft.net/");
        let base = base.trim_end_matches('/');
        jobs.push(LibraryJob {
            path: maven_path(name),
            url: format!("{base}/{}", maven_path(name)),
            size: library
                .get("size")
                .and_then(|value| value.as_u64())
                .unwrap_or(0),
            sha1: library
                .get("sha1")
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_owned(),
        });
    }
    Ok(jobs)
}

pub async fn download_libraries(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    task: &Arc<TaskHandle>,
    jobs: Vec<LibraryJob>,
) -> Result<(), String> {
    let libraries_dir = PathBuf::from(&settings.game_dir).join("libraries");
    let total: u64 = jobs.iter().map(|job| job.size).sum();
    task.set_totals(total, jobs.len() as u32);
    let concurrency = settings.connections.max(1) as usize;
    let verify = settings.verify_files;
    let limits = transfer::Limits::new(settings.connections);

    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        let limits = limits.clone();
        let dest = libraries_dir.join(&job.path);
        async move {
            let entry = Job {
                source: Source::Url(job.url),
                dest,
                size: job.size,
                sha1: job.sha1,
            };
            download_job(&http, &mirror, &task, &entry, verify, &limits).await
        }
    }))
    .buffer_unordered(concurrency)
    .collect::<Vec<Result<(), JobError>>>()
    .await;

    let failures: Vec<String> = results
        .into_iter()
        .filter_map(|result| match result {
            Ok(()) => None,
            Err(JobError::Failed(message)) => Some(message),
            Err(JobError::Aborted) => None,
        })
        .collect();

    if failures.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "{} 个依赖下载失败：{}",
            failures.len(),
            failures.first().cloned().unwrap_or_default()
        ))
    }
}

async fn run_install(
    app: AppHandle,
    http: reqwest::Client,
    settings: Settings,
    task: Arc<TaskHandle>,
) -> Result<(), String> {
    let mirror = Mirror::from_settings(&settings);
    let game_dir = PathBuf::from(&settings.game_dir);

    task.set_phase(&app, "prepare", "正在获取版本文件列表");
    let plan = build_plan_named(
        &http,
        &mirror,
        &game_dir,
        &task.version_id,
        &task.instance_id,
        Some(&task),
    )
    .await?;
    let Plan {
        version_dir,
        assets_dir,
        jobs,
        natives,
        legacy,
        ..
    } = plan;

    match task.flag() {
        CANCEL | PAUSE => return Ok(()),
        _ => {}
    }

    let total_bytes: u64 = jobs.iter().map(|job| job.size).sum();
    task.set_totals(total_bytes, jobs.len() as u32);
    task.set_phase(&app, "download", "正在下载游戏文件");

    let concurrency = settings.connections.max(1) as usize;
    let verify = settings.verify_files;
    let limits = transfer::Limits::new(settings.connections);
    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        let limits = limits.clone();
        async move { download_job(&http, &mirror, &task, &job, verify, &limits).await }
    }))
    .buffer_unordered(concurrency)
    .collect::<Vec<Result<(), JobError>>>()
    .await;

    match task.flag() {
        CANCEL => return Ok(()),
        PAUSE => return Ok(()),
        _ => {}
    }

    let failures: Vec<String> = results
        .into_iter()
        .filter_map(|result| match result {
            Ok(()) => None,
            Err(JobError::Failed(message)) => Some(message),
            Err(JobError::Aborted) => None,
        })
        .collect();

    if !failures.is_empty() {
        let preview = failures
            .iter()
            .take(3)
            .cloned()
            .collect::<Vec<_>>()
            .join("；");
        let message = if failures.len() > 3 {
            format!("{} 个文件失败：{preview} 等", failures.len())
        } else {
            format!("{} 个文件失败：{preview}", failures.len())
        };
        {
            let mut state = task.phase.lock().unwrap_or_else(|e| e.into_inner());
            state.0 = "error".to_owned();
            state.1 = "部分文件下载失败".to_owned();
            state.2 = message;
        }
        task.publish(&app);
        return Ok(());
    }

    task.set_phase(&app, "natives", "正在解压本地库");
    let natives_dir = version_dir.join("natives");
    let natives_for_task = natives.clone();
    tokio::task::spawn_blocking(move || extract_natives(&natives_for_task, &natives_dir))
        .await
        .map_err(|error| format!("解压任务异常：{error}"))??;

    if let Some(legacy) = legacy {
        let assets_for_task = assets_dir.clone();
        let game_for_task = game_dir.clone();
        tokio::task::spawn_blocking(move || {
            materialize_legacy(&assets_for_task, &game_for_task, &legacy)
        })
        .await
        .map_err(|error| format!("资源映射任务异常：{error}"))??;
    }

    task.set_phase(&app, "done", "安装完成");
    Ok(())
}

pub async fn download_job(
    http: &reqwest::Client,
    mirror: &Mirror,
    task: &Arc<TaskHandle>,
    job: &Job,
    verify: bool,
    limits: &Arc<transfer::Limits>,
) -> Result<(), JobError> {
    if task.flag() != RUN {
        return Err(JobError::Aborted);
    }

    if let Ok(metadata) = fs::metadata(&job.dest).await {
        let installed = metadata.len();
        let trusted = if verify && !job.sha1.is_empty() {
            let path = job.dest.clone();
            let sha1 = job.sha1.clone();
            tokio::task::spawn_blocking(move || file_sha1(&path).map(|value| value == sha1))
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or(false)
        } else {
            job.size == 0 || installed == job.size
        };
        if trusted {
            task.done_bytes.fetch_add(job.size, Ordering::Relaxed);
            task.done_files.fetch_add(1, Ordering::Relaxed);
            return Ok(());
        }
    }

    if let Some(parent) = job.dest.parent() {
        fs::create_dir_all(parent)
            .await
            .map_err(|error| JobError::Failed(format!("创建目录失败：{error}")))?;
    }

    let official = Mirror {
        kind: MirrorKind::Official,
        base: String::new(),
    };
    let mut attempt = 0;
    loop {
        attempt += 1;
        // 首次走配置的下载源，重试切回官方源，避免镜像单点异常拖死整个安装。
        let active = if attempt >= 2 { &official } else { mirror };
        match transfer::fetch(http, &active.resolve(&job.source), job, task, limits).await {
            Ok(()) => {
                task.done_files.fetch_add(1, Ordering::Relaxed);
                return Ok(());
            }
            Err(JobError::Aborted) => return Err(JobError::Aborted),
            Err(JobError::Failed(message)) => {
                // forgecdn 在高并发下会重置连接；多给几次重试并拉长退避。
                if attempt >= 5 {
                    return Err(JobError::Failed(format!(
                        "{}：{message}",
                        job.dest.display()
                    )));
                }
                tokio::time::sleep(Duration::from_millis(600 * attempt)).await;
            }
        }
    }
}

/// 顺序单流兜底：服务器不支持 Range、文件太小、或主机被判定不可信时使用。
async fn transfer_single(
    http: &reqwest::Client,
    url: &str,
    task: &Arc<TaskHandle>,
    job: &Job,
) -> Result<(), JobError> {
    let part = part_path(&job.dest);
    let offset = fs::metadata(&part)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    // 续传需要把已有内容读回哈希，超过 64 MB 直接重下，避免一次性占用大块内存。
    let resumable =
        offset > 0 && offset <= 64 * 1024 * 1024 && (job.size == 0 || offset < job.size);

    let mut request = http.get(url);
    if resumable {
        request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let response = tokio::time::timeout(Duration::from_secs(25), request.send())
        .await
        .map_err(|_| JobError::Failed("连接超时".to_owned()))?
        .map_err(|error| JobError::Failed(format!("请求失败：{error}")))?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        // 404 的断点文件再续传也不会成功，清掉避免重试一直带着旧 Range。
        let _ = fs::remove_file(&part).await;
        return Err(JobError::Failed(format!(
            "HTTP 404：下载源文件不可用（可能已下架或链接过期）"
        )));
    }
    if !status.is_success() {
        return Err(JobError::Failed(format!("HTTP {status}")));
    }

    let append = resumable && status == reqwest::StatusCode::PARTIAL_CONTENT;
    let mut hasher = Sha1::new();
    if append {
        let existing = fs::read(&part)
            .await
            .map_err(|error| JobError::Failed(format!("读取断点文件失败：{error}")))?;
        hasher.update(&existing);
    }

    let mut file = if append {
        fs::OpenOptions::new()
            .append(true)
            .open(&part)
            .await
            .map_err(|error| JobError::Failed(format!("打开断点文件失败：{error}")))?
    } else {
        fs::File::create(&part)
            .await
            .map_err(|error| JobError::Failed(format!("创建临时文件失败：{error}")))?
    };

    let mut stream = response.bytes_stream();
    let paused = task.notify.notified();
    tokio::pin!(paused);
    loop {
        let next = tokio::select! {
            biased;
            _ = &mut paused => {
                file.flush().await.ok();
                return Err(JobError::Aborted);
            }
            next = tokio::time::timeout(Duration::from_secs(25), stream.next()) => {
                match next {
                    Ok(value) => value,
                    Err(_) => {
                        file.flush().await.ok();
                        if task.flag() != RUN {
                            return Err(JobError::Aborted);
                        }
                        let _ = fs::remove_file(&part).await;
                        return Err(JobError::Failed("读取超时".to_owned()));
                    }
                }
            }
        };
        let Some(chunk) = next else {
            break;
        };
        if task.flag() != RUN {
            file.flush().await.ok();
            return Err(JobError::Aborted);
        }
        let chunk = chunk.map_err(|error| JobError::Failed(format!("传输中断：{error}")))?;
        file.write_all(&chunk)
            .await
            .map_err(|error| JobError::Failed(format!("写入失败：{error}")))?;
        hasher.update(&chunk);
        task.done_bytes
            .fetch_add(chunk.len() as u64, Ordering::Relaxed);
    }

    file.flush()
        .await
        .map_err(|error| JobError::Failed(format!("刷新失败：{error}")))?;
    drop(file);

    let digest = format!("{:x}", hasher.finalize());
    if !job.sha1.is_empty() && digest != job.sha1 {
        let _ = fs::remove_file(&part).await;
        return Err(JobError::Failed(format!(
            "SHA1 校验不一致（期望 {}，实际 {digest}）",
            job.sha1
        )));
    }

    let _ = fs::remove_file(&job.dest).await;
    fs::rename(&part, &job.dest)
        .await
        .map_err(|error| JobError::Failed(format!("重命名失败：{error}")))?;
    Ok(())
}

pub enum JobError {
    Aborted,
    Failed(String),
}

fn part_path(dest: &Path) -> PathBuf {
    let mut name = dest.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    dest.with_file_name(name)
}

fn collect_libraries(
    json: &serde_json::Value,
    libraries_dir: &Path,
    jobs: &mut Vec<Job>,
    natives: &mut Vec<NativeJar>,
) {
    let Some(libraries) = json.get("libraries").and_then(|value| value.as_array()) else {
        return;
    };

    for library in libraries {
        if !rules_allow(library.get("rules")) {
            continue;
        }

        if let Some(artifact) = library.pointer("/downloads/artifact") {
            let path = {
                let declared = string_at(artifact, "path");
                if declared.is_empty() {
                    maven_path(&string_at(library, "name"))
                } else {
                    declared
                }
            };
            if !path.is_empty() {
                jobs.push(Job {
                    source: Source::Maven { path: path.clone() },
                    dest: libraries_dir.join(path.replace('/', std::path::MAIN_SEPARATOR_STR)),
                    size: artifact
                        .get("size")
                        .and_then(|value| value.as_u64())
                        .unwrap_or(0),
                    sha1: string_at(artifact, "sha1"),
                });
            }
        }

        let Some(natives_map) = library.get("natives").and_then(|value| value.as_object()) else {
            continue;
        };
        let Some(classifier) = natives_map.get(os_name()).and_then(|value| value.as_str()) else {
            continue;
        };
        let classifier = classifier.replace(
            "${arch}",
            if cfg!(target_pointer_width = "64") {
                "64"
            } else {
                "32"
            },
        );
        if let Some(native) = library.pointer(&format!("/downloads/classifiers/{classifier}")) {
            let path = {
                let declared = string_at(native, "path");
                if declared.is_empty() {
                    maven_path(&string_at(library, "name"))
                        .replace(".jar", &format!("-{classifier}.jar"))
                } else {
                    declared
                }
            };
            if path.is_empty() {
                continue;
            }
            let dest = libraries_dir.join(path.replace('/', std::path::MAIN_SEPARATOR_STR));
            jobs.push(Job {
                source: Source::Maven { path },
                dest: dest.clone(),
                size: native
                    .get("size")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0),
                sha1: string_at(native, "sha1"),
            });
            natives.push(NativeJar { jar: dest });
        }
    }
}

pub fn extract_natives(natives: &[NativeJar], target: &Path) -> Result<(), String> {
    if natives.is_empty() {
        return Ok(());
    }
    std::fs::create_dir_all(target).map_err(|error| format!("创建 natives 目录失败：{error}"))?;

    for native in natives {
        let bytes = std::fs::read(&native.jar)
            .map_err(|error| format!("读取本地库失败（{}）：{error}", native.jar.display()))?;
        let reader = std::io::Cursor::new(bytes);
        let mut archive = zip::ZipArchive::new(reader)
            .map_err(|error| format!("解压本地库失败（{}）：{error}", native.jar.display()))?;
        for index in 0..archive.len() {
            let mut entry = archive
                .by_index(index)
                .map_err(|error| format!("读取压缩项失败：{error}"))?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().to_owned();
            if name.starts_with("META-INF") {
                continue;
            }
            let Some(file_name) = Path::new(&name).file_name() else {
                continue;
            };
            let output = target.join(file_name);
            let mut data = Vec::new();
            std::io::Read::read_to_end(&mut entry, &mut data)
                .map_err(|error| format!("读取压缩项数据失败：{error}"))?;
            std::fs::write(&output, data)
                .map_err(|error| format!("写入本地库失败（{}）：{error}", output.display()))?;
        }
    }
    Ok(())
}

pub fn materialize_legacy(
    assets_dir: &Path,
    game_dir: &Path,
    legacy: &LegacyAssets,
) -> Result<(), String> {
    let objects_dir = assets_dir.join("objects");
    let virtual_dir = assets_dir.join("virtual").join(&legacy.index_id);
    let resources_dir = game_dir.join("resources");

    for (name, hash) in &legacy.objects {
        if hash.len() < 2 {
            continue;
        }
        let source = objects_dir.join(&hash[..2]).join(hash);
        if !source.exists() {
            continue;
        }
        if legacy.virtualize {
            let dest = virtual_dir.join(name.replace('/', std::path::MAIN_SEPARATOR_STR));
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("创建虚拟资源目录失败：{error}"))?;
            }
            std::fs::copy(&source, &dest).map_err(|error| format!("写入虚拟资源失败：{error}"))?;
        }
        if legacy.map_to_resources {
            let dest = resources_dir.join(name.replace('/', std::path::MAIN_SEPARATOR_STR));
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("创建资源目录失败：{error}"))?;
            }
            std::fs::copy(&source, &dest).map_err(|error| format!("写入资源失败：{error}"))?;
        }
    }
    Ok(())
}

fn file_sha1(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn string_at(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|entry| entry.as_str())
        .unwrap_or_default()
        .to_owned()
}

fn os_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "osx"
    } else {
        "linux"
    }
}

fn rules_allow(rules: Option<&serde_json::Value>) -> bool {
    let Some(rules) = rules.and_then(|value| value.as_array()) else {
        return true;
    };
    let mut allowed = false;
    for rule in rules {
        let action = rule
            .get("action")
            .and_then(|value| value.as_str())
            .unwrap_or("allow");
        let os_ok = match rule.get("os") {
            Some(os) => {
                let name_ok = os
                    .get("name")
                    .and_then(|value| value.as_str())
                    .map_or(true, |name| name == os_name());
                let arch_ok =
                    os.get("arch")
                        .and_then(|value| value.as_str())
                        .map_or(true, |arch| {
                            (arch == "x86" && cfg!(target_pointer_width = "32"))
                                || (arch == "x86_64" && cfg!(target_pointer_width = "64"))
                                || (arch != "x86" && arch != "x86_64")
                        });
                name_ok && arch_ok
            }
            None => true,
        };
        if os_ok {
            allowed = action == "allow";
        }
    }
    allowed
}

fn maven_path(name: &str) -> String {
    let mut parts = name.split(':');
    let group = parts.next().unwrap_or_default();
    let artifact = parts.next().unwrap_or_default();
    let version = parts.next().unwrap_or_default();
    if group.is_empty() || artifact.is_empty() || version.is_empty() {
        return String::new();
    }
    let classifier = parts.next();
    let file = match classifier {
        Some(classifier) => format!("{artifact}-{version}-{classifier}.jar"),
        None => format!("{artifact}-{version}.jar"),
    };
    format!("{}/{artifact}/{version}/{file}", group.replace('.', "/"))
}

pub async fn fetch_manifest(
    http: &reqwest::Client,
    mirror: &Mirror,
) -> Result<ManifestCache, String> {
    let primary = mirror.manifest_url();
    let official = crate::mirror::OFFICIAL_MANIFEST.to_owned();
    let candidates = if primary == official {
        vec![primary]
    } else {
        vec![primary, official]
    };

    let mut last_error = String::from("版本清单获取失败");
    for url in candidates {
        match http.get(&url).send().await {
            Ok(response) if response.status().is_success() => {
                let text = response
                    .text()
                    .await
                    .map_err(|error| format!("读取版本清单失败：{error}"))?;
                let parsed: serde_json::Value = serde_json::from_str(&text)
                    .map_err(|error| format!("版本清单解析失败：{error}"))?;
                let latest = parsed.get("latest").cloned().unwrap_or_default();
                let entries: Vec<ManifestEntry> =
                    serde_json::from_value(parsed.get("versions").cloned().unwrap_or_default())
                        .map_err(|error| format!("版本清单结构异常：{error}"))?;
                return Ok(ManifestCache {
                    at: Instant::now(),
                    latest_release: string_at(&latest, "release"),
                    latest_snapshot: string_at(&latest, "snapshot"),
                    entries,
                });
            }
            Ok(response) => last_error = format!("HTTP {}（{url}）", response.status()),
            Err(error) => last_error = format!("{error}（{url}）"),
        }
    }
    Err(last_error)
}

pub async fn fetch_versions(
    state: &AppState,
    mirror: &Mirror,
    force: bool,
) -> Result<ManifestView, String> {
    let cached = state
        .cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone();

    let (cache, from_cache) = match cached {
        Some(cache) if !force && cache.at.elapsed() < CACHE_TTL => (cache, true),
        _ => {
            let fresh = fetch_manifest(&state.http, mirror).await?;
            let mut slot = state
                .cache
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            *slot = Some(fresh.clone());
            (fresh, false)
        }
    };

    Ok(ManifestView {
        latest_release: cache.latest_release,
        latest_snapshot: cache.latest_snapshot,
        versions: cache
            .entries
            .iter()
            .map(|entry| VersionEntry {
                id: entry.id.clone(),
                kind: match entry.kind.as_str() {
                    "release" => "正式版".to_owned(),
                    "snapshot" => "快照".to_owned(),
                    "old_beta" => "旧版 Beta".to_owned(),
                    "old_alpha" => "旧版 Alpha".to_owned(),
                    other => other.to_owned(),
                },
                release_time: entry.release_time.clone(),
            })
            .collect(),
        source: mirror.label().to_owned(),
        cached: from_cache,
    })
}

pub async fn fetch_bytes(
    http: &reqwest::Client,
    mirror: &Mirror,
    source: &Source,
) -> Result<Vec<u8>, String> {
    let primary = mirror.resolve(source);
    let official = Mirror {
        kind: MirrorKind::Official,
        base: String::new(),
    }
    .resolve(source);
    let candidates = if primary == official {
        vec![primary]
    } else {
        vec![primary, official]
    };

    let mut last_error = String::from("请求失败");
    for url in candidates {
        match http.get(&url).send().await {
            Ok(response) if response.status().is_success() => {
                return response
                    .bytes()
                    .await
                    .map(|bytes| bytes.to_vec())
                    .map_err(|error| format!("读取响应失败：{error}"));
            }
            Ok(response) => last_error = format!("HTTP {}（{url}）", response.status()),
            Err(error) => last_error = format!("{error}（{url}）"),
        }
    }
    Err(last_error)
}

/// 同步补全计划无法直接 await；由调用方提供一个"当场取回资源索引"的同步函数。
type IndexFetcher<'a> = &'a (dyn Fn(&str, &Path) -> Result<(), String> + Sync);

/// 按已安装的版本 JSON 推导补全计划：不请求版本清单，继承链由 version 合并。
pub fn plan_from_local(game_dir: &Path, version_id: &str) -> Result<Plan, String> {
    plan_from_local_with(game_dir, version_id, None)
}

pub fn plan_from_local_with(
    game_dir: &Path,
    version_id: &str,
    fetch_index: Option<IndexFetcher<'_>>,
) -> Result<Plan, String> {
    let manifest = crate::version::manifest::read(game_dir, version_id)?;
    let (json, jar_id) = (manifest.json, manifest.jar_id);
    let version_dir = game_dir.join("versions").join(version_id);
    let libraries_dir = game_dir.join("libraries");
    let assets_dir = game_dir.join("assets");
    let mut jobs: Vec<Job> = Vec::new();
    let mut natives: Vec<NativeJar> = Vec::new();

    if let Some(client) = json.pointer("/downloads/client") {
        let official = string_at(client, "url");
        if !official.is_empty() {
            jobs.push(Job {
                source: Source::Client {
                    id: jar_id.clone(),
                    official,
                },
                dest: game_dir
                    .join("versions")
                    .join(&jar_id)
                    .join(format!("{jar_id}.jar")),
                size: client
                    .get("size")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0),
                sha1: string_at(client, "sha1"),
            });
        }
    }

    collect_libraries(&json, &libraries_dir, &mut jobs, &mut natives);

    if let Some(file) = json.pointer("/logging/client/file") {
        let name = string_at(file, "id");
        let url = string_at(file, "url");
        if !name.is_empty() && !url.is_empty() {
            jobs.push(Job {
                source: Source::Url(url),
                dest: assets_dir.join("log_configs").join(&name),
                size: file
                    .get("size")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0),
                sha1: string_at(file, "sha1"),
            });
        }
    }

    let mut legacy: Option<LegacyAssets> = None;
    if let Some(asset_index) = json.get("assetIndex") {
        let index_id = string_at(asset_index, "id");
        let official = string_at(asset_index, "url");
        let index_path = assets_dir.join("indexes").join(format!("{index_id}.json"));

        let read_index = || {
            std::fs::read(&index_path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        };
        let mut index = read_index();

        if index.is_none() {
            if let Some(fetch) = fetch_index {
                if !official.is_empty() && fetch(&official, &index_path).is_ok() {
                    index = read_index();
                }
            }
        }

        match index {
            Some(index) => {
                legacy = expand_asset_index(&index, &assets_dir, index_id, &mut jobs);
            }
            None if !official.is_empty() => {
                jobs.push(Job {
                    source: Source::AssetIndex { official },
                    dest: index_path,
                    size: asset_index
                        .get("size")
                        .and_then(serde_json::Value::as_u64)
                        .unwrap_or(0),
                    sha1: string_at(asset_index, "sha1"),
                });
            }
            None => {}
        }
    }

    Ok(Plan {
        version_dir,
        assets_dir,
        jobs,
        natives,
        legacy,
    })
}

fn expand_asset_index(
    index: &serde_json::Value,
    assets_dir: &Path,
    index_id: String,
    jobs: &mut Vec<Job>,
) -> Option<LegacyAssets> {
    let objects_dir = assets_dir.join("objects");
    let mut legacy_objects = Vec::new();
    if let Some(objects) = index.get("objects").and_then(serde_json::Value::as_object) {
        for (name, object) in objects {
            let hash = string_at(object, "hash");
            if hash.len() < 2 {
                continue;
            }
            jobs.push(Job {
                source: Source::Asset { hash: hash.clone() },
                dest: objects_dir.join(&hash[..2]).join(&hash),
                size: object
                    .get("size")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0),
                sha1: hash.clone(),
            });
            legacy_objects.push((name.clone(), hash));
        }
    }

    let virtualize = index
        .get("virtual")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let map_to_resources = index
        .get("map_to_resources")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    if virtualize || map_to_resources {
        return Some(LegacyAssets {
            index_id,
            objects: legacy_objects,
            virtualize,
            map_to_resources,
        });
    }
    None
}

/// 体积不符或文件缺失即视为需要补全；开启校验时按 SHA1 比对，不再限制文件大小。
pub fn job_missing(job: &Job, verify: bool) -> bool {
    let Ok(metadata) = std::fs::metadata(&job.dest) else {
        return true;
    };
    if job.size > 0 && metadata.len() != job.size {
        return true;
    }
    if verify && !job.sha1.is_empty() && job.size > 0 {
        return file_sha1(&job.dest)
            .map(|value| value != job.sha1)
            .unwrap_or(true);
    }
    false
}

pub fn spawn_repair(app: &AppHandle, state: &AppState, version_id: &str) -> Result<(), String> {
    let instance_id = sanitize_instance(version_id)?;

    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    if tasks
        .get(&instance_id)
        .is_some_and(|task| !task.is_terminal())
    {
        return Err(format!("实例 {instance_id} 正在处理中"));
    }
    let task = Arc::new(TaskHandle::named(version_id, &instance_id));
    tasks.insert(instance_id, task.clone());
    drop(tasks);

    let settings = state
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let http = state.http.clone();
    let app_handle = app.clone();

    spawn_heartbeat(app, task.clone());

    tauri::async_runtime::spawn(async move {
        let result = repair_local(&app_handle, &http, &settings, task.clone()).await;
        if let Err(message) = result {
            if task.flag() == RUN {
                task.set_phase(&app_handle, "error", "补全失败");
                if let Ok(mut state) = task.phase.lock() {
                    state.2 = message;
                }
                task.publish(&app_handle);
            }
        }
    });

    Ok(())
}

/// 资源索引缺失时当场取回并在同一轮展开对象；索引文件写入磁盘后由同步计划重读。
async fn plan_for_repair(
    http: &reqwest::Client,
    mirror: &Mirror,
    game_dir: &Path,
    version_id: &str,
) -> Result<Plan, String> {
    let handle = tokio::runtime::Handle::current();
    let http = http.clone();
    let mirror = mirror.clone();
    let game_dir = game_dir.to_path_buf();
    let version_id = version_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let hook = |official: &str, dest: &Path| -> Result<(), String> {
            let source = Source::AssetIndex {
                official: official.to_owned(),
            };
            let bytes = handle.block_on(fetch_bytes(&http, &mirror, &source))?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("创建目录失败：{error}"))?;
            }
            std::fs::write(dest, bytes).map_err(|error| format!("写入资源索引失败：{error}"))
        };
        plan_from_local_with(&game_dir, &version_id, Some(&hook))
    })
    .await
    .map_err(|error| format!("补全计划任务异常：{error}"))?
}

async fn repair_local(
    app: &AppHandle,
    http: &reqwest::Client,
    settings: &Settings,
    task: Arc<TaskHandle>,
) -> Result<(), String> {
    let mirror = Mirror::from_settings(settings);
    let game_dir = PathBuf::from(&settings.game_dir);
    let verify = settings.verify_files;
    let concurrency = settings.connections.max(1) as usize;

    task.set_phase(app, "prepare", "正在核对本地文件");

    let mut plan = plan_for_repair(http, &mirror, &game_dir, &task.version_id).await?;
    let mut round = 0;

    loop {
        let missing: Vec<Job> = plan
            .jobs
            .into_iter()
            .filter(|job| job_missing(job, verify))
            .collect();

        if missing.is_empty() {
            break;
        }
        if round >= 3 {
            return Err("补全后仍有文件缺失，请检查下载源与磁盘空间".to_owned());
        }
        round += 1;

        let total: u64 = missing.iter().map(|job| job.size).sum();
        task.set_totals(total, missing.len() as u32);
        task.set_phase(
            app,
            "download",
            &format!("正在补全 {} 个文件", missing.len()),
        );

        let limits = transfer::Limits::new(settings.connections);
        let results = stream::iter(missing.into_iter().map(|job| {
            let http = http.clone();
            let mirror = mirror.clone();
            let task = task.clone();
            let limits = limits.clone();
            async move { download_job(&http, &mirror, &task, &job, verify, &limits).await }
        }))
        .buffer_unordered(concurrency)
        .collect::<Vec<Result<(), JobError>>>()
        .await;

        if task.flag() != RUN {
            return Ok(());
        }

        let failures: Vec<String> = results
            .into_iter()
            .filter_map(|result| match result {
                Ok(()) => None,
                Err(JobError::Failed(message)) => Some(message),
                Err(JobError::Aborted) => None,
            })
            .collect();

        if !failures.is_empty() {
            return Err(format!(
                "{} 个文件补全失败：{}",
                failures.len(),
                failures.first().cloned().unwrap_or_default()
            ));
        }

        plan = plan_for_repair(http, &mirror, &game_dir, &task.version_id).await?;
    }

    task.set_phase(app, "natives", "正在解压本地库");
    let natives = plan.natives.clone();
    let natives_dir = plan.version_dir.join("natives");
    tokio::task::spawn_blocking(move || extract_natives(&natives, &natives_dir))
        .await
        .map_err(|error| format!("解压任务异常：{error}"))??;

    if let Some(legacy) = plan.legacy.take() {
        let assets_dir = plan.assets_dir.clone();
        let game_for_task = game_dir.clone();
        tokio::task::spawn_blocking(move || {
            materialize_legacy(&assets_dir, &game_for_task, &legacy)
        })
        .await
        .map_err(|error| format!("资源映射任务异常：{error}"))??;
    }

    task.set_phase(app, "done", "文件已补全");
    Ok(())
}

/// 沿 inheritsFrom 链找客户端 jar：加载器实例继承原版，整合包实例可能再套一层加载器。
pub(crate) fn client_jar_present(
    versions_dir: &Path,
    id: &str,
    json: Option<&serde_json::Value>,
) -> bool {
    if versions_dir.join(id).join(format!("{id}.jar")).exists() {
        return true;
    }
    let mut current = json
        .and_then(|value| value.get("inheritsFrom"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    for _ in 0..4 {
        let Some(parent) = current else {
            break;
        };
        if versions_dir
            .join(&parent)
            .join(format!("{parent}.jar"))
            .exists()
        {
            return true;
        }
        let parent_json = versions_dir.join(&parent).join(format!("{parent}.json"));
        current = std::fs::read_to_string(parent_json)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|value| {
                value
                    .get("inheritsFrom")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned)
            });
    }
    false
}

pub fn installed_versions(game_dir: &Path) -> Vec<InstalledVersion> {
    let versions_dir = game_dir.join("versions");
    let Ok(entries) = std::fs::read_dir(&versions_dir) else {
        return Vec::new();
    };

    let mut list = Vec::new();
    for entry in entries.flatten() {
        if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
            continue;
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        let json_path = entry.path().join(format!("{id}.json"));
        if !json_path.exists() {
            continue;
        }
        let json = std::fs::read_to_string(&json_path)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
        // Forge / NeoForge / 整合包实例可能多层继承，客户端 jar 在更上层的原版目录里。
        let has_jar = client_jar_present(&versions_dir, &id, json.as_ref());
        let modified = std::fs::metadata(&json_path)
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs())
            .unwrap_or(0);
        let loader = json
            .as_ref()
            .map(|value| loader_of(game_dir, &id, value))
            .unwrap_or_else(|| "原版".to_owned());
        let game_version = game_version_of(&id, json.as_ref());
        let icon_url = std::fs::read_to_string(entry.path().join("turf.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|value| {
                value
                    .get("iconUrl")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_owned)
            });
        list.push(InstalledVersion {
            id,
            game_version,
            loader,
            has_jar,
            modified,
            icon_url,
        });
    }
    list.sort_by(|left, right| right.modified.cmp(&left.modified));
    list
}

/// 实例 json 里能读出的 Minecraft 版本号。
fn game_version_of(id: &str, json: Option<&serde_json::Value>) -> String {
    let candidate = json
        .and_then(|value| {
            value
                .get("inheritsFrom")
                .or_else(|| value.get("id"))
                .and_then(|value| value.as_str())
        })
        .unwrap_or(id);
    if is_version_number(candidate) {
        return candidate.to_owned();
    }
    version_token(id)
        .or_else(|| version_token(candidate))
        .unwrap_or_else(|| candidate.to_owned())
}

/// 从 `fabric-loader-0.16.9-1.20.1`、`我的世界 1.20.1` 这类串里取最后一段版本号。
fn version_token(text: &str) -> Option<String> {
    text.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|part| part.trim_matches('.'))
        .filter(|part| is_version_number(part))
        .next_back()
        .map(|part| part.to_owned())
}

fn is_version_number(text: &str) -> bool {
    let mut parts = text.split('.');
    let Some(major) = parts.next() else {
        return false;
    };
    if major.is_empty() || !major.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    let rest = parts.collect::<Vec<_>>();
    !rest.is_empty()
        && rest
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

pub(crate) fn loader_of(game_dir: &Path, id: &str, json: &serde_json::Value) -> String {
    // 整合包实例只写 inheritsFrom，加载器的 mainClass/libraries 在父版本里，
    // 沿继承链最多读 4 层，避免把 Fabric 整合包误判成原版。
    let mut probe = String::new();
    let mut current_id = id.to_owned();
    let mut current = json.clone();
    for _ in 0..4 {
        probe.push_str(&current_id);
        probe.push(' ');
        if let Some(value) = current.get("id").and_then(serde_json::Value::as_str) {
            probe.push_str(value);
        }
        probe.push(' ');
        if let Some(value) = current.get("mainClass").and_then(serde_json::Value::as_str) {
            probe.push_str(value);
        }
        probe.push(' ');
        if let Some(libraries) = current
            .get("libraries")
            .and_then(serde_json::Value::as_array)
        {
            for item in libraries {
                if let Some(name) = item.get("name").and_then(serde_json::Value::as_str) {
                    probe.push_str(name);
                    probe.push(' ');
                }
            }
        }
        let Some(parent) = current
            .get("inheritsFrom")
            .and_then(serde_json::Value::as_str)
        else {
            break;
        };
        if parent.contains('/') || parent.contains('\\') {
            break;
        }
        let parent_path = game_dir
            .join("versions")
            .join(parent)
            .join(format!("{parent}.json"));
        let Ok(text) = std::fs::read_to_string(&parent_path) else {
            break;
        };
        let Ok(parent_json) = serde_json::from_str::<serde_json::Value>(&text) else {
            break;
        };
        current_id = parent.to_owned();
        current = parent_json;
    }

    let probe = probe.to_lowercase();
    if probe.contains("neoforge") {
        "NeoForge".to_owned()
    } else if probe.contains("fabric") {
        "Fabric".to_owned()
    } else if probe.contains("quilt") {
        "Quilt".to_owned()
    } else if probe.contains("forge") {
        "Forge".to_owned()
    } else {
        "原版".to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_instance_rejects_windows_reserved_and_trailing() {
        for name in ["CON", "nul", "Aux", "COM1", "lpt9", "con.txt"] {
            assert!(sanitize_instance(name).is_err(), "{name} 应被拒绝");
        }
        assert!(sanitize_instance("Console").is_ok(), "CON 前缀不算保留名");
        assert!(sanitize_instance("COM10").is_ok(), "两位数字不算保留名");
        assert!(sanitize_instance("trail.").is_err());
        assert_eq!(
            sanitize_instance("trail ").expect("首尾空白由 trim 处理"),
            "trail"
        );
        assert_eq!(sanitize_instance(" 正常实例 ").expect("ok"), "正常实例");
    }
    #[test]
    fn sanitize_instance_rejects_path_symbols() {
        assert!(sanitize_instance("我的整合包").is_ok());
        assert!(sanitize_instance("  ").is_err());
        assert!(sanitize_instance("a/b").is_err());
        assert!(sanitize_instance("a\\b").is_err());
        assert!(sanitize_instance("..").is_err());
        assert!(sanitize_instance("a:b").is_err());
    }

    #[test]
    fn game_version_of_prefers_parent_release() {
        let forge = serde_json::json!({ "id": "1.20.1-forge-47.2.0", "inheritsFrom": "1.20.1" });
        assert_eq!(game_version_of("我的世界", Some(&forge)), "1.20.1");

        let vanilla = serde_json::json!({ "id": "1.21.4" });
        assert_eq!(game_version_of("1.21.4", Some(&vanilla)), "1.21.4");

        assert_eq!(
            game_version_of("fabric-loader-0.16.9-1.20.1", None),
            "1.20.1"
        );
        assert_eq!(game_version_of("1.20", None), "1.20");
        // 目录名里没有版本号时原样回传，不猜。
        assert_eq!(game_version_of("我的世界", None), "我的世界");
    }

    #[test]
    fn version_token_skips_loader_versions() {
        assert_eq!(
            version_token("fabric-loader-0.16.9-1.20.1").as_deref(),
            Some("1.20.1")
        );
        assert_eq!(
            version_token("quilt-loader-0.26.0-1.21").as_deref(),
            Some("1.21")
        );
        assert_eq!(version_token("1.7.10").as_deref(), Some("1.7.10"));
        assert_eq!(version_token("no-version-here"), None);
    }

    #[test]
    fn is_version_number_requires_minor() {
        assert!(is_version_number("1.20.1"));
        assert!(is_version_number("1.20"));
        assert!(!is_version_number("1"));
        assert!(!is_version_number("1."));
        assert!(!is_version_number("1.20.x"));
        assert!(!is_version_number(""));
    }

    #[test]
    fn loader_of_detects_loader_without_dir_name() {
        let fabric: serde_json::Value = serde_json::json!({
            "id": "fabric-loader-0.16.9-1.20.1",
            "mainClass": "net.fabricmc.loader.impl.launch.knot.KnotClient",
            "libraries": [{ "name": "net.fabricmc:fabric-loader:0.16.9" }]
        });
        assert_eq!(
            loader_of(std::path::Path::new("."), "我的世界-1", &fabric),
            "Fabric"
        );

        let vanilla: serde_json::Value = serde_json::json!({
            "id": "1.20.1",
            "mainClass": "net.minecraft.client.main.Main",
            "libraries": [{ "name": "com.mojang:authlib:4.0.43" }]
        });
        assert_eq!(
            loader_of(std::path::Path::new("."), "生存服", &vanilla),
            "原版"
        );
    }

    fn temp_case_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("turf-dl-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        dir
    }

    fn version_with_missing_asset_index(game_dir: &Path, version_id: &str) {
        let dir = game_dir.join("versions").join(version_id);
        std::fs::create_dir_all(&dir).expect("创建版本目录");
        let json = serde_json::json!({
            "id": version_id,
            "assetIndex": {
                "id": "test-index",
                "url": "https://example.invalid/assets/indexes/test-index.json",
                "size": 100,
                "sha1": "0000000000000000000000000000000000000000"
            }
        });
        std::fs::write(
            dir.join(format!("{version_id}.json")),
            serde_json::to_vec(&json).expect("序列化版本 JSON"),
        )
        .expect("写入版本 JSON");
    }

    fn is_index_job(job: &Job) -> bool {
        matches!(job.source, Source::AssetIndex { .. })
    }

    // 改动前该用例会失败：旧实现只对 ≤ 4 MB 的文件比对 SHA1。
    #[test]
    fn job_missing_large_file_verifies_sha1() {
        let dir = temp_case_dir("job-missing-large");
        let dest = dir.join("client.jar");
        std::fs::write(&dest, vec![7u8; 5 * 1024 * 1024]).expect("写入 5 MB 文件");
        let size = std::fs::metadata(&dest).expect("读取体积").len();
        let real_sha1 = file_sha1(&dest).expect("计算 SHA1");

        let job = Job {
            source: Source::Url("https://example.invalid/client.jar".to_owned()),
            dest: dest.clone(),
            size,
            sha1: "0000000000000000000000000000000000000000".to_owned(),
        };
        assert!(job_missing(&job, true), "哈希不符的大文件应视为缺失");

        let job = Job {
            sha1: real_sha1,
            ..job
        };
        assert!(!job_missing(&job, true), "哈希一致的大文件应视为完好");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn job_missing_size_missing_and_no_verify() {
        let dir = temp_case_dir("job-missing-basic");
        let dest = dir.join("lib.jar");
        std::fs::write(&dest, b"abcd").expect("写入文件");

        let job = Job {
            source: Source::Url("https://example.invalid/lib.jar".to_owned()),
            dest: dest.clone(),
            size: 3,
            sha1: String::new(),
        };
        assert!(job_missing(&job, false), "体积不等应视为缺失");

        let job = Job {
            dest: dir.join("absent.jar"),
            ..job
        };
        assert!(job_missing(&job, false), "文件不存在应视为缺失");

        let job = Job {
            dest: dest.clone(),
            size: 4,
            sha1: "0000000000000000000000000000000000000000".to_owned(),
            ..job
        };
        assert!(!job_missing(&job, false), "关闭校验时不比哈希");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plan_from_local_with_none_matches_plan_from_local() {
        let dir = temp_case_dir("plan-none");
        version_with_missing_asset_index(&dir, "1.0-test");

        let plain = plan_from_local(&dir, "1.0-test").expect("推导计划");
        let hooked = plan_from_local_with(&dir, "1.0-test", None).expect("推导计划");
        assert_eq!(plain.jobs.len(), hooked.jobs.len());
        assert!(plain.jobs.iter().any(is_index_job), "应入队索引下载任务");
        assert!(
            hooked.jobs.iter().any(is_index_job),
            "无钩子时应入队索引下载任务"
        );

        let missing = plan_from_local(&dir, "absent-version").err();
        let missing_hooked = plan_from_local_with(&dir, "absent-version", None).err();
        assert_eq!(missing, missing_hooked);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plan_from_local_with_hook_expands_objects_in_single_round() {
        let dir = temp_case_dir("plan-hook-ok");
        version_with_missing_asset_index(&dir, "1.0-test");

        let hash = "0123456789abcdef0123456789abcdef01234567";
        let index_json = serde_json::json!({
            "objects": { "a/b.png": { "hash": hash, "size": 3 } }
        });
        let hook = |_official: &str, dest: &Path| -> Result<(), String> {
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            std::fs::write(dest, serde_json::to_vec(&index_json).expect("序列化索引"))
                .map_err(|error| error.to_string())
        };

        let plan = plan_from_local_with(&dir, "1.0-test", Some(&hook)).expect("推导计划");
        let object_dest = dir
            .join("assets")
            .join("objects")
            .join(&hash[..2])
            .join(hash);
        assert!(
            plan.jobs.iter().any(|job| job.dest == object_dest),
            "应包含资源对象任务"
        );
        assert!(
            !plan.jobs.iter().any(is_index_job),
            "索引已当场取回，不应再入队索引下载任务"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plan_from_local_with_failed_hook_queues_index() {
        let dir = temp_case_dir("plan-hook-fail");
        version_with_missing_asset_index(&dir, "1.0-test");

        let hook = |_official: &str, _dest: &Path| -> Result<(), String> {
            Err("网络不可达".to_owned())
        };
        let plan = plan_from_local_with(&dir, "1.0-test", Some(&hook)).expect("推导计划");
        assert!(
            plan.jobs.iter().any(is_index_job),
            "钩子失败时应退回入队索引下载任务"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
