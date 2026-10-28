use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    process::Command,
};

use serde::Serialize;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInfo {
    pub path: String,
    pub version: String,
    pub major: u32,
}

pub fn scan() -> Vec<JavaInfo> {
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();

    for path in candidates() {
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

/// 首选用户指定的 java，其次挑选满足最低版本且版本号最小的一份，避免用过高版本跑老版本。
pub fn pick(configured: &str, required: u32) -> Result<JavaInfo, String> {
    let configured = configured.trim();
    if !configured.is_empty() {
        let path = PathBuf::from(configured);
        return probe(&path).ok_or_else(|| format!("指定的 Java 无法执行：{configured}"));
    }

    let mut list = scan();
    if list.is_empty() {
        return Err("未找到可用的 Java，请在设置中指定 java.exe 路径".to_owned());
    }

    list.sort_by(|left, right| left.major.cmp(&right.major));
    if let Some(found) = list.iter().find(|info| info.major >= required) {
        return Ok(found.clone());
    }

    Err(format!(
        "该版本需要 Java {required} 或更高，当前最高为 Java {}",
        list.last().map(|info| info.major).unwrap_or(0)
    ))
}

pub fn probe_path(path: &str) -> Option<JavaInfo> {
    probe(Path::new(path.trim()))
}

fn probe(path: &Path) -> Option<JavaInfo> {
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

    Some(JavaInfo {
        path: path.to_string_lossy().into_owned(),
        version,
        major,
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

fn candidates() -> Vec<PathBuf> {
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

    // 官方启动器下载的运行时：runtime/<component>/<platform>/<component>/bin/java.exe
    if let Ok(appdata) = std::env::var("APPDATA") {
        collect_nested(
            &PathBuf::from(appdata).join(".minecraft").join("runtime"),
            3,
            &mut list,
        );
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
