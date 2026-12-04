//! Forge / NeoForge 安装的编排层：自行解包 installer、落盘、补齐依赖库并逐个执行 processors，
//! 不再运行官方 installer 进程。

use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
};

use futures_util::{stream, StreamExt};
use serde_json::Value;
use sha1::{Digest, Sha1};
use zip::ZipArchive;

use crate::{
    download::{self, DownloadLimits, Job, JobError, TaskHandle},
    java,
    mirror::{Mirror, Source},
    settings::Settings,
};

use super::{processors, profile};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// installer 下载地址与 maven 意义上的完整版本号（Forge 为 `<mc>-<forge>`）。
fn installer_source(loader: &str, game_version: &str, loader_version: &str) -> (String, String) {
    if loader == "forge" {
        let prefix = format!("{game_version}-");
        let full = if loader_version.starts_with(&prefix) {
            loader_version.to_owned()
        } else {
            format!("{prefix}{loader_version}")
        };
        let maven = super::FORGE_MAVEN;
        (format!("{maven}/{full}/forge-{full}-installer.jar"), full)
    } else {
        let maven = super::NEOFORGE_MAVEN;
        (
            format!("{maven}/{loader_version}/neoforge-{loader_version}-installer.jar"),
            loader_version.to_owned(),
        )
    }
}

/// 沿用官方 installer 会生成的目录名：整合包安装依赖返回值就是磁盘上的真实版本目录。
fn default_version_id(
    loader: &str,
    game_version: &str,
    full: &str,
    loader_version: &str,
) -> String {
    if loader == "forge" {
        // installer 生成的目录名是 `<mc>-forge-<forge>`，与 maven 版本号 `<mc>-<forge>` 不同。
        let forge = full
            .strip_prefix(&format!("{game_version}-"))
            .unwrap_or(full);
        format!("{game_version}-forge-{forge}")
    } else {
        format!("neoforge-{loader_version}")
    }
}

fn lzma_dir(game_dir: &Path, loader: &str, full: &str, loader_version: &str) -> PathBuf {
    let base = if loader == "forge" {
        format!("net/minecraftforge/forge/{full}")
    } else {
        format!("net/neoforged/neoforge/{loader_version}")
    };
    game_dir.join("libraries").join(base)
}

/// `{BINPATCH}` 取自 `data.BINPATCH.client`，指向落盘后的 client.lzma。
fn set_binpatch(profile: &mut Value, lzma_path: &Path) -> Result<(), String> {
    profile
        .get_mut("data")
        .and_then(Value::as_object_mut)
        .and_then(|data| data.get_mut("BINPATCH"))
        .and_then(Value::as_object_mut)
        .map(|binpatch| {
            binpatch.insert(
                "client".to_owned(),
                Value::String(lzma_path.display().to_string()),
            );
        })
        .ok_or_else(|| "安装器的 install_profile.json 缺少 data.BINPATCH".to_owned())
}

fn manifest_main_class(bytes: &[u8]) -> Result<String, String> {
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.lines();

    while let Some(line) = lines.next() {
        if !line
            .get(..11)
            .is_some_and(|head| head.eq_ignore_ascii_case("Main-Class:"))
        {
            continue;
        }
        let head = line[11..].trim();
        if head.is_empty() {
            continue;
        }
        let mut class = head.to_owned();
        // 续行以单个空格开头：主类名过长会被折行，不拼接会得到被截断的类名。
        for next in lines.by_ref() {
            let Some(suffix) = next.strip_prefix(' ') else {
                break;
            };
            class.push_str(suffix.trim_end());
        }
        return Ok(class.trim().to_owned());
    }

    Err("processor 的 MANIFEST.MF 没有 Main-Class".to_owned())
}

fn library_jobs(profile: &Value, library_dir: &Path) -> Vec<Job> {
    let Some(libraries) = profile.get("libraries").and_then(Value::as_array) else {
        return Vec::new();
    };

    libraries
        .iter()
        .filter_map(|library| {
            let artifact = library.get("downloads")?.get("artifact")?;
            let path = artifact.get("path")?.as_str()?;
            let url = artifact.get("url")?.as_str()?;
            if path.is_empty() || url.is_empty() {
                return None;
            }
            Some(Job {
                source: Source::Url(url.to_owned()),
                dest: library_dir.join(path),
                size: artifact.get("size").and_then(Value::as_u64).unwrap_or(0),
                sha1: artifact
                    .get("sha1")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            })
        })
        .collect()
}

fn sha1_of_file(path: &Path) -> Result<String, String> {
    let mut file =
        File::open(path).map_err(|error| format!("打开 {} 失败：{error}", path.display()))?;
    let mut hasher = Sha1::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("读取 {} 失败：{error}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// processor 退出成功后仍要核对声明的输出。
fn verify_outputs(processor: &Value, library_dir: &Path) -> Result<(), String> {
    let Some(outputs) = processor.get("outputs").and_then(Value::as_array) else {
        return Ok(());
    };

    for output in outputs {
        let coords = output.get("jar").and_then(Value::as_str);
        let rel = coords.and_then(processors::maven_path);
        let Some(rel) = rel else {
            continue;
        };
        let path = library_dir.join(rel);
        if !path.is_file() {
            return Err(format!("processor 输出缺失或校验不符：{}", path.display()));
        }
        let expected = output
            .get("sha1")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !expected.is_empty() && sha1_of_file(&path)? != expected {
            return Err(format!("processor 输出缺失或校验不符：{}", path.display()));
        }
    }

    Ok(())
}

/// 回滚只撤销本次新写入的文件。
#[derive(Default)]
struct Rollback {
    created: Vec<PathBuf>,
    overwritten: Vec<(PathBuf, Vec<u8>)>,
}

impl Rollback {
    fn track(&mut self, path: &Path) {
        match fs::read(path) {
            Ok(previous) => {
                if !self
                    .overwritten
                    .iter()
                    .any(|(tracked, _)| tracked.as_path() == path)
                {
                    self.overwritten.push((path.to_path_buf(), previous));
                }
            }
            // 读不到说明文件尚不存在；读得到但读失败的情形在随后写入时会报错。
            Err(_) => {
                if !self.created.contains(&path.to_path_buf()) {
                    self.created.push(path.to_path_buf());
                }
            }
        }
    }

    fn write(&mut self, path: &Path, bytes: &[u8]) -> Result<(), String> {
        self.track(path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建目录失败（{}）：{error}", parent.display()))?;
        }
        fs::write(path, bytes)
            .map_err(|error| format!("写入文件失败（{}）：{error}", path.display()))
    }

    /// 只删空的父目录；`libraries` 是共享目录，下载的库不回滚，别的实例可能正在用。
    fn run(self) {
        for path in &self.created {
            let _ = fs::remove_file(path);
        }
        for (path, previous) in &self.overwritten {
            let _ = fs::write(path, previous);
        }
        for path in self.created.iter().rev() {
            let mut dir = path.parent();
            while let Some(current) = dir {
                if fs::remove_dir(current).is_err() {
                    break;
                }
                if current.ends_with("libraries") || current.ends_with("versions") {
                    break;
                }
                dir = current.parent();
            }
        }
    }
}

async fn download_libraries(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    version_id: &str,
    jobs: Vec<Job>,
) -> Result<bool, String> {
    let verify = settings.verify_files;
    let jobs: Vec<Job> = jobs
        .into_iter()
        .filter(|job| download::job_missing(job, verify))
        .collect();

    let task = Arc::new(TaskHandle::new(version_id));
    task.set_phase_without_app("download", "正在下载加载器依赖");
    let total: u64 = jobs.iter().map(|job| job.size).sum();
    task.set_totals(total, jobs.len() as u32);

    let concurrency = settings.connections.max(1) as usize;
    let limits = DownloadLimits::new(settings.connections);

    let results = stream::iter(jobs.into_iter().map(|job| {
        let http = http.clone();
        let mirror = mirror.clone();
        let task = task.clone();
        let limits = limits.clone();
        async move { download::download_job(&http, &mirror, &task, &job, verify, &limits).await }
    }))
    .buffer_unordered(concurrency)
    .collect::<Vec<Result<(), JobError>>>()
    .await;

    let mut failures: Vec<String> = Vec::new();
    let mut aborted = false;
    for result in results {
        match result {
            Ok(()) => {}
            Err(JobError::Aborted) => aborted = true,
            Err(JobError::Failed(message)) => failures.push(message),
        }
    }

    if aborted {
        return Ok(false);
    }
    if let Some(first) = failures.first() {
        return Err(format!("{} 个依赖下载失败：{}", failures.len(), first));
    }
    Ok(true)
}

async fn execute(
    processor: &Value,
    java_path: &str,
    jar_path: &str,
    classpath: &[String],
    args: &[String],
    game_dir: &Path,
) -> Result<(), String> {
    let mut classpath_arg = String::new();
    for entry in classpath {
        classpath_arg.push_str(entry);
        classpath_arg.push(';');
    }
    classpath_arg.push_str(jar_path);

    let mut command = Command::new(java_path);
    command.arg("-cp").arg(&classpath_arg);
    let main_class = jar_main_class(Path::new(jar_path))?;
    command.arg(&main_class).args(args);
    command.current_dir(game_dir);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let coords = processor
        .get("jar")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let output = tokio::task::spawn_blocking(move || command.output())
        .await
        .map_err(|error| format!("运行 processor {coords} 失败：{error}"))?
        .map_err(|error| format!("运行 processor {coords} 失败：{error}"))?;

    if !output.status.success() {
        let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
        text.push('\n');
        text.push_str(&String::from_utf8_lossy(&output.stderr));
        return Err(format!(
            "processor {coords} 退出码 {}：{}",
            output
                .status
                .code()
                .map(|code| code.to_string())
                .unwrap_or_else(|| "未知".to_owned()),
            super::tail(&text, 400)
        ));
    }

    Ok(())
}

fn jar_main_class(jar_path: &Path) -> Result<String, String> {
    let file = File::open(jar_path)
        .map_err(|error| format!("打开 {} 失败：{error}", jar_path.display()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| format!("读取 {} 失败：{error}", jar_path.display()))?;
    let mut entry = archive
        .by_name("META-INF/MANIFEST.MF")
        .map_err(|error| format!("{} 缺少 META-INF/MANIFEST.MF：{error}", jar_path.display()))?;
    let mut bytes = Vec::new();
    entry
        .read_to_end(&mut bytes)
        .map_err(|error| format!("读取 MANIFEST 失败：{error}"))?;
    manifest_main_class(&bytes)
}

fn client_jar(game_dir: &Path, game_version: &str) -> PathBuf {
    game_dir
        .join("versions")
        .join(game_version)
        .join(format!("{game_version}.jar"))
}

pub(crate) async fn install_unpacked(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    loader: &str,
    game_version: &str,
    loader_version: &str,
    instance_name: Option<&str>,
) -> Result<String, String> {
    let game_dir = Path::new(&settings.game_dir);
    super::require_parent(game_dir, game_version)?;

    // `{MINECRAFT_JAR}` 是 processor 的直接输入（binarypatcher 读它打补丁），官方 installer 进程
    // 会代为下载，自行解包时缺失只会得到 Java 侧难懂的错误，必须提前拦下。
    if !client_jar(game_dir, game_version).is_file() {
        return Err(format!(
            "需要先完整安装 {game_version} 原版（缺少客户端 jar）"
        ));
    }

    let (url, full) = installer_source(loader, game_version, loader_version);
    let bytes = super::fetch_binary(http, &url).await?;
    let staging = game_dir.join("turf-installer");
    fs::create_dir_all(&staging)
        .map_err(|error| format!("创建目录失败（{}）：{error}", staging.display()))?;
    let installer = staging.join(format!("{loader}-{full}-installer.jar"));
    fs::write(&installer, &bytes)
        .map_err(|error| format!("写入安装器失败（{}）：{error}", installer.display()))?;

    let mut rollback = Rollback::default();
    let result = install_files(
        http,
        mirror,
        settings,
        loader,
        game_version,
        loader_version,
        instance_name,
        &full,
        &installer,
        &mut rollback,
    )
    .await;

    let _ = fs::remove_file(&installer);
    let _ = fs::remove_dir_all(&staging);

    match result {
        Ok(version_id) => Ok(version_id),
        Err(error) => {
            rollback.run();
            Err(error)
        }
    }
}

async fn install_files(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    loader: &str,
    game_version: &str,
    loader_version: &str,
    instance_name: Option<&str>,
    full: &str,
    installer: &Path,
    rollback: &mut Rollback,
) -> Result<String, String> {
    let game_dir = Path::new(&settings.game_dir);
    let libraries_dir = game_dir.join("libraries");
    let mut bundle = profile::read_installer(installer)?;
    profile::check_profile_name(&bundle.profile, loader, game_version)?;
    let legacy = profile::is_legacy(&bundle.profile);

    let version_id = match instance_name {
        Some(name) => download::sanitize_instance(name)?,
        None => default_version_id(loader, game_version, full, loader_version),
    };
    let version_dir = game_dir.join("versions").join(&version_id);
    let version_json_path = version_dir.join(format!("{version_id}.json"));
    let template = profile::version_template(&bundle)?;
    let version_json = profile::build_version_json(template, &version_id, game_version)?;

    // 目录名就是实例目录，用户的存档与 mod 都在里面：已存在时只覆盖 JSON，不删目录。
    let text = serde_json::to_string_pretty(&version_json)
        .map_err(|error| format!("序列化版本 JSON 失败：{error}"))?;
    rollback.write(&version_json_path, text.as_bytes())?;

    let lzma_path = lzma_dir(game_dir, loader, full, loader_version).join("client.lzma");
    rollback.write(&lzma_path, &bundle.client_lzma)?;
    set_binpatch(&mut bundle.profile, &lzma_path)?;

    // {MINECRAFT_JAR} 指向版本隔离目录，而原版 jar 在原版目录；jarsplitter 要读它，
    // 所以先复制一份过去。这份副本只被读取、不被修改：binarypatcher 的输出是另一个文件。
    let vanilla_jar = client_jar(game_dir, game_version);
    let isolated_jar = version_dir.join(format!("{version_id}.jar"));
    let vanilla_bytes = fs::read(&vanilla_jar)
        .map_err(|error| format!("读取原版 jar 失败（{}）：{error}", vanilla_jar.display()))?;
    rollback.write(&isolated_jar, &vanilla_bytes)?;

    // 两组库用途不同、互不包含：install_profile.libraries 供 processor 使用，
    // version.json 的 libraries 供游戏启动使用。官方 installer 进程两组都会下载，
    // 自行解包时必须一并补上，否则装得上却启不动。
    let mut jobs = library_jobs(&bundle.profile, &libraries_dir);
    for library in download::libraries_of(&version_json_path)? {
        jobs.push(Job {
            source: Source::Url(library.url),
            dest: libraries_dir.join(&library.path),
            size: library.size,
            sha1: library.sha1,
        });
    }
    let continued = download_libraries(http, mirror, settings, &version_id, jobs).await?;
    if !continued {
        return Ok(version_id);
    }

    if !legacy {
        let java = java::pick(&settings.java_path, super::required_java(game_version))?;
        let placeholders = processors::Placeholders {
            game_dir,
            library_dir: &libraries_dir,
            game_version,
            main_jar: &isolated_jar,
            installer,
        };
        if let Some(processors_list) = bundle.profile.get("processors").and_then(Value::as_array) {
            for processor in processors_list {
                if !processors::runs_on_client(processor) {
                    continue;
                }
                // 输出已存在且 SHA1 匹配说明上次已跑完，跳过即可从中断处续上。
                if processors::outputs_satisfied(processor, &libraries_dir) {
                    continue;
                }
                let (jar_path, classpath) = processors::classpath_for(processor, &libraries_dir)?;
                for path in std::iter::once(&jar_path).chain(classpath.iter()) {
                    if !Path::new(path).is_file() {
                        return Err(format!("processor 依赖缺失：{path}"));
                    }
                }
                let args = expand_processor_args(processor, &bundle.profile, &placeholders)?;
                execute(
                    processor, &java.path, &jar_path, &classpath, &args, game_dir,
                )
                .await?;
                // 退出码为 0 不代表有产出：输入不对时有的 processor 会静默跳过。
                verify_outputs(processor, &libraries_dir)?;
            }
        }
        verify_patched_jar(&bundle.profile, &libraries_dir)?;
    }

    Ok(version_id)
}

/// 为单个 processor 展开全部参数。`profile` 是整个 install_profile，
/// 占位符从它的 data 对象取值——传错层级会让 {X} 原样漏给 Java。
fn expand_processor_args(
    processor: &Value,
    profile: &Value,
    placeholders: &processors::Placeholders<'_>,
) -> Result<Vec<String>, String> {
    let data = profile
        .get("data")
        .ok_or("install_profile.json 缺少 data")?;
    let mut args = Vec::new();
    if let Some(entries) = processor.get("args").and_then(Value::as_array) {
        for entry in entries {
            let arg = entry
                .as_str()
                .ok_or_else(|| format!("processor 的 args 含非字符串项：{entry}"))?;
            args.extend(processors::expand_arg(arg, data, placeholders)?);
        }
    }
    Ok(args)
}

/// binarypatcher 以 {PATCHED} 为输出产出 Forge 主 jar，退出码为 0 时也可能没有写文件。
/// 真实 installer 用 data.PATCHED_SHA 核对这份产物，这里照做，避免留下缺主 jar 的实例。
fn verify_patched_jar(profile: &Value, libraries_dir: &Path) -> Result<(), String> {
    let data = profile
        .get("data")
        .and_then(Value::as_object)
        .ok_or("install_profile.json 缺少 data.PATCHED")?;
    let coordinate = data
        .get("PATCHED")
        .and_then(|entry| entry.get("client"))
        .and_then(Value::as_str)
        .map(str::trim)
        .map(|value| value.trim_matches(|ch| ch == '[' || ch == ']'))
        .filter(|value| !value.is_empty())
        .ok_or("install_profile.json 缺少 data.PATCHED.client")?;
    let rel = processors::maven_path(coordinate)
        .ok_or_else(|| format!("install_profile.json 的 data.PATCHED 坐标无效：{coordinate}"))?;
    let jar = libraries_dir.join(rel);
    if !jar.is_file() {
        return Err(format!("Forge 主 jar 未生成或校验不符：{}", jar.display()));
    }
    // 真实值形如 "'b268fd…'"，带单引号。
    let expected = data
        .get("PATCHED_SHA")
        .and_then(|entry| entry.get("client"))
        .and_then(Value::as_str)
        .map(|value| value.trim().trim_matches('\''))
        .unwrap_or_default();
    if expected.is_empty() {
        return Ok(());
    }
    let actual = sha1_of_file(&jar)?;
    if actual.eq_ignore_ascii_case(expected) {
        Ok(())
    } else {
        Err(format!(
            "Forge 主 jar 未生成或校验不符：{}（期望 {expected}，实际 {actual}）",
            jar.display()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir(case: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "turf-install-forgelike-{}-{case}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sha1_text(content: &str) -> String {
        let mut hasher = Sha1::new();
        hasher.update(content.as_bytes());
        format!("{:x}", hasher.finalize())
    }

    #[test]
    fn default_version_id_cases() {
        assert_eq!(
            default_version_id("forge", "1.20.1", "1.20.1-47.4.0", "47.4.0"),
            "1.20.1-forge-47.4.0"
        );
        assert_eq!(
            default_version_id("forge", "1.20.1", "1.20.1-47.4.0", "1.20.1-47.4.0"),
            "1.20.1-forge-47.4.0"
        );
        assert_eq!(
            default_version_id("neoforge", "1.21.1", "21.1.72", "21.1.72"),
            "neoforge-21.1.72"
        );
    }

    #[test]
    fn installer_source_cases() {
        let forge_maven = super::super::FORGE_MAVEN;
        let neoforge_maven = super::super::NEOFORGE_MAVEN;
        let (url, full) = installer_source("forge", "1.20.1", "47.4.0");
        assert_eq!(full, "1.20.1-47.4.0");
        assert_eq!(
            url,
            format!("{forge_maven}/1.20.1-47.4.0/forge-1.20.1-47.4.0-installer.jar")
        );

        let (url, full) = installer_source("forge", "1.20.1", "1.20.1-47.4.0");
        assert_eq!(full, "1.20.1-47.4.0");
        assert_eq!(
            url,
            format!("{forge_maven}/1.20.1-47.4.0/forge-1.20.1-47.4.0-installer.jar")
        );

        let (url, full) = installer_source("neoforge", "1.21.1", "21.1.72");
        assert_eq!(full, "21.1.72");
        assert_eq!(
            url,
            format!("{neoforge_maven}/21.1.72/neoforge-21.1.72-installer.jar")
        );
    }

    #[test]
    fn lzma_dir_cases() {
        let game_dir = Path::new("C:/mc");
        assert_eq!(
            lzma_dir(game_dir, "forge", "1.20.1-47.4.0", "47.4.0"),
            PathBuf::from("C:/mc/libraries/net/minecraftforge/forge/1.20.1-47.4.0")
        );
        assert_eq!(
            lzma_dir(game_dir, "neoforge", "21.1.72", "21.1.72"),
            PathBuf::from("C:/mc/libraries/net/neoforged/neoforge/21.1.72")
        );
    }

    #[test]
    fn set_binpatch_writes_unquoted_path() {
        let mut profile = json!({
            "data": { "BINPATCH": { "client": "'[AES]' data/client.lzma" } }
        });
        let path = Path::new("C:/mc/libraries/x/client.lzma");
        set_binpatch(&mut profile, path).expect("set");
        assert_eq!(
            profile["data"]["BINPATCH"]["client"],
            Value::String(path.display().to_string())
        );
        let value = profile["data"]["BINPATCH"]["client"].as_str().unwrap();
        assert!(!value.starts_with('"') && !value.ends_with('"'), "{value}");
        assert!(
            !value.starts_with('\'') && !value.ends_with('\''),
            "{value}"
        );
    }

    #[test]
    fn set_binpatch_rejects_missing_shapes() {
        let path = Path::new("C:/mc/libraries/x/client.lzma");
        let mut missing_data = json!({ "processors": [] });
        assert!(set_binpatch(&mut missing_data, path).is_err());

        let mut missing_binpatch = json!({ "data": { "OTHER": { "client": "x" } } });
        assert!(set_binpatch(&mut missing_binpatch, path).is_err());

        let mut data_not_object = json!({ "data": "oops" });
        assert!(set_binpatch(&mut data_not_object, path).is_err());

        let mut binpatch_not_object = json!({ "data": { "BINPATCH": "oops" } });
        assert!(set_binpatch(&mut binpatch_not_object, path).is_err());
    }

    #[test]
    fn manifest_main_class_single_line() {
        let bytes = b"Manifest-Version: 1.0\r\nMain-Class: net.minecraftforge.binarypatcher.ConsoleTool\r\n";
        assert_eq!(
            manifest_main_class(bytes).unwrap(),
            "net.minecraftforge.binarypatcher.ConsoleTool"
        );
    }

    #[test]
    fn manifest_main_class_joins_continuation_lines() {
        let bytes =
            b"Manifest-Version: 1.0\r\nMain-Class: com.example.very.long.name.ThatIs\r\n Wrapped.ToNextLine\r\nSomething-Else: x\r\n";
        assert_eq!(
            manifest_main_class(bytes).unwrap(),
            "com.example.very.long.name.ThatIsWrapped.ToNextLine"
        );
    }

    #[test]
    fn manifest_main_class_lowercase_key_and_crlf() {
        let bytes = b"main-class:  com.example.Lower\r\n";
        assert_eq!(manifest_main_class(bytes).unwrap(), "com.example.Lower");
    }

    #[test]
    fn manifest_main_class_missing_is_err() {
        let bytes = b"Manifest-Version: 1.0\r\nCreated-By: x\r\n";
        assert!(manifest_main_class(bytes).is_err());
        assert!(manifest_main_class(b"").is_err());
    }

    #[test]
    fn library_jobs_skips_entries_without_artifact() {
        let lib = Path::new("C:/mc/libraries");
        let profile = json!({
            "libraries": [
                {
                    "name": "g:a:1",
                    "downloads": { "artifact": { "path": "g/a/1/a-1.jar", "url": "https://example.invalid/a-1.jar", "size": 12, "sha1": "abc" } }
                },
                { "name": "g:b:2" },
                { "name": "g:c:3", "downloads": {} },
                { "name": "g:d:4", "downloads": { "artifact": { "path": "g/d/4/d-4.jar" } } },
                "not-an-object"
            ]
        });
        let jobs = library_jobs(&profile, lib);
        assert_eq!(jobs.len(), 1);
        let job = &jobs[0];
        assert_eq!(job.dest, PathBuf::from("C:/mc/libraries/g/a/1/a-1.jar"));
        assert_eq!(job.size, 12);
        assert_eq!(job.sha1, "abc");
        let Source::Url(url) = &job.source else {
            panic!("artifact 条目应直连其 url");
        };
        assert_eq!(url, "https://example.invalid/a-1.jar");
        assert!(library_jobs(&json!({}), lib).is_empty());
        assert!(library_jobs(&json!({ "libraries": "x" }), lib).is_empty());
    }

    // 真实 Forge installer 里两组库互不包含：install_profile.libraries 只供 processor 使用，
    // version.json 的 libraries 才供游戏启动使用。只下前者会装得上却启不动。
    #[test]
    fn processor_and_runtime_libraries_are_disjoint_sets() {
        let dir = temp_dir("two-library-sets");
        let lib = dir.join("libraries");
        let artifact =
            |path: &str, url: &str| json!({ "path": path, "url": url, "size": 1, "sha1": "x" });
        let install_profile = json!({
            "libraries": [
                { "name": "net.minecraftforge:binarypatcher:1.1.1",
                  "downloads": { "artifact": artifact(
                      "net/minecraftforge/binarypatcher/1.1.1/binarypatcher-1.1.1.jar",
                      "https://maven.minecraftforge.net/net/minecraftforge/binarypatcher/1.1.1/binarypatcher-1.1.1.jar") } }
            ]
        });
        let version_json_path = dir.join("1.20.1-forge-47.4.0.json");
        fs::write(
            &version_json_path,
            json!({
                "id": "1.20.1-forge-47.4.0",
                "inheritsFrom": "1.20.1",
                "libraries": [
                    { "name": "cpw.mods:securejarhandler:2.1.10",
                      "downloads": { "artifact": artifact(
                          "cpw/mods/securejarhandler/2.1.10/securejarhandler-2.1.10.jar",
                          "https://maven.minecraftforge.net/cpw/mods/securejarhandler/2.1.10/securejarhandler-2.1.10.jar") } }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let processor_jobs = library_jobs(&install_profile, &lib);
        let runtime_jobs = download::libraries_of(&version_json_path).unwrap();

        let processor_paths: Vec<String> = processor_jobs
            .iter()
            .map(|job| job.dest.to_string_lossy().into_owned())
            .collect();
        let runtime_paths: Vec<String> = runtime_jobs
            .iter()
            .map(|job| lib.join(&job.path).to_string_lossy().into_owned())
            .collect();

        assert!(
            !processor_paths
                .iter()
                .any(|path| path.contains("securejarhandler")),
            "运行时库不应出现在 processor 库里"
        );
        assert!(
            !runtime_paths
                .iter()
                .any(|path| path.contains("binarypatcher")),
            "processor 库不应出现在运行时库列表里"
        );
        assert!(processor_paths
            .iter()
            .any(|path| path.contains("binarypatcher")));
        assert!(runtime_paths
            .iter()
            .any(|path| path.contains("securejarhandler")));

        let _ = fs::remove_dir_all(&dir);
    }

    fn write_output(dir: &Path, rel: &str, content: &str) -> PathBuf {
        let path = dir.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn verify_outputs_cases() {
        let dir = temp_dir("verify-outputs");
        write_output(&dir, "g/a/1/a-1.jar", "hello");
        let good = json!({ "outputs": [{ "jar": "g:a:1", "sha1": sha1_text("hello") }] });
        assert!(verify_outputs(&good, &dir).is_ok());

        let no_sha1 = json!({ "outputs": [{ "jar": "g:a:1", "sha1": "" }] });
        assert!(verify_outputs(&no_sha1, &dir).is_ok());

        let missing = json!({ "outputs": [{ "jar": "g:b:2", "sha1": sha1_text("x") }] });
        let error = verify_outputs(&missing, &dir).unwrap_err();
        assert!(error.contains("输出缺失或校验不符"), "{error}");
        assert!(error.contains("g") && error.contains("b-2.jar"), "{error}");

        let mismatch = json!({ "outputs": [{ "jar": "g:a:1", "sha1": sha1_text("other") }] });
        assert!(verify_outputs(&mismatch, &dir)
            .unwrap_err()
            .contains("输出缺失或校验不符"));

        assert!(verify_outputs(&json!({}), &dir).is_ok());
        assert!(verify_outputs(&json!({ "outputs": "x" }), &dir).is_ok());
        let bad_entries = json!({ "outputs": [{ "jar": "bogus" }, { "jar": 42 }] });
        assert!(verify_outputs(&bad_entries, &dir).is_ok());

        let upper_sha = sha1_text("hello").to_uppercase();
        let upper = json!({ "outputs": [{ "jar": "g:a:1", "sha1": upper_sha }] });
        assert!(verify_outputs(&upper, &dir).is_ok());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rollback_removes_created_files_and_empty_dirs() {
        let dir = temp_dir("rollback-created");
        let deep = dir
            .join("libraries")
            .join("net")
            .join("x")
            .join("y")
            .join("f.jar");
        let mut rollback = Rollback::default();
        rollback.write(&deep, b"new").unwrap();
        assert!(deep.is_file());
        rollback.run();
        assert!(!deep.exists());
        assert!(!dir.join("libraries").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rollback_restores_overwritten_file() {
        let dir = temp_dir("rollback-overwrite");
        let target = dir.join("versions").join("inst").join("inst.json");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(&target, b"old").unwrap();

        let mut rollback = Rollback::default();
        rollback.write(&target, b"new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        rollback.run();
        assert_eq!(fs::read(&target).unwrap(), b"old");
        assert!(target.is_file());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rollback_keeps_non_empty_dirs() {
        let dir = temp_dir("rollback-nonempty");
        let keep = dir
            .join("versions")
            .join("inst")
            .join("mods")
            .join("keep.jar");
        fs::create_dir_all(keep.parent().unwrap()).unwrap();
        fs::write(&keep, b"keep").unwrap();

        let target = dir.join("versions").join("inst").join("inst.json");
        let mut rollback = Rollback::default();
        rollback.write(&target, b"new").unwrap();
        rollback.run();
        assert!(!target.exists());
        assert!(keep.is_file());
        assert!(dir.join("versions").join("inst").join("mods").is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rollback_does_not_remove_shared_libraries_dir() {
        let dir = temp_dir("rollback-shared");
        let libraries = dir.join("libraries");
        fs::create_dir_all(&libraries).unwrap();
        let other = libraries.join("other.jar");
        fs::write(&other, b"other").unwrap();

        let mut rollback = Rollback::default();
        let created = libraries.join("net").join("new.jar");
        rollback.write(&created, b"new").unwrap();
        rollback.run();
        assert!(!created.exists());
        assert!(other.is_file());
        assert!(libraries.is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }

    // 以下夹具按真实 Forge 1.20.1-47.4.0 installer 的形状：坐标带方括号，哈希带单引号。
    const PATCHED_COORD: &str = "net.minecraftforge:forge:1.20.1-47.4.0:client";

    #[test]
    fn expand_processor_args_resolves_placeholders_from_nested_data() {
        // 与真实 install_profile 同构：MAPPINGS 位于 data 之下，而不是 profile 根上。
        let root = temp_dir("expand-args");
        let libraries = root.join("libraries");
        let profile = json!({
            "profile": "forge",
            "data": {
                "MAPPINGS": { "client": "[de.oceanlabs.mcp:mcp_config:1.20.1-20230612.114412:mappings@txt]" },
                "BINPATCH": { "client": "/data/client.lzma" }
            }
        });
        let installer = root.join("forge-installer.jar");
        let main_jar = root
            .join("versions")
            .join("1.20.1-forge-47.4.0")
            .join("1.20.1-forge-47.4.0.jar");
        let placeholders = processors::Placeholders {
            game_dir: &root,
            library_dir: &libraries,
            game_version: "1.20.1",
            main_jar: &main_jar,
            installer: &installer,
        };
        // 真实 installer 里第一个在客户端执行的 processor 的 args。
        let processor = json!({
            "jar": "net.minecraftforge:installertools:1.4.1",
            "args": [
                "--task", "MCP_DATA",
                "--input", "[de.oceanlabs.mcp:mcp_config:1.20.1-20230612.114412@zip]",
                "--output", "{MAPPINGS}",
                "--key", "mappings"
            ]
        });

        let args = expand_processor_args(&processor, &profile, &placeholders).unwrap();

        let show = |path: &Path| path.to_string_lossy().into_owned();
        let mappings = show(&libraries.join(
            "de/oceanlabs/mcp/mcp_config/1.20.1-20230612.114412/mcp_config-1.20.1-20230612.114412-mappings.txt"
        ));
        let zip = show(&libraries.join(
            "de/oceanlabs/mcp/mcp_config/1.20.1-20230612.114412/mcp_config-1.20.1-20230612.114412.zip"
        ));
        assert_eq!(
            args,
            vec![
                "--task".to_owned(),
                "MCP_DATA".to_owned(),
                "--input".to_owned(),
                zip,
                "--output".to_owned(),
                mappings,
                "--key".to_owned(),
                "mappings".to_owned(),
            ]
        );
        assert!(
            !args.iter().any(|arg| arg.contains("{MAPPINGS}")),
            "占位符不得原样漏给 Java：{args:?}"
        );
        let _ = fs::remove_dir_all(&root);
    }

    fn patched_dir(case: &str) -> (PathBuf, PathBuf) {
        let root = temp_dir(case);
        let libraries = root.join("libraries");
        let jar = libraries.join(processors::maven_path(PATCHED_COORD).unwrap());
        fs::create_dir_all(jar.parent().unwrap()).unwrap();
        (libraries, jar)
    }

    fn real_shape_profile(sha: Option<&str>) -> Value {
        let mut data = json!({
            "PATCHED": { "client": format!("[{PATCHED_COORD}]") }
        });
        if let Some(sha) = sha {
            data["PATCHED_SHA"] = json!({ "client": format!("'{sha}'") });
        }
        json!({ "data": data })
    }

    #[test]
    fn verify_patched_jar_accepts_real_shape_with_quoted_sha() {
        let (libraries, jar) = patched_dir("patched-ok");
        fs::write(&jar, b"patched").unwrap();
        let profile = real_shape_profile(Some(&sha1_text("patched")));
        assert!(verify_patched_jar(&profile, &libraries).is_ok());
        fs::remove_dir_all(libraries.parent().unwrap()).unwrap();
    }

    #[test]
    fn verify_patched_jar_skips_check_without_sha() {
        let (libraries, jar) = patched_dir("patched-nosha");
        fs::write(&jar, b"anything").unwrap();
        assert!(verify_patched_jar(&real_shape_profile(None), &libraries).is_ok());
        fs::remove_dir_all(libraries.parent().unwrap()).unwrap();
    }

    #[test]
    fn verify_patched_jar_rejects_missing_file() {
        let (libraries, _jar) = patched_dir("patched-missing");
        let profile = real_shape_profile(Some(&sha1_text("x")));
        let error = verify_patched_jar(&profile, &libraries).unwrap_err();
        assert!(error.contains("未生成或校验不符"), "{error}");
        assert!(error.contains("forge-1.20.1-47.4.0-client.jar"), "{error}");
        fs::remove_dir_all(libraries.parent().unwrap()).unwrap();
    }

    #[test]
    fn verify_patched_jar_rejects_sha_mismatch() {
        let (libraries, jar) = patched_dir("patched-mismatch");
        fs::write(&jar, b"corrupted").unwrap();
        let profile = real_shape_profile(Some(&sha1_text("correct")));
        let error = verify_patched_jar(&profile, &libraries).unwrap_err();
        assert!(error.contains("未生成或校验不符"), "{error}");
        fs::remove_dir_all(libraries.parent().unwrap()).unwrap();
    }

    #[test]
    fn verify_patched_jar_rejects_missing_patched() {
        let (libraries, _jar) = patched_dir("patched-nodata");
        let no_data = json!({});
        assert!(verify_patched_jar(&no_data, &libraries)
            .unwrap_err()
            .contains("data.PATCHED"));
        let no_client = json!({ "data": {} });
        assert!(verify_patched_jar(&no_client, &libraries).is_err());
        fs::remove_dir_all(libraries.parent().unwrap()).unwrap();
    }
}
