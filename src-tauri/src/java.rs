use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    process::Command,
};

use serde::Serialize;
use serde_json::Value;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInfo {
    pub path: String,
    pub version: String,
    pub major: u32,
    pub vendor: String,
}

/// 扫描结果条目：无法执行的候选也保留，交给界面按「显示无效项」决定是否隐藏。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaEntry {
    pub path: String,
    pub version: String,
    pub major: u32,
    pub vendor: String,
    pub valid: bool,
}

/// 启动时只需要一次 Java 扫描：`probe` 要拉起 java 进程，重复扫描会明显拖慢启动。
pub fn scan_cached() -> Vec<JavaInfo> {
    let cache = SCAN_CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Some(list) = cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
    {
        return list;
    }
    let list = scan();
    *cache.lock().unwrap_or_else(|error| error.into_inner()) = Some(list.clone());
    list
}

pub fn invalidate() {
    if let Some(cache) = SCAN_CACHE.get() {
        *cache.lock().unwrap_or_else(|error| error.into_inner()) = None;
    }
}

static SCAN_CACHE: std::sync::OnceLock<std::sync::Mutex<Option<Vec<JavaInfo>>>> =
    std::sync::OnceLock::new();

pub fn scan() -> Vec<JavaInfo> {
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();

    for path in candidates(false) {
        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        if let Some(info) = probe(&path) {
            result.push(info);
        }
    }

    result.sort_by(|left, right| {
        right
            .major
            .cmp(&left.major)
            .then(left.path.cmp(&right.path))
    });
    result.dedup_by(|left, right| left.major == right.major && left.path == right.path);
    result
}

pub fn entries(deep: bool) -> Vec<JavaEntry> {
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();

    for path in candidates(deep) {
        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        match probe(&path) {
            Some(info) => result.push(JavaEntry {
                path: info.path,
                version: info.version,
                major: info.major,
                vendor: info.vendor,
                valid: true,
            }),
            // 路径不存在的候选没有展示价值，只保留「文件在但跑不起来」的项。
            None if !path.is_file() => continue,
            None => result.push(JavaEntry {
                path: path.to_string_lossy().into_owned(),
                version: String::new(),
                major: 0,
                vendor: String::new(),
                valid: false,
            }),
        }
    }

    result.sort_by(|left, right| {
        right
            .valid
            .cmp(&left.valid)
            .then(right.major.cmp(&left.major))
            .then(left.path.cmp(&right.path))
    });
    result
}

/// 首选用户指定的 java，其次挑选满足最低版本且版本号最小的一份，避免用过高版本跑老版本。
pub fn pick(configured: &str, required: u32) -> Result<JavaInfo, String> {
    decide(configured, required, &scan_cached()).map(|(info, _)| info)
}

/// Java 选择是一条决策链，而不是一次排序：设置里指定的路径优先级最高，其次才是
/// 已装运行时里满足要求的最低版本。返回来源便于调用方记录/展示。
pub fn decide(
    configured: &str,
    required: u32,
    installed: &[JavaInfo],
) -> Result<(JavaInfo, &'static str), String> {
    let configured = configured.trim();
    if !configured.is_empty() {
        let path = PathBuf::from(configured);
        let info = probe(&path).ok_or_else(|| format!("指定的 Java 无法执行：{configured}"))?;
        if info.major < required {
            return Err(format!(
                "指定的 Java {} 低于该版本要求的 Java {required}",
                info.major
            ));
        }
        return Ok((info, "settings"));
    }

    if installed.is_empty() {
        return Err("未找到可用的 Java，请在设置中指定 java.exe 路径".to_owned());
    }

    let mut list: Vec<&JavaInfo> = installed
        .iter()
        .filter(|info| info.major >= required)
        .collect();
    list.sort_by(|left, right| {
        left.major
            .cmp(&right.major)
            .then(left.path.cmp(&right.path))
    });
    if let Some(info) = list.first() {
        return Ok(((*info).clone(), "installed"));
    }

    Err(format!(
        "该版本需要 Java {required} 或更高，当前最高为 Java {}",
        installed.iter().map(|info| info.major).max().unwrap_or(0)
    ))
}

/// 版本 JSON 里的 `javaVersion.majorVersion` 是权威值；缺失时按版本号推断。
pub fn required_major(json: &Value, version_id: &str) -> u32 {
    json.pointer("/javaVersion/majorVersion")
        .and_then(Value::as_u64)
        .map(|value| value as u32)
        .unwrap_or_else(|| infer_major(version_id))
}

/// 老版本 JSON 不写 `javaVersion`。按 Mojang 的运行时切换点推断，快照按新版本处理。
fn infer_major(version_id: &str) -> u32 {
    let mut parts = version_id
        .split(|value: char| !value.is_ascii_digit())
        .filter(|part| !part.is_empty());
    let base: u32 = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    let minor: u32 = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    let patch: u32 = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);

    if base != 1 {
        return 21;
    }
    match minor {
        0..=16 => 8,
        17 => 16,
        18 | 19 => 17,
        20 if patch >= 5 => 21,
        20 => 17,
        _ => 21,
    }
}

pub fn probe_path(path: &str) -> Option<JavaInfo> {
    probe(Path::new(path.trim()))
}

pub fn probe(path: &Path) -> Option<JavaInfo> {
    if !path.is_file() {
        return None;
    }

    let mut command = Command::new(path);
    command.arg("-version");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let output = command.output().ok()?;
    let text = String::from_utf8_lossy(&output.stderr);
    let (version, major) = parse_version(&text)?;

    // 同目录存在 javac.exe 才算完整 JDK，比解析发行版名称可靠。
    let vendor = if path.with_file_name("javac.exe").is_file() {
        "JDK"
    } else {
        "JRE"
    };

    Some(JavaInfo {
        path: path.to_string_lossy().into_owned(),
        version,
        major,
        vendor: vendor.to_owned(),
    })
}

fn parse_version(text: &str) -> Option<(String, u32)> {
    let marker = "version \"";
    let start = text.find(marker)? + marker.len();
    let rest = &text[start..];
    let end = rest.find('"')?;
    let version = rest[..end].to_owned();
    let head = version.split(['.', '-', '+']).next()?;
    let major = if head == "1" {
        version.split('.').nth(1)?.parse().ok()?
    } else {
        head.parse().ok()?
    };

    Some((version, major))
}

fn candidates(deep: bool) -> Vec<PathBuf> {
    let mut list = Vec::new();

    if let Ok(home) = std::env::var("JAVA_HOME") {
        list.push(PathBuf::from(&home).join("bin").join("java.exe"));
    }

    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            list.push(dir.join("java.exe"));
        }
    }

    let bases = [
        ("ProgramFiles", "Java"),
        ("ProgramFiles", "Eclipse Adoptium"),
        ("ProgramFiles", "Eclipse Foundation"),
        ("ProgramFiles", "Microsoft"),
        ("ProgramFiles", "Zulu"),
        ("ProgramFiles", "BellSoft"),
        ("ProgramFiles", "Amazon Corretto"),
        ("ProgramFiles(x86)", "Java"),
        ("LOCALAPPDATA", "Programs"),
        ("USERPROFILE", ".jdks"),
    ];

    for (variable, child) in bases {
        if let Ok(base) = std::env::var(variable) {
            let root = PathBuf::from(base).join(child);
            for entry in read_dirs(&root) {
                list.push(entry.join("bin").join("java.exe"));
            }
        }
    }

    // 启动器自己安装的 Temurin：<APPDATA>/com.turf.launcher/java/temurin-*/jdk-*/bin/java.exe
    // 目录名与 tauri.conf.json 的 identifier 一致；`install_java` 就落在这里。
    if let Ok(appdata) = std::env::var("APPDATA") {
        let root = PathBuf::from(appdata)
            .join("com.turf.launcher")
            .join("java");
        for entry in read_dirs(&root) {
            for jdk in read_dirs(&entry) {
                list.push(jdk.join("bin").join("java.exe"));
            }
        }
    }

    // 官方启动器下载的运行时：runtime/<component>/<platform>/<component>/bin/java.exe
    if let Ok(appdata) = std::env::var("APPDATA") {
        collect_nested(
            &PathBuf::from(appdata).join(".minecraft").join("runtime"),
            if deep { 5 } else { 3 },
            &mut list,
        );
    }

    if deep {
        for variable in [
            "ProgramFiles",
            "ProgramFiles(x86)",
            "LOCALAPPDATA",
            "USERPROFILE",
        ] {
            let Ok(base) = std::env::var(variable) else {
                continue;
            };
            let root = PathBuf::from(base);
            for entry in read_dirs(&root) {
                let name = entry
                    .file_name()
                    .map(|value| value.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                if !(name.contains("java")
                    || name.contains("jdk")
                    || name.contains("jre")
                    || name.contains("temurin"))
                {
                    continue;
                }
                list.push(entry.join("bin").join("java.exe"));
                for child in read_dirs(&entry) {
                    list.push(child.join("bin").join("java.exe"));
                }
            }
        }

        for variable in ["USERPROFILE", "LOCALAPPDATA"] {
            let Ok(base) = std::env::var(variable) else {
                continue;
            };
            for child in ["scoop/apps", ".gradle/jdks", ".sdkman/candidates/java"] {
                for entry in read_dirs(&PathBuf::from(&base).join(child)) {
                    list.push(entry.join("bin").join("java.exe"));
                    for inner in read_dirs(&entry) {
                        list.push(inner.join("bin").join("java.exe"));
                    }
                }
            }
        }
    }

    list
}

fn read_dirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };

    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect()
}

fn collect_nested(dir: &Path, depth: usize, list: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }

    for entry in read_dirs(dir) {
        let exe = entry.join("bin").join("java.exe");
        if exe.is_file() {
            list.push(exe);
        }
        collect_nested(&entry, depth - 1, list);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn java(major: u32, path: &str) -> JavaInfo {
        JavaInfo {
            path: path.to_owned(),
            version: major.to_string(),
            major,
            vendor: String::new(),
        }
    }

    #[test]
    fn required_major_prefers_version_json() {
        let json = serde_json::json!({ "javaVersion": { "majorVersion": 17 } });
        assert_eq!(required_major(&json, "1.16.5"), 17);
    }

    #[test]
    fn infer_major_follows_runtime_switch_points() {
        assert_eq!(infer_major("1.7.10"), 8);
        assert_eq!(infer_major("1.16.5"), 8);
        assert_eq!(infer_major("1.17.1"), 16);
        assert_eq!(infer_major("1.18.2"), 17);
        assert_eq!(infer_major("1.20.4"), 17);
        assert_eq!(infer_major("1.20.5"), 21);
        assert_eq!(infer_major("1.21.1"), 21);
        assert_eq!(infer_major("23w31a"), 21);
    }

    #[test]
    fn decide_picks_lowest_satisfying_runtime() {
        let installed = vec![java(8, "a"), java(17, "b"), java(21, "c")];
        let (info, source) = decide("", 17, &installed).expect("pick");
        assert_eq!(info.major, 17);
        assert_eq!(source, "installed");

        let (info, _) = decide("", 9, &installed).expect("pick");
        assert_eq!(info.major, 17, "跳过不满足要求的 Java 8");
    }

    #[test]
    fn decide_reports_maximum_when_nothing_matches() {
        let installed = vec![java(8, "a"), java(11, "b")];
        let error = decide("", 17, &installed).expect_err("should fail");
        assert!(error.contains("Java 17"), "{error}");
        assert!(error.contains("Java 11"), "{error}");
    }

    #[test]
    fn decide_rejects_configured_path_that_is_not_executable() {
        let error = decide("Z:/missing/java.exe", 17, &[]).expect_err("should fail");
        assert!(error.contains("指定的 Java 无法执行"), "{error}");
    }
}
