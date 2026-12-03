//! 整合包：识别格式、解析清单、导入为实例。
//!
//! 已完成 Modrinth（`.mrpack`）的完整导入：清单里的文件直达链接 + `overrides/`
//! 覆盖目录。CurseForge 的 zip 只有 `manifest.json`（projectID/fileID），需要
//! CurseForge API 才能换出下载地址，暂列"可识别、不可导入"；FTB 在 Qomicex 里是
//! 平台源（API 拉取），不是 zip 格式，同样不在本次范围。

use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
};

use futures_util::{stream, StreamExt};
use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;
use zip::ZipArchive;

use crate::{
    curseforge,
    download::{self, DownloadLimits, Job, ProgressSink, TaskHandle},
    loader,
    mirror::{Mirror, Source},
    settings::Settings,
    AppState,
};

const INDEX: &str = "modrinth.index.json";
const OVERRIDES: &str = "overrides/";
const MAX_OVERRIDE_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// 与 `AppState.tasks` 是同一张表：导入任务注册进去才能被取消、被 `list_downloads` 看到。
pub type TaskTable = Arc<Mutex<HashMap<String, Arc<TaskHandle>>>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PackFormat {
    Mrpack,
    CurseForge,
    Unsupported,
}

#[derive(Debug, Clone)]
pub struct PackFile {
    pub path: String,
    pub url: String,
    pub sha1: String,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct PackPlan {
    pub name: String,
    pub version: String,
    pub game_version: String,
    /// `fabric-loader-0.16.9` / `forge-47.4.0` 这类依赖标识，空表示原版。
    pub loader: String,
    pub files: Vec<PackFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackPreview {
    pub format: String,
    pub name: String,
    pub version: String,
    pub game_version: String,
    pub loader: String,
    pub files: usize,
    /// 覆盖目录里的文件数：导入时会原样落盘，预览阶段先给出体量预期。
    pub overrides: usize,
    pub importable: bool,
    /// CurseForge 包必须先配置 API Key 才能解析文件。
    pub requires_api_key: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub instance_id: String,
    pub files: usize,
    pub overrides: usize,
    /// CurseForge 里 `required: false` 的可选模组，按清单声明跳过。
    pub skipped: usize,
    /// 作者禁止第三方下载或文件接口失败而跳过的文件名，便于用户手动补齐。
    pub skipped_files: Vec<String>,
}

pub fn detect(path: &Path) -> Result<PackFormat, String> {
    let mut archive = open(path)?;
    let format = if archive.by_name(INDEX).is_ok() {
        PackFormat::Mrpack
    } else if archive.by_name("manifest.json").is_ok() {
        PackFormat::CurseForge
    } else {
        PackFormat::Unsupported
    };
    Ok(format)
}

fn open(path: &Path) -> Result<ZipArchive<fs::File>, String> {
    let file = fs::File::open(path).map_err(|error| format!("打开整合包失败：{error}"))?;
    ZipArchive::new(file).map_err(|error| format!("读取整合包失败：{error}"))
}

pub fn preview(path: &Path, has_curseforge_key: bool) -> Result<PackPreview, String> {
    let format = detect(path)?;
    match format {
        PackFormat::Mrpack => {
            let plan = parse_mrpack(path)?;
            Ok(PackPreview {
                format: "mrpack".to_owned(),
                name: plan.name,
                version: plan.version,
                game_version: plan.game_version,
                loader: plan.loader,
                files: plan.files.len(),
                overrides: count_overrides(path, OVERRIDES),
                importable: true,
                requires_api_key: false,
            })
        }
        PackFormat::CurseForge => {
            let pack = parse_curseforge(path)?;
            let overrides = count_overrides(path, &pack.overrides);
            Ok(PackPreview {
                format: "curseforge".to_owned(),
                name: pack.name,
                version: pack.version,
                game_version: pack.game_version,
                loader: pack.loader,
                files: pack.files.len(),
                overrides,
                importable: has_curseforge_key,
                requires_api_key: true,
            })
        }
        PackFormat::Unsupported => Err("无法识别的整合包格式".to_owned()),
    }
}

/// 数覆盖目录里的文件。只读中央目录，不逐条解压，几百 MB 的包也是毫秒级。
fn count_overrides(path: &Path, prefix: &str) -> usize {
    let Ok(archive) = open(path) else {
        return 0;
    };
    archive
        .file_names()
        .filter(|name| name.starts_with(prefix) && !name.ends_with('/'))
        .count()
}

pub fn parse_mrpack(path: &Path) -> Result<PackPlan, String> {
    let mut archive = open(path)?;
    let text = read_entry(&mut archive, INDEX)?;
    parse_mrpack_index(&text)
}

fn parse_mrpack_index(text: &str) -> Result<PackPlan, String> {
    let json: Value =
        serde_json::from_str(text).map_err(|error| format!("解析 mrpack 清单失败：{error}"))?;

    let name = string(&json, "name").unwrap_or("整合包");
    let version = string(&json, "versionId").unwrap_or("1.0.0");
    let dependencies = json
        .get("dependencies")
        .and_then(Value::as_object)
        .ok_or("mrpack 清单缺少 dependencies")?;
    let game_version = dependencies
        .get("minecraft")
        .and_then(Value::as_str)
        .ok_or("mrpack 清单缺少 dependencies.minecraft")?;

    let loader = ["neoforge", "forge", "quilt-loader", "fabric-loader"]
        .iter()
        .find_map(|key| {
            dependencies
                .get(*key)
                .and_then(Value::as_str)
                .map(|value| format!("{key}-{value}"))
        })
        .unwrap_or_default();

    let files = json
        .get("files")
        .and_then(Value::as_array)
        .ok_or("mrpack 清单缺少 files")?
        .iter()
        .filter_map(|entry| {
            let path = entry.get("path").and_then(Value::as_str)?;
            let url = entry
                .get("downloads")
                .and_then(Value::as_array)
                .and_then(|list| list.first())
                .and_then(Value::as_str)?;
            let sha1 = entry
                .pointer("/hashes/sha1")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let size = entry.get("fileSize").and_then(Value::as_u64).unwrap_or(0);
            Some(PackFile {
                path: path.to_owned(),
                url: url.to_owned(),
                sha1: sha1.to_owned(),
                size,
            })
        })
        .collect::<Vec<_>>();

    if files.is_empty() {
        return Err("mrpack 清单里没有可下载文件".to_owned());
    }

    Ok(PackPlan {
        name: name.to_owned(),
        version: version.to_owned(),
        game_version: game_version.to_owned(),
        loader,
        files,
    })
}

fn string<'a>(json: &'a Value, key: &str) -> Option<&'a str> {
    json.get(key).and_then(Value::as_str)
}

fn read_entry(archive: &mut ZipArchive<fs::File>, name: &str) -> Result<String, String> {
    let mut entry = archive
        .by_name(name)
        .map_err(|error| format!("整合包缺少 {name}：{error}"))?;
    let mut text = String::new();
    entry
        .read_to_string(&mut text)
        .map_err(|error| format!("读取 {name} 失败：{error}"))?;
    Ok(text)
}

/// 只允许普通相对路径；`..`、盘符、根路径一律拒绝，防止解压越出实例目录。
pub(crate) fn safe_relative(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() {
        return Err("整合包包含空路径".to_owned());
    }
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return Err(format!("整合包包含非法路径：{value}")),
        }
    }
    if out.as_os_str().is_empty() {
        return Err(format!("整合包包含非法路径：{value}"));
    }
    Ok(out)
}

/// 一次导入的目标落位信息。`dir` 是 `<gameDir>/versions/<instanceId>/`。
struct ImportTarget {
    instance_id: String,
    dir: PathBuf,
    game_dir: PathBuf,
}

pub async fn import(
    app: &AppHandle,
    state: &AppState,
    report: download::ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    path: &Path,
    instance_name: Option<&str>,
    icon_url: Option<&str>,
    tasks: &TaskTable,
) -> Result<ImportReport, String> {
    match detect(path)? {
        PackFormat::Mrpack => {
            import_mrpack(
                app,
                state,
                report,
                http,
                settings,
                path,
                instance_name,
                icon_url,
                tasks,
            )
            .await
        }
        PackFormat::CurseForge => {
            import_curseforge(
                app,
                state,
                report,
                http,
                settings,
                path,
                instance_name,
                icon_url,
                tasks,
            )
            .await
        }
        PackFormat::Unsupported => Err("无法识别的整合包格式".to_owned()),
    }
}

/// 找一个真正可写的暂存目录：游戏目录、配置目录与 TEMP 都可能被 ACL 或安全软件限制。
fn pack_staging_dir(settings: &Settings) -> Result<PathBuf, String> {
    let mut candidates = vec![
        crate::settings::config_dir().join("packs"),
        Path::new(&settings.game_dir).join(".turf").join("packs"),
    ];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("turf-packs"));
        }
    }
    candidates.push(std::env::temp_dir().join("turf-launcher").join("packs"));

    let mut errors = Vec::new();
    for dir in candidates {
        if let Err(error) = fs::create_dir_all(&dir) {
            errors.push(format!("{}：{error}", dir.display()));
            continue;
        }
        // 目录存在不代表能创建文件，写一个唯一命名的探针再决定。
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        let probe = dir.join(format!(".write-probe-{}-{stamp}", std::process::id()));
        match fs::write(&probe, b"ok").and_then(|_| fs::remove_file(&probe)) {
            Ok(()) => return Ok(dir),
            Err(error) => errors.push(format!("{}：{error}", dir.display())),
        }
    }
    Err(format!("找不到可写的整合包临时目录：{}", errors.join("；")))
}

/// 每次下载用独立文件名，避免上次失败留下的 `.part` 句柄把新任务挡在打开阶段。
fn staging_file_name(name: &str) -> String {
    let original = Path::new(name);
    let stem = original
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "pack".to_owned());
    let stem: String = stem.chars().take(80).collect();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or(0);
    match original.extension() {
        Some(ext) if !ext.is_empty() => {
            format!("{stem}-{stamp}.{}", ext.to_string_lossy())
        }
        _ => format!("{stem}-{stamp}"),
    }
}

/// 下载整合包文件后直接导入：先落临时目录，导入结束（无论成败）都删掉。
pub async fn install_from_url(
    app: &AppHandle,
    state: &AppState,
    report: download::ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    url: &str,
    file_name: &str,
    sha1: &str,
    size: u64,
    instance_name: Option<&str>,
    icon_url: Option<&str>,
    tasks: &TaskTable,
) -> Result<ImportReport, String> {
    let name = Path::new(file_name)
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.trim().is_empty())
        .ok_or("整合包文件名无效")?;
    let dir = pack_staging_dir(settings)?;
    let path = dir.join(staging_file_name(&name));

    let task = Arc::new(TaskHandle::named(&name, &format!("pack:{name}")));
    {
        let table = tasks.lock().unwrap_or_else(|error| error.into_inner());
        if table.get(&task.task_id).is_some_and(|existing| {
            !matches!(
                existing.progress().phase.as_str(),
                "done" | "error" | "cancelled"
            )
        }) {
            return Err("该整合包已经在安装中".to_owned());
        }
    }
    task.set_phase_without_app("download", "正在下载整合包文件");
    task.set_totals(size, 1);
    tasks
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(task.task_id.clone(), task.clone());
    download::spawn_reporter(task.clone(), report.clone());

    let mirror = Mirror::from_settings(settings);
    let limits = DownloadLimits::new(settings.connections);
    let job = Job {
        source: Source::Url(url.to_owned()),
        dest: path.clone(),
        size,
        sha1: sha1.to_owned(),
    };
    let result =
        download::download_job(http, &mirror, &task, &job, settings.verify_files, &limits).await;

    match result {
        Ok(()) => task.set_phase_without_app("done", "整合包已下载"),
        Err(download::JobError::Aborted) => {
            let _ = fs::remove_file(&path);
            return Err("整合包下载已中止".to_owned());
        }
        Err(download::JobError::Failed(message)) => {
            task.set_phase_error("error", "整合包下载失败", &message);
            tokio::time::sleep(std::time::Duration::from_millis(600)).await;
            let _ = fs::remove_file(&path);
            return Err(message);
        }
    }
    tasks
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(&task.task_id);

    // MCIM 镜像不要求 API Key，CurseForge 整合包预览始终可用。
    let has_key = true;
    let preview = match preview(&path, has_key) {
        Ok(preview) => preview,
        Err(error) => {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
    };
    if !preview.importable {
        let _ = fs::remove_file(&path);
        return Err(if preview.requires_api_key {
            "CurseForge 整合包需要先在「设置 → 下载与网络」填写 curseforgeApiKey".to_owned()
        } else {
            "该格式只能识别，暂不支持导入".to_owned()
        });
    }

    let result = import(
        app,
        state,
        report,
        http,
        settings,
        &path,
        instance_name,
        icon_url,
        tasks,
    )
    .await;
    let _ = fs::remove_file(&path);
    result
}

/// 导入收尾：推进终态让 500ms 心跳停掉，并立刻把终态发给前端；失败或取消时
/// 删掉本次新建的实例目录，避免实例列表里留下半成品。
async fn settle_import(
    task: &Arc<TaskHandle>,
    report: &ProgressSink,
    target: &ImportTarget,
    created: bool,
    outcome: &Result<ImportReport, String>,
) {
    match outcome {
        Ok(_) => task.set_phase_without_app("done", "导入完成"),
        Err(message) if task.cancelled() => {
            task.set_phase_error("cancelled", "已取消导入", message);
        }
        Err(message) => task.set_phase_error("error", "导入失败", message),
    }
    report(task.progress());
    if outcome.is_err() && created {
        let dir = target.dir.clone();
        let _ = tokio::task::spawn_blocking(move || fs::remove_dir_all(dir)).await;
    }
}

/// 整合包名来自第三方清单，可能带冒号、斜杠等非法字符；自动命名时先清洗，
/// 清洗后仍被 Windows 拒绝（保留名、超长）就退回带后缀的可用名字。
fn pack_instance_name(raw: &str) -> String {
    let mut cleaned: String = raw
        .chars()
        .map(|value| {
            if value.is_control()
                || matches!(value, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '-'
            } else {
                value
            }
        })
        .collect();
    cleaned = cleaned
        .trim()
        .trim_end_matches(['.', ' '])
        .trim()
        .to_owned();
    if cleaned.is_empty() {
        cleaned = "整合包".to_owned();
    }
    // 给保留名后缀 `-pack` 留出 5 个字符，避免截断后又超过 64 字符上限。
    if cleaned.chars().count() > 58 {
        cleaned = cleaned.chars().take(58).collect();
    }
    match download::sanitize_instance(&cleaned) {
        Ok(name) => name,
        Err(_) => format!("{cleaned}-pack"),
    }
}

/// 重名时自动加 `-2`、`-3`：整合包导入不该因为目录撞名让用户停下来改名。
fn unique_instance(game_dir: &Path, requested: &str) -> Result<String, String> {
    let base = pack_instance_name(requested);
    let versions = game_dir.join("versions");
    let taken = |id: &str| versions.join(id).exists();
    if !taken(&base) {
        return Ok(base);
    }
    for index in 2..1000 {
        let candidate = format!("{base}-{index}");
        if !taken(&candidate) {
            return Ok(candidate);
        }
    }
    Err(format!("实例名 {base} 的重名副本过多，请清理后再试"))
}

fn loader_label(kind: &str) -> &'static str {
    match kind {
        "fabric" => "Fabric",
        "quilt" => "Quilt",
        "forge" => "Forge",
        "neoforge" => "NeoForge",
        _ => "原版",
    }
}

/// 整合包里的加载器标识有两种写法：mrpack 的 `fabric-loader-0.16.9` 与
/// CurseForge 的 `forge-14.23.5.2860`，旧 CurseForge 包还会带游戏版本前缀。
fn split_loader(raw: &str, game_version: &str) -> Option<(String, String)> {
    let lower = raw.trim().to_ascii_lowercase();
    let (kind, rest) = [
        ("fabric", "fabric-loader-", "fabric-"),
        ("quilt", "quilt-loader-", "quilt-"),
        ("neoforge", "neoforge-", "neoforge-"),
        ("forge", "forge-", "forge-"),
    ]
    .iter()
    .find_map(|(kind, long, short)| {
        lower
            .strip_prefix(long)
            .or_else(|| lower.strip_prefix(short))
            .map(|rest| (*kind, rest))
    })?;
    let version = rest
        .strip_prefix(&format!("{game_version}-"))
        .unwrap_or(rest)
        .to_owned();
    if version.is_empty() {
        None
    } else {
        Some((kind.to_owned(), version))
    }
}

async fn wait_task(state: &AppState, task_id: &str) -> Result<(), String> {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(60 * 60);
    loop {
        let progress = {
            let tasks = state
                .tasks
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            tasks.get(task_id).map(|task| task.progress())
        };
        match progress {
            Some(progress) => match progress.phase.as_str() {
                "done" => return Ok(()),
                "error" => {
                    return Err(if progress.error.is_empty() {
                        format!("{task_id} 下载失败")
                    } else {
                        progress.error
                    })
                }
                "cancelled" => return Err(format!("{task_id} 下载已取消")),
                _ => {}
            },
            // 任务可能刚被「清除已完成」清掉，交给调用方按文件系统判断结果。
            None => return Ok(()),
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(format!("{task_id} 下载超时，请到下载任务查看"));
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
}

async fn ensure_vanilla(
    app: &AppHandle,
    state: &AppState,
    settings: &Settings,
    game_version: &str,
    task: Option<&Arc<TaskHandle>>,
) -> Result<(), String> {
    let version_dir = Path::new(&settings.game_dir)
        .join("versions")
        .join(game_version);
    if version_dir.join(format!("{game_version}.json")).is_file()
        && version_dir.join(format!("{game_version}.jar")).is_file()
    {
        return Ok(());
    }
    if let Some(task) = task {
        task.set_phase_without_app("prepare", &format!("正在下载原版 {game_version}"));
    }

    // 用户可能已经在下载中心排了同一个版本，等现成任务而不是再开一份。
    let pending = {
        let tasks = state
            .tasks
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        tasks.get(game_version).map(|task| task.progress().phase)
    };
    if let Some(phase) = pending {
        if !matches!(phase.as_str(), "done" | "error" | "cancelled") {
            wait_task(state, game_version).await?;
            return check_vanilla(&version_dir, game_version);
        }
    }

    download::start_named(app, state, game_version, game_version, false)?;
    wait_task(state, game_version).await?;
    check_vanilla(&version_dir, game_version)
}

fn check_vanilla(version_dir: &Path, game_version: &str) -> Result<(), String> {
    if version_dir.join(format!("{game_version}.json")).is_file()
        && version_dir.join(format!("{game_version}.jar")).is_file()
    {
        return Ok(());
    }
    Err(format!("{game_version} 下载未完成，请到下载任务查看"))
}

/// 读取实例的父版本；原版实例没有 `inheritsFrom`。
fn instance_parent(game_dir: &Path, id: &str) -> Option<String> {
    let path = game_dir
        .join("versions")
        .join(id)
        .join(format!("{id}.json"));
    let text = fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    let parent = json
        .get("inheritsFrom")
        .and_then(serde_json::Value::as_str)?;
    // 版本 JSON 来自第三方整合包/用户文件，父版本只允许是同级目录名。
    if parent.contains('/') || parent.contains('\\') {
        return None;
    }
    Some(parent.to_owned())
}

/// 只有直接继承原版的实例才能当整合包的基础版本。整合包实例继承另一个
/// 加载器实例，复用它会把两个整合包套在一起，加载器和 mod 都会串。
fn is_base_instance(game_dir: &Path, id: &str, game_version: &str) -> bool {
    match instance_parent(game_dir, id) {
        Some(parent) => parent == game_version,
        None => id == game_version,
    }
}

/// 整合包要求的游戏版本与加载器：已装同版本同加载器的实例直接复用，
/// 否则先补原版再装加载器，返回导入时要继承的版本 id。
pub async fn ensure_base(
    app: &AppHandle,
    state: &AppState,
    http: &reqwest::Client,
    settings: &Settings,
    game_version: &str,
    pack_loader: &str,
    task: Option<&Arc<TaskHandle>>,
) -> Result<String, String> {
    let game_version = game_version.trim();
    if game_version.is_empty() {
        return Err("整合包没有声明游戏版本".to_owned());
    }
    let game_dir = PathBuf::from(&settings.game_dir);
    let wanted = split_loader(pack_loader, game_version);
    let installed = download::installed_versions(&game_dir);

    match &wanted {
        Some((kind, _)) => {
            let label = loader_label(kind);
            if let Some(entry) = installed.iter().find(|entry| {
                entry.game_version == game_version
                    && entry.loader == label
                    && entry.has_jar
                    && is_base_instance(&game_dir, &entry.id, game_version)
            }) {
                return Ok(entry.id.clone());
            }
        }
        None => {
            if let Some(entry) = installed.iter().find(|entry| {
                entry.id == game_version
                    && entry.has_jar
                    && is_base_instance(&game_dir, &entry.id, game_version)
            }) {
                return Ok(entry.id.clone());
            }
        }
    }

    ensure_vanilla(app, state, settings, game_version, task).await?;

    match wanted {
        Some((kind, version)) => {
            if let Some(task) = task {
                task.set_phase_without_app(
                    "prepare",
                    &format!("正在安装 {} 加载器 {version}", loader_label(&kind)),
                );
            }
            let mirror = Mirror::from_settings(settings);
            loader::install(http, &mirror, settings, &kind, game_version, &version, None).await
        }
        None => Ok(game_version.to_owned()),
    }
}

fn prepare_named(
    game_dir: &Path,
    base_version: &str,
    instance_id: &str,
) -> Result<(ImportTarget, bool), String> {
    let base_json = game_dir
        .join("versions")
        .join(base_version)
        .join(format!("{base_version}.json"));
    if !base_json.is_file() {
        return Err(format!(
            "基础版本 {base_version} 未安装；请先安装对应游戏版本与加载器"
        ));
    }
    let versions_dir = game_dir.join("versions");
    // 游戏目录可能被设置成只读位置，先单独探一次，报错能指到目录而不是实例名。
    fs::create_dir_all(&versions_dir)
        .map_err(|error| format!("游戏目录不可写（{}）：{error}", versions_dir.display()))?;
    let dir = versions_dir.join(instance_id);
    if dir.join(format!("{instance_id}.json")).is_file() {
        return Err(format!("实例 {instance_id} 已存在，请换一个实例名"));
    }
    let created = !dir.exists();
    fs::create_dir_all(&dir)
        .map_err(|error| format!("创建实例目录失败（{}）：{error}", dir.display()))?;
    let json = serde_json::json!({
        "id": instance_id,
        "inheritsFrom": base_version,
        "type": "release",
    });
    fs::write(
        dir.join(format!("{instance_id}.json")),
        serde_json::to_string_pretty(&json).map_err(|error| format!("写入实例失败：{error}"))?,
    )
    .map_err(|error| format!("写入实例失败（{}）：{error}", dir.display()))?;
    Ok((
        ImportTarget {
            instance_id: instance_id.to_owned(),
            dir,
            game_dir: game_dir.to_path_buf(),
        },
        created,
    ))
}

async fn import_mrpack(
    app: &AppHandle,
    state: &AppState,
    report: download::ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    path: &Path,
    instance_name: Option<&str>,
    icon_url: Option<&str>,
    tasks: &TaskTable,
) -> Result<ImportReport, String> {
    let plan = parse_mrpack(path)?;
    let game_dir = PathBuf::from(&settings.game_dir);
    let instance_id = unique_instance(&game_dir, instance_name.unwrap_or(&plan.name))?;
    let task = Arc::new(TaskHandle::new(&instance_id));
    tasks
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(instance_id.clone(), task.clone());
    download::spawn_reporter(task.clone(), report.clone());
    task.set_phase_without_app("prepare", "正在准备游戏版本与加载器");
    report(task.progress());

    let base_version = match ensure_base(
        app,
        state,
        http,
        settings,
        &plan.game_version,
        &plan.loader,
        Some(&task),
    )
    .await
    {
        Ok(base) => base,
        Err(error) => {
            task.set_phase_error("error", "准备游戏版本失败", &error);
            report(task.progress());
            return Err(error);
        }
    };
    let (target, created) = match prepare_named(&game_dir, &base_version, &instance_id) {
        Ok(value) => value,
        Err(error) => {
            task.set_phase_error("error", "创建实例失败", &error);
            report(task.progress());
            return Err(error);
        }
    };

    let outcome = run_mrpack(
        &task, &report, http, settings, path, &plan, &target, icon_url,
    )
    .await;
    settle_import(&task, &report, &target, created, &outcome).await;
    outcome
}

async fn run_mrpack(
    task: &Arc<TaskHandle>,
    report: &ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    path: &Path,
    plan: &PackPlan,
    target: &ImportTarget,
    icon_url: Option<&str>,
) -> Result<ImportReport, String> {
    let mirror = Mirror::from_settings(settings);
    let limits = DownloadLimits::new(settings.connections);
    task.restart_phase(
        "download",
        "正在下载整合包文件",
        plan.files.iter().map(|file| file.size).sum(),
        plan.files.len() as u32,
    );
    report(task.progress());
    let concurrency = settings.connections.clamp(1, 4) as usize;
    let total_files = plan.files.len();

    // cloned() 而不是 iter()：闭包返回的 async 块要捕获 owned 值，
    // 直接捕获 `&PackFile` 会落进 map 的高阶生命周期（for<'a>）而编译不过。
    let results = stream::iter(plan.files.iter().cloned().map(|file| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        let limits = limits.clone();
        let root = target.dir.clone();
        let file = file.clone();
        async move {
            let relative = safe_relative(&file.path)?;
            let job = Job {
                source: Source::Url(file.url),
                dest: root.join(relative),
                size: file.size,
                sha1: file.sha1,
            };
            match download::download_job(
                &http,
                &mirror,
                &task,
                &job,
                settings.verify_files,
                &limits,
            )
            .await
            {
                Ok(()) => Ok::<(), String>(()),
                Err(download::JobError::Aborted) => Err("导入已中止".to_owned()),
                Err(download::JobError::Failed(message)) => Err(message),
            }
        }
    }))
    .buffer_unordered(concurrency)
    .collect::<Vec<Result<(), String>>>()
    .await;

    let failures: Vec<String> = results.into_iter().filter_map(Result::err).collect();
    if !failures.is_empty() {
        return Err(format!(
            "{} 个模组文件下载失败：{}",
            failures.len(),
            failures.first().cloned().unwrap_or_default()
        ));
    }

    let overrides = extract_overrides(path, &target.dir, OVERRIDES, Some(task))?;
    crate::instance::set_isolated(&target.game_dir, &target.instance_id, true)?;
    let _ = crate::instance::set_icon(&target.game_dir, &target.instance_id, icon_url);

    Ok(ImportReport {
        instance_id: target.instance_id.clone(),
        files: total_files,
        overrides,
        skipped: 0,
        skipped_files: Vec::new(),
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct CfRef {
    project: u32,
    file: u32,
    required: bool,
}

struct CfPack {
    name: String,
    version: String,
    game_version: String,
    loader: String,
    files: Vec<CfRef>,
    overrides: String,
}

fn parse_curseforge_manifest(text: &str) -> Result<CfPack, String> {
    let json: Value =
        serde_json::from_str(text).map_err(|error| format!("解析整合包清单失败：{error}"))?;
    let minecraft = json
        .get("minecraft")
        .ok_or("CurseForge 清单缺少 minecraft")?;
    let game_version = minecraft
        .get("version")
        .and_then(Value::as_str)
        .ok_or("CurseForge 清单缺少 minecraft.version")?;
    let loader = minecraft
        .pointer("/modLoaders/0/id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let files = json
        .get("files")
        .and_then(Value::as_array)
        .ok_or("CurseForge 清单缺少 files")?
        .iter()
        .filter_map(|entry| {
            let project = entry.get("projectID").and_then(Value::as_u64)? as u32;
            let file = entry.get("fileID").and_then(Value::as_u64)? as u32;
            let required = entry
                .get("required")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            Some(CfRef {
                project,
                file,
                required,
            })
        })
        .collect::<Vec<_>>();
    if files.is_empty() {
        return Err("CurseForge 清单里没有模组文件".to_owned());
    }
    let mut overrides = json
        .get("overrides")
        .and_then(Value::as_str)
        .unwrap_or("overrides")
        .to_owned();
    if !overrides.ends_with('/') {
        overrides.push('/');
    }

    Ok(CfPack {
        name: string(&json, "name").unwrap_or("整合包").to_owned(),
        version: string(&json, "version").unwrap_or("1.0.0").to_owned(),
        game_version: game_version.to_owned(),
        loader,
        files,
        overrides,
    })
}

fn parse_curseforge(path: &Path) -> Result<CfPack, String> {
    let mut archive = open(path)?;
    let text = read_entry(&mut archive, "manifest.json")?;
    parse_curseforge_manifest(&text)
}

fn split_required(files: &[CfRef]) -> (Vec<CfRef>, usize) {
    let required: Vec<CfRef> = files.iter().filter(|file| file.required).cloned().collect();
    let skipped = files.len() - required.len();
    (required, skipped)
}
async fn import_curseforge(
    app: &AppHandle,
    state: &AppState,
    report: download::ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    path: &Path,
    instance_name: Option<&str>,
    icon_url: Option<&str>,
    tasks: &TaskTable,
) -> Result<ImportReport, String> {
    let key = settings.curseforge_api_key.trim().to_owned();
    let pack = parse_curseforge(path)?;
    let game_dir = PathBuf::from(&settings.game_dir);
    let instance_id = unique_instance(&game_dir, instance_name.unwrap_or(&pack.name))?;
    let task = Arc::new(TaskHandle::new(&instance_id));
    tasks
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(instance_id.clone(), task.clone());
    download::spawn_reporter(task.clone(), report.clone());
    task.set_phase_without_app("prepare", "正在准备游戏版本与加载器");
    report(task.progress());

    let base_version = match ensure_base(
        app,
        state,
        http,
        settings,
        &pack.game_version,
        &pack.loader,
        Some(&task),
    )
    .await
    {
        Ok(base) => base,
        Err(error) => {
            task.set_phase_error("error", "准备游戏版本失败", &error);
            report(task.progress());
            return Err(error);
        }
    };
    let (target, created) = match prepare_named(&game_dir, &base_version, &instance_id) {
        Ok(value) => value,
        Err(error) => {
            task.set_phase_error("error", "创建实例失败", &error);
            report(task.progress());
            return Err(error);
        }
    };

    let outcome = run_curseforge(
        &task, &report, http, settings, path, &pack, &target, &key, icon_url,
    )
    .await;
    settle_import(&task, &report, &target, created, &outcome).await;
    outcome
}

async fn run_curseforge(
    task: &Arc<TaskHandle>,
    report: &ProgressSink,
    http: &reqwest::Client,
    settings: &Settings,
    path: &Path,
    pack: &CfPack,
    target: &ImportTarget,
    key: &str,
    icon_url: Option<&str>,
) -> Result<ImportReport, String> {
    let (required, mut skipped) = split_required(&pack.files);
    // 每个文件一次 CurseForge 请求，大整合包会卡几十秒；单独占一个阶段，
    // 否则界面会长时间停在 0% 且没有任何可读状态。
    task.restart_phase(
        "resolve",
        "正在解析 CurseForge 文件列表",
        0,
        required.len() as u32,
    );
    report(task.progress());

    let mut jobs = Vec::new();
    let mut skipped_files = Vec::new();
    for file_ref in &required {
        let mod_id = &file_ref.project;
        let file_id = &file_ref.file;
        let file = match curseforge::file_by_id(http, key, *mod_id, *file_id).await {
            Ok(file) => file,
            Err(_) => {
                skipped += 1;
                skipped_files.push(format!("{mod_id}/{file_id}"));
                task.advance_files(1);
                continue;
            }
        };
        let url = match file
            .download_url
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            Some(url) => url.to_owned(),
            None => match curseforge::download_url(http, key, *mod_id, *file_id).await {
                Ok(url) => url,
                // 作者禁止第三方下载时官方接口返回空；跳过该文件，继续导入其余内容。
                Err(_) => {
                    skipped += 1;
                    skipped_files.push(file.file_name.clone());
                    task.advance_files(1);
                    continue;
                }
            },
        };
        if file.file_name.contains(['/', '\\']) {
            return Err(format!("CurseForge 返回了非法文件名：{}", file.file_name));
        }
        jobs.push(Job {
            source: Source::Url(url),
            dest: target.dir.join("mods").join(&file.file_name),
            size: file.file_length,
            sha1: file.sha1(),
        });
        task.advance_files(1);
    }

    let total = jobs.len();
    let mirror = Mirror::from_settings(settings);
    let limits = DownloadLimits::new(settings.connections);
    task.restart_phase(
        "download",
        "正在下载整合包文件",
        jobs.iter().map(|job| job.size).sum(),
        jobs.len() as u32,
    );
    let concurrency = settings.connections.clamp(1, 4) as usize;
    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let limits = limits.clone();
        let task = task.clone();
        async move {
            match download::download_job(
                &http,
                &mirror,
                &task,
                &job,
                settings.verify_files,
                &limits,
            )
            .await
            {
                Ok(()) => Ok::<(), String>(()),
                Err(download::JobError::Aborted) => Err("导入已中止".to_owned()),
                Err(download::JobError::Failed(message)) => Err(message),
            }
        }
    }))
    .buffer_unordered(concurrency)
    .collect::<Vec<Result<(), String>>>()
    .await;

    let failures: Vec<String> = results.into_iter().filter_map(Result::err).collect();
    if !failures.is_empty() {
        return Err(format!(
            "{} 个模组文件下载失败：{}",
            failures.len(),
            failures.first().cloned().unwrap_or_default()
        ));
    }

    let overrides = extract_overrides(path, &target.dir, &pack.overrides, Some(task))?;
    crate::instance::set_isolated(&target.game_dir, &target.instance_id, true)?;
    let _ = crate::instance::set_icon(&target.game_dir, &target.instance_id, icon_url);
    Ok(ImportReport {
        instance_id: target.instance_id.clone(),
        files: total,
        overrides,
        skipped,
        skipped_files,
    })
}

fn extract_overrides(
    pack: &Path,
    root: &Path,
    prefix: &str,
    task: Option<&Arc<TaskHandle>>,
) -> Result<usize, String> {
    let mut archive = open(pack)?;
    let mut written = 0usize;
    let mut total = 0u64;

    // 条目总量取压缩包条目数：overrides 只占其中一部分，进度条会先慢后快，
    // 但比"完全没有反馈"好，而且不需要为了数条目再扫一遍中央目录。
    if let Some(task) = task {
        task.restart_phase("extract", "正在解压覆盖文件", 0, archive.len() as u32);
    }

    for index in 0..archive.len() {
        if let Some(task) = task {
            task.advance_files(1);
        }
        let mut entry = archive
            .by_index(index)
            .map_err(|error| format!("读取整合包条目失败：{error}"))?;
        let Some(name) = entry.name().strip_prefix(prefix) else {
            continue;
        };
        if name.is_empty() || entry.is_dir() {
            continue;
        }
        let relative = safe_relative(name)?;
        total = total.saturating_add(entry.size());
        if total > MAX_OVERRIDE_BYTES {
            return Err("overrides 解压后超过 2 GiB，已中止".to_owned());
        }
        let dest = root.join(relative);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("创建覆盖目录失败：{error}"))?;
        }
        let mut buffer = Vec::with_capacity(entry.size() as usize);
        entry
            .read_to_end(&mut buffer)
            .map_err(|error| format!("读取覆盖文件失败：{error}"))?;
        let mut file =
            fs::File::create(&dest).map_err(|error| format!("写入覆盖文件失败：{error}"))?;
        file.write_all(&buffer)
            .map_err(|error| format!("写入覆盖文件失败：{error}"))?;
        written += 1;
    }

    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
        "formatVersion": 1,
        "game": "minecraft",
        "versionId": "1.2.3",
        "name": "示例整合包",
        "dependencies": { "minecraft": "1.20.1", "fabric-loader": "0.16.9" },
        "files": [
            {
                "path": "mods/a.jar",
                "hashes": { "sha1": "abc" },
                "downloads": ["https://cdn.example/a.jar"],
                "fileSize": 100
            }
        ]
    }"#;

    #[test]
    fn parses_mrpack_index() {
        let plan = parse_mrpack_index(SAMPLE).expect("parse");
        assert_eq!(plan.name, "示例整合包");
        assert_eq!(plan.version, "1.2.3");
        assert_eq!(plan.game_version, "1.20.1");
        assert_eq!(plan.loader, "fabric-loader-0.16.9");
        assert_eq!(plan.files.len(), 1);
        assert_eq!(plan.files[0].sha1, "abc");
        assert_eq!(plan.files[0].size, 100);
    }

    #[test]
    fn rejects_index_without_files_or_minecraft() {
        let no_files = r#"{"dependencies":{"minecraft":"1.20.1"},"files":[]}"#;
        assert!(parse_mrpack_index(no_files).is_err());

        let no_minecraft = r#"{"dependencies":{},"files":[{"path":"a.jar","downloads":["https://x"],"hashes":{"sha1":""}}]}"#;
        assert!(parse_mrpack_index(no_minecraft).is_err());
    }

    #[test]
    fn safe_relative_blocks_traversal() {
        assert_eq!(
            safe_relative("mods/a.jar").expect("ok"),
            PathBuf::from("mods").join("a.jar")
        );
        assert!(safe_relative("../evil.jar").is_err());
        assert!(safe_relative("mods/../../evil.jar").is_err());
        assert!(safe_relative("C:/windows/system32").is_err());
        assert!(safe_relative("").is_err());
    }

    #[test]
    fn undetectable_pack_is_reported() {
        let dir = std::env::temp_dir().join(format!("turf-pack-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("plain.zip");
        fs::write(&path, b"not a zip").expect("write");
        assert!(detect(&path).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    const CF_MANIFEST: &str = r#"{
        "minecraft": {
            "version": "1.20.1",
            "modLoaders": [{ "id": "forge-47.4.0", "primary": true }]
        },
        "name": "CF 整合包",
        "version": "2.0",
        "files": [
            { "projectID": 238222, "fileID": 5000000, "required": true }
        ],
        "overrides": "overrides"
    }"#;

    #[test]
    fn parses_curseforge_manifest() {
        let pack = parse_curseforge_manifest(CF_MANIFEST).expect("parse");
        assert_eq!(pack.name, "CF 整合包");
        assert_eq!(pack.version, "2.0");
        assert_eq!(pack.game_version, "1.20.1");
        assert_eq!(pack.loader, "forge-47.4.0");
        assert_eq!(
            pack.files,
            vec![CfRef {
                project: 238222,
                file: 5000000,
                required: true
            }]
        );
        assert_eq!(pack.overrides, "overrides/");
    }

    #[test]
    fn split_required_counts_optional_files() {
        let files = vec![
            CfRef {
                project: 1,
                file: 2,
                required: true,
            },
            CfRef {
                project: 3,
                file: 4,
                required: false,
            },
            CfRef {
                project: 5,
                file: 6,
                required: true,
            },
        ];
        let (required, skipped) = split_required(&files);
        assert_eq!(required.len(), 2);
        assert_eq!(skipped, 1);
        assert!(required.iter().all(|file| file.required));
    }
    #[test]
    fn rejects_curseforge_manifest_without_minecraft() {
        let bad = r#"{"files":[{"projectID":1,"fileID":2}]}"#;
        assert!(parse_curseforge_manifest(bad).is_err());
    }

    #[test]
    fn pack_instance_name_cleans_illegal_characters() {
        assert_eq!(pack_instance_name("RLCraft: 1.12.2"), "RLCraft- 1.12.2");
        assert_eq!(pack_instance_name("  "), "整合包");
        assert_eq!(pack_instance_name("CON"), "CON-pack");
        let name = pack_instance_name("a/b\\c");
        assert!(!name.contains('/') && !name.contains('\\'), "{name}");
    }

    #[test]
    fn splits_loader_from_mrpack_and_curseforge() {
        assert_eq!(
            split_loader("fabric-loader-0.16.9", "1.20.1"),
            Some(("fabric".to_owned(), "0.16.9".to_owned()))
        );
        assert_eq!(
            split_loader("quilt-loader-0.23.1", "1.20.1"),
            Some(("quilt".to_owned(), "0.23.1".to_owned()))
        );
        assert_eq!(
            split_loader("forge-47.4.0", "1.20.1"),
            Some(("forge".to_owned(), "47.4.0".to_owned()))
        );
        assert_eq!(
            split_loader("forge-1.12.2-14.23.5.2860", "1.12.2"),
            Some(("forge".to_owned(), "14.23.5.2860".to_owned()))
        );
        assert_eq!(
            split_loader("neoforge-21.1.80", "1.21.1"),
            Some(("neoforge".to_owned(), "21.1.80".to_owned()))
        );
        assert_eq!(
            split_loader("fabric-0.16.9", "1.20.1"),
            Some(("fabric".to_owned(), "0.16.9".to_owned()))
        );
        assert_eq!(split_loader("", "1.20.1"), None);
        assert_eq!(split_loader("liteloader-1.0", "1.12.2"), None);
    }
}
