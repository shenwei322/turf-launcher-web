use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, AtomicU64, AtomicU8, Ordering},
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
    pub loader: String,
    pub has_jar: bool,
    pub modified: u64,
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
    phase: Mutex<(String, String, String)>,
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
            phase: Mutex::new((
                "prepare".to_owned(),
                "正在获取版本信息".to_owned(),
                String::new(),
            )),
        }
    }

    fn flag(&self) -> u8 {
        self.flag.load(Ordering::SeqCst)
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

    pub fn set_totals(&self, bytes: u64, files: u32) {
        self.total_bytes.store(bytes, Ordering::Relaxed);
        self.total_files.store(files, Ordering::Relaxed);
    }

    pub fn progress(&self) -> TaskProgress {
        let (phase, message, error) = self.phase.lock().unwrap_or_else(|e| e.into_inner()).clone();
        TaskProgress {
            task_id: self.task_id.clone(),
            version_id: self.version_id.clone(),
            instance_id: self.instance_id.clone(),
            phase,
            done_bytes: self.done_bytes.load(Ordering::Relaxed),
            total_bytes: self.total_bytes.load(Ordering::Relaxed),
            done_files: self.done_files.load(Ordering::Relaxed),
            total_files: self.total_files.load(Ordering::Relaxed),
            speed: self.speed.load(Ordering::Relaxed),
            message,
            error,
        }
    }

    fn publish(&self, app: &AppHandle) {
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
    Ok(name.to_owned())
}

pub fn start(app: &AppHandle, state: &AppState, version_id: &str) -> Result<(), String> {
    start_named(app, state, version_id, version_id)
}

pub fn start_named(
    app: &AppHandle,
    state: &AppState,
    version_id: &str,
    instance_id: &str,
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
    task.set_phase(app, "paused", "已暂停");
    Ok(())
}

pub fn cancel(app: &AppHandle, state: &AppState, task_id: &str) -> Result<(), String> {
    let mut tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let Some(task) = tasks.get(task_id).cloned() else {
        return Ok(());
    };
    task.flag.store(CANCEL, Ordering::SeqCst);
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
    tauri::async_runtime::spawn(async move {
        let result = run_install(app_handle.clone(), http, settings, task.clone()).await;
        if let Err(message) = result {
            if task.flag() == RUN {
                task.set_phase(&app_handle, "error", "下载失败");
                if let Ok(mut state) = task.phase.lock() {
                    state.2 = message;
                }
                task.publish(&app_handle);
            } else if task.flag() == PAUSE {
                task.set_phase(&app_handle, "paused", "已暂停");
            }
        }
    });
}

fn spawn_heartbeat(app: &AppHandle, task: Arc<TaskHandle>) {
    let heartbeat = task.clone();
    let heartbeat_app = app.clone();

    tauri::async_runtime::spawn(async move {
        let mut previous = 0u64;
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let progress = heartbeat.progress();
            if matches!(
                progress.phase.as_str(),
                "done" | "error" | "cancelled" | "paused"
            ) {
                heartbeat.publish(&heartbeat_app);
                break;
            }
            let current = progress.done_bytes;
            heartbeat
                .speed
                .store(current.saturating_sub(previous) * 4, Ordering::Relaxed);
            previous = current;
            heartbeat.publish(&heartbeat_app);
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
        match download_job(&http, &mirror, &task, &job, settings.verify_files).await {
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
) -> Result<Plan, String> {
    let instance_id = sanitize_instance(instance_id)?;
    let cache = fetch_manifest(http, mirror).await?;
    let entry = cache
        .entries
        .iter()
        .find(|entry| entry.id == version_id)
        .cloned()
        .ok_or_else(|| format!("版本 {version_id} 不在清单中"))?;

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
    fs::create_dir_all(&version_dir)
        .await
        .map_err(|error| format!("创建版本目录失败：{error}"))?;
    fs::write(
        version_dir.join(format!("{instance_id}.json")),
        &version_json,
    )
    .await
    .map_err(|error| format!("写入版本 JSON 失败：{error}"))?;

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

    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        let dest = libraries_dir.join(&job.path);
        async move {
            let entry = Job {
                source: Source::Url(job.url),
                dest,
                size: job.size,
                sha1: job.sha1,
            };
            download_job(&http, &mirror, &task, &entry, verify).await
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

    let total_bytes: u64 = jobs.iter().map(|job| job.size).sum();
    task.set_totals(total_bytes, jobs.len() as u32);
    task.set_phase(&app, "download", "正在下载游戏文件");

    let concurrency = settings.connections.max(1) as usize;
    let verify = settings.verify_files;
    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        async move { download_job(&http, &mirror, &task, &job, verify).await }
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
        match transfer(http, active, task, job).await {
            Ok(()) => {
                task.done_files.fetch_add(1, Ordering::Relaxed);
                return Ok(());
            }
            Err(JobError::Aborted) => return Err(JobError::Aborted),
            Err(JobError::Failed(message)) => {
                if attempt >= 3 {
                    return Err(JobError::Failed(format!(
                        "{}：{message}",
                        job.dest.display()
                    )));
                }
                tokio::time::sleep(Duration::from_millis(300 * attempt)).await;
            }
        }
    }
}

async fn transfer(
    http: &reqwest::Client,
    mirror: &Mirror,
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

    let url = mirror.resolve(&job.source);
    let mut request = http.get(&url);
    if resumable {
        request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let response = request
        .send()
        .await
        .map_err(|error| JobError::Failed(format!("请求失败：{error}")))?;
    let status = response.status();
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
    while let Some(chunk) = stream.next().await {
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
        let has_jar = entry.path().join(format!("{id}.jar")).exists();
        let modified = std::fs::metadata(&json_path)
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs())
            .unwrap_or(0);
        let loader = std::fs::read_to_string(&json_path)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .map(|json| loader_of(&id, &json))
            .unwrap_or_else(|| "原版".to_owned());
        list.push(InstalledVersion {
            id,
            loader,
            has_jar,
            modified,
        });
    }
    list.sort_by(|left, right| right.modified.cmp(&left.modified));
    list
}

fn loader_of(id: &str, json: &serde_json::Value) -> String {
    // 实例名可自定义，不能靠目录名判断加载器；优先看 mainClass 与 libraries 的包名。
    let haystack = format!(
        "{} {} {}",
        id,
        json.get("id")
            .and_then(|value| value.as_str())
            .unwrap_or_default(),
        json.get("mainClass")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
    )
    .to_lowercase();
    let libraries = json
        .get("libraries")
        .and_then(|value| value.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|item| item.get("name").and_then(|value| value.as_str()))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
        .to_lowercase();
    let probe = format!("{haystack} {libraries}");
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
    fn sanitize_instance_rejects_path_symbols() {
        assert!(sanitize_instance("我的整合包").is_ok());
        assert!(sanitize_instance("  ").is_err());
        assert!(sanitize_instance("a/b").is_err());
        assert!(sanitize_instance("a\\b").is_err());
        assert!(sanitize_instance("..").is_err());
        assert!(sanitize_instance("a:b").is_err());
    }

    #[test]
    fn loader_of_detects_loader_without_dir_name() {
        let fabric: serde_json::Value = serde_json::json!({
            "id": "fabric-loader-0.16.9-1.20.1",
            "mainClass": "net.fabricmc.loader.impl.launch.knot.KnotClient",
            "libraries": [{ "name": "net.fabricmc:fabric-loader:0.16.9" }]
        });
        assert_eq!(loader_of("我的世界-1", &fabric), "Fabric");

        let vanilla: serde_json::Value = serde_json::json!({
            "id": "1.20.1",
            "mainClass": "net.minecraft.client.main.Main",
            "libraries": [{ "name": "com.mojang:authlib:4.0.43" }]
        });
        assert_eq!(loader_of("生存服", &vanilla), "原版");
    }
}
