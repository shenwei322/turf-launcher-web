use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceFile {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub enabled: bool,
    pub modified: u64,
    pub version: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified: u64,
    pub mode: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceOverview {
    pub version_id: String,
    pub path: String,
    pub size: u64,
    pub modified: u64,
    pub loader: String,
    pub has_jar: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceResources {
    pub mods: Vec<ResourceFile>,
    pub resourcepacks: Vec<ResourceFile>,
    pub shaders: Vec<ResourceFile>,
    pub datapacks: Vec<ResourceFile>,
    pub worlds: Vec<WorldInfo>,
    pub logs: Vec<String>,
    pub options: BTreeMap<String, String>,
}

fn modified(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| {
            let path = entry.path();
            if path.is_dir() {
                dir_size(&path)
            } else {
                entry.metadata().map(|meta| meta.len()).unwrap_or(0)
            }
        })
        .sum()
}

fn safe_component(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains('/')
        || value.contains('\\')
        || value.contains(':')
    {
        Err("路径名称无效".to_owned())
    } else {
        Ok(value)
    }
}

pub fn overview(game_dir: &Path, version_id: &str) -> Result<InstanceOverview, String> {
    let dir = game_dir.join("versions").join(safe_component(version_id)?);
    let json_path = dir.join(format!("{version_id}.json"));
    let json: Value = fs::read_to_string(&json_path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null);
    let id = json
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(version_id)
        .to_lowercase();
    let loader = if id.contains("neoforge") {
        "NeoForge"
    } else if id.contains("forge") {
        "Forge"
    } else if id.contains("fabric") {
        "Fabric"
    } else if id.contains("quilt") {
        "Quilt"
    } else {
        "原版"
    };
    Ok(InstanceOverview {
        version_id: version_id.to_owned(),
        path: dir.to_string_lossy().into_owned(),
        size: dir_size(&dir),
        modified: modified(&dir),
        loader: loader.to_owned(),
        has_jar: dir.join(format!("{version_id}.jar")).is_file(),
    })
}

fn resources_in(dir: &Path) -> Vec<ResourceFile> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut result = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            if !(lower.ends_with(".jar") || lower.ends_with(".zip") || lower.ends_with(".disabled"))
            {
                return None;
            }
            let meta = entry.metadata().ok()?;
            let enabled = !lower.ends_with(".disabled");
            let display_name = name.strip_suffix(".disabled").unwrap_or(&name).to_owned();
            let (version, description) =
                if lower.ends_with(".jar") || lower.ends_with(".jar.disabled") {
                    jar_metadata(&path)
                } else {
                    (String::new(), String::new())
                };
            Some(ResourceFile {
                id: name.clone(),
                name: display_name,
                path: path.to_string_lossy().into_owned(),
                size: meta.len(),
                enabled,
                modified: modified(&path),
                version,
                description,
            })
        })
        .collect::<Vec<_>>();
    result.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    result
}

fn jar_metadata(path: &Path) -> (String, String) {
    let Ok(file) = fs::File::open(path) else {
        return (String::new(), String::new());
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return (String::new(), String::new());
    };
    for name in [
        "fabric.mod.json",
        "quilt.mod.json",
        "META-INF/mods.toml",
        "META-INF/neoforge.mods.toml",
        "mcmod.info",
        "pack.mcmeta",
    ] {
        let Ok(mut entry) = archive.by_name(name) else {
            continue;
        };
        let mut text = String::new();
        if std::io::Read::read_to_string(&mut entry, &mut text).is_err() {
            continue;
        }
        if name.ends_with(".toml") {
            let version = text
                .lines()
                .find(|line| line.trim_start().starts_with("version"))
                .and_then(|line| line.split('=').nth(1))
                .map(|value| value.trim().trim_matches('"').to_owned())
                .unwrap_or_default();
            return (version, String::new());
        }
        if let Ok(value) = serde_json::from_str::<Value>(&text) {
            let version = value
                .get("version")
                .and_then(Value::as_str)
                .or_else(|| value.pointer("/mods/0/version").and_then(Value::as_str))
                .or_else(|| {
                    value
                        .pointer("/quilt_loader/version")
                        .and_then(Value::as_str)
                })
                .or_else(|| {
                    value
                        .pointer("/pack/pack_format")
                        .and_then(Value::as_i64)
                        .map(|_| "")
                })
                .unwrap_or_default()
                .to_owned();
            let description = value
                .get("description")
                .and_then(Value::as_str)
                .or_else(|| value.pointer("/pack/description").and_then(Value::as_str))
                .unwrap_or_default()
                .to_owned();
            return (version, description);
        }
    }
    (String::new(), String::new())
}

fn worlds(game_dir: &Path) -> Vec<WorldInfo> {
    let dir = game_dir.join("saves");
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut result = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_dir() || !path.join("level.dat").is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            Some(WorldInfo {
                id: name.clone(),
                name,
                path: path.to_string_lossy().into_owned(),
                size: dir_size(&path),
                modified: modified(&path.join("level.dat")),
                mode: "本地世界".to_owned(),
                version: String::new(),
            })
        })
        .collect::<Vec<_>>();
    result.sort_by(|a, b| b.modified.cmp(&a.modified));
    result
}

fn logs(game_dir: &Path) -> Vec<String> {
    let path = game_dir.join("logs").join("latest.log");
    let text = fs::read_to_string(path).unwrap_or_default();
    let lines = text.lines().map(str::to_owned).collect::<Vec<_>>();
    let start = lines.len().saturating_sub(1000);
    lines[start..].to_vec()
}

fn options(game_dir: &Path) -> BTreeMap<String, String> {
    let text = fs::read_to_string(game_dir.join("options.txt")).unwrap_or_default();
    text.lines()
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.to_owned(), value.to_owned()))
        .collect()
}

pub fn resources(game_dir: &Path, _version_id: &str) -> InstanceResources {
    InstanceResources {
        mods: resources_in(&game_dir.join("mods")),
        resourcepacks: resources_in(&game_dir.join("resourcepacks")),
        shaders: resources_in(&game_dir.join("shaderpacks")),
        datapacks: resources_in(&game_dir.join("datapacks")),
        worlds: worlds(game_dir),
        logs: logs(game_dir),
        options: options(game_dir),
    }
}

pub fn set_enabled(path: &str, enabled: bool) -> Result<String, String> {
    let source = PathBuf::from(path);
    let name = source
        .file_name()
        .ok_or("文件名无效")?
        .to_string_lossy()
        .into_owned();
    let currently_enabled = !name.to_lowercase().ends_with(".disabled");
    if currently_enabled == enabled {
        return Ok(path.to_owned());
    }
    let target_name = if enabled {
        name.strip_suffix(".disabled").unwrap_or(&name).to_owned()
    } else {
        format!("{name}.disabled")
    };
    let target = source.with_file_name(target_name);
    fs::rename(&source, &target).map_err(|error| format!("切换启用状态失败：{error}"))?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn delete_file(path: &str) -> Result<(), String> {
    fs::remove_file(path).map_err(|error| format!("删除文件失败：{error}"))
}

pub fn delete_instance(game_dir: &Path, version_id: &str) -> Result<(), String> {
    let dir = game_dir.join("versions").join(safe_component(version_id)?);
    if !dir.is_dir() {
        return Err("实例目录不存在".to_owned());
    }
    fs::remove_dir_all(dir).map_err(|error| format!("删除实例失败：{error}"))
}

pub fn read_log(game_dir: &Path, name: &str) -> Result<Vec<String>, String> {
    let name = safe_component(name)?;
    let text = fs::read_to_string(game_dir.join("logs").join(name))
        .map_err(|error| format!("读取日志失败：{error}"))?;
    Ok(text.lines().map(str::to_owned).collect())
}

pub fn process_memory(pid: u32) -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        use std::mem::{size_of, zeroed};
        #[link(name = "kernel32")]
        extern "system" {
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
            fn CloseHandle(handle: isize) -> i32;
        }
        #[link(name = "psapi")]
        extern "system" {
            fn GetProcessMemoryInfo(
                process: isize,
                counters: *mut ProcessMemoryCounters,
                size: u32,
            ) -> i32;
        }
        #[repr(C)]
        struct ProcessMemoryCounters {
            cb: u32,
            page_fault_count: u32,
            peak_working_set_size: usize,
            working_set_size: usize,
            quota_peak_paged_pool_usage: usize,
            quota_paged_pool_usage: usize,
            quota_peak_non_paged_pool_usage: usize,
            quota_non_paged_pool_usage: usize,
            pagefile_usage: usize,
            peak_pagefile_usage: usize,
        }
        unsafe {
            let handle = OpenProcess(0x1000, 0, pid);
            if handle == 0 {
                return None;
            }
            let mut counters: ProcessMemoryCounters = zeroed();
            counters.cb = size_of::<ProcessMemoryCounters>() as u32;
            let ok = GetProcessMemoryInfo(handle, &mut counters, counters.cb);
            CloseHandle(handle);
            if ok != 0 {
                return Some(counters.working_set_size as u64);
            }
        }
    }
    let _ = pid;
    None
}
