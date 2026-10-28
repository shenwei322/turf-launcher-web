use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use serde_json::Value;

use crate::{account::LaunchAccount, java, settings::Settings};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub version_id: String,
    pub pid: u32,
    pub started_at: u64,
}

pub struct GameHandle {
    child: Child,
    status: GameStatus,
}

pub type GameState = Arc<Mutex<Option<GameHandle>>>;

pub fn launch(
    game: &GameState,
    settings: &Settings,
    account: &LaunchAccount,
    version_id: &str,
) -> Result<GameStatus, String> {
    if let Some(running) = status(game) {
        return Err(format!("{} 已在运行", running.version_id));
    }

    let game_dir = PathBuf::from(&settings.game_dir);
    let version_dir = game_dir.join("versions").join(version_id);
    let json_path = version_dir.join(format!("{version_id}.json"));
    if !json_path.is_file() {
        return Err(format!("找不到版本文件：{}", json_path.display()));
    }
    let (json, jar_id) = resolve_version(&game_dir, version_id, 0)?;

    let required = json
        .pointer("/javaVersion/majorVersion")
        .and_then(Value::as_u64)
        .unwrap_or(8) as u32;
    let runtime = java::pick(&settings.java_path, required)?;
    let args = build_arguments(&json, &game_dir, version_id, &jar_id, settings, account)?;
    let log = game_log(&game_dir)?;

    let child = Command::new(javaw_path(&runtime.path))
        .args(&args)
        .current_dir(&game_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::from(
            log.try_clone()
                .map_err(|error| format!("打开日志失败：{error}"))?,
        ))
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|error| format!("启动游戏失败：{error}"))?;

    let status = GameStatus {
        version_id: version_id.to_owned(),
        pid: child.id(),
        started_at: now_ms(),
    };
    *game.lock().unwrap_or_else(|error| error.into_inner()) = Some(GameHandle {
        child,
        status: status.clone(),
    });

    Ok(status)
}

pub fn stop(game: &GameState) -> Result<(), String> {
    let mut guard = game.lock().unwrap_or_else(|error| error.into_inner());
    let Some(handle) = guard.as_mut() else {
        return Err("没有正在运行的游戏".to_owned());
    };

    match handle.child.kill() {
        Ok(()) => {
            let _ = handle.child.wait();
            *guard = None;
            Ok(())
        }
        Err(error) => Err(format!("结束进程失败：{error}")),
    }
}

pub fn status(game: &GameState) -> Option<GameStatus> {
    let mut guard = game.lock().unwrap_or_else(|error| error.into_inner());
    let handle = guard.as_mut()?;

    match handle.child.try_wait() {
        Ok(Some(_)) => {
            *guard = None;
            None
        }
        Ok(None) => Some(handle.status.clone()),
        Err(_) => None,
    }
}

fn resolve_version(
    game_dir: &Path,
    version_id: &str,
    depth: usize,
) -> Result<(Value, String), String> {
    if depth > 8 {
        return Err("版本继承层级过深".to_owned());
    }
    let dir = game_dir.join("versions").join(version_id);
    let path = dir.join(format!("{version_id}.json"));
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("读取版本 JSON 失败（{version_id}）：{error}"))?;
    let json: Value = serde_json::from_str(&text)
        .map_err(|error| format!("版本 JSON 解析失败（{version_id}）：{error}"))?;
    let jar_id = if dir.join(format!("{version_id}.jar")).is_file() {
        version_id.to_owned()
    } else {
        version_id.to_owned()
    };

    let Some(parent) = json.get("inheritsFrom").and_then(Value::as_str) else {
        return Ok((json, jar_id));
    };
    let (parent_json, parent_jar) = resolve_version(game_dir, parent, depth + 1)?;
    let parent_jar = if game_dir
        .join("versions")
        .join(&parent_jar)
        .join(format!("{parent_jar}.jar"))
        .is_file()
    {
        parent_jar
    } else {
        jar_id
    };
    Ok((merge_version(parent_json, json), parent_jar))
}

fn merge_version(mut parent: Value, child: Value) -> Value {
    let Some(child_object) = child.as_object() else {
        return parent;
    };

    for (key, value) in child_object {
        match key.as_str() {
            "libraries" => {
                let mut merged = parent
                    .get("libraries")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if let Some(list) = value.as_array() {
                    for library in list {
                        let name = library
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if let Some(index) = merged
                            .iter()
                            .position(|item| item.get("name").and_then(Value::as_str) == Some(name))
                        {
                            merged[index] = library.clone();
                        } else {
                            merged.push(library.clone());
                        }
                    }
                }
                parent["libraries"] = Value::Array(merged);
            }
            "arguments" => {
                for field in ["game", "jvm"] {
                    let mut merged = parent
                        .pointer(&format!("/arguments/{field}"))
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    if let Some(list) = value.get(field).and_then(Value::as_array) {
                        merged.extend(list.iter().cloned());
                    }
                    parent[format!("arguments/{field}")] = Value::Array(merged);
                }
            }
            _ => {
                parent[key] = value.clone();
            }
        }
    }

    parent
}

fn build_arguments(
    json: &Value,
    game_dir: &Path,
    version_id: &str,
    jar_id: &str,
    settings: &Settings,
    account: &LaunchAccount,
) -> Result<Vec<String>, String> {
    let main_class = json
        .get("mainClass")
        .and_then(Value::as_str)
        .ok_or("版本 JSON 缺少 mainClass")?;
    let assets_index = json
        .pointer("/assetIndex/id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let libraries_dir = game_dir.join("libraries");
    let assets_dir = game_dir.join("assets");
    let version_dir = game_dir.join("versions").join(version_id);
    let natives_dir = version_dir.join("natives");
    let classpath = classpath(json, &libraries_dir, &version_dir, jar_id, version_id);
    let memory = settings.memory_mb.max(512);

    let mut args: Vec<String> = vec![
        "-XX:+UseG1GC".to_owned(),
        "-XX:-UseAdaptiveSizePolicy".to_owned(),
        "-XX:-OmitStackTraceInFastThrow".to_owned(),
        "-Dfml.ignoreInvalidMinecraftCertificates=True".to_owned(),
        "-Dfml.ignorePatchDiscrepancies=True".to_owned(),
        "-Dlog4j2.formatMsgNoLookups=true".to_owned(),
        "-Dminecraft.launcher.brand=Turf Launcher".to_owned(),
        format!("-Dminecraft.launcher.version={}", env!("CARGO_PKG_VERSION")),
        "-Dos.name=Windows 10".to_owned(),
        "-Dos.version=10.0".to_owned(),
        format!("-Xmx{memory}m"),
    ];

    if natives_dir.is_dir() {
        args.push(format!("-Djava.library.path={}", natives_dir.display()));
    }

    if let Some(jvm) = json.pointer("/arguments/jvm").and_then(Value::as_array) {
        for entry in jvm {
            match entry {
                Value::String(text) => args.push(text.clone()),
                Value::Object(_) => {
                    if !rule_allows(entry.get("rules")) {
                        continue;
                    }
                    if let Some(value) = entry.get("value") {
                        push_strings(&mut args, value);
                    }
                }
                _ => {}
            }
        }
    }

    if !args.iter().any(|arg| arg == "-cp" || arg == "-classpath") {
        args.push("-cp".to_owned());
        args.push(classpath.clone());
    }

    args.push(main_class.to_owned());

    if let Some(game) = json.pointer("/arguments/game").and_then(Value::as_array) {
        for entry in game {
            match entry {
                Value::String(text) => args.push(text.clone()),
                Value::Object(_) => {
                    if !rule_allows(entry.get("rules")) {
                        continue;
                    }
                    if let Some(value) = entry.get("value") {
                        push_strings(&mut args, value);
                    }
                }
                _ => {}
            }
        }
    } else if let Some(legacy) = json.get("minecraftArguments").and_then(Value::as_str) {
        args.extend(legacy.split_whitespace().map(str::to_owned));
    }

    let replacements = [
        ("${auth_player_name}", account.username.clone()),
        ("${version_name}", version_id.to_owned()),
        ("${game_directory}", game_dir.to_string_lossy().into_owned()),
        ("${assets_root}", assets_dir.to_string_lossy().into_owned()),
        ("${game_assets}", assets_dir.to_string_lossy().into_owned()),
        ("${assets_index_name}", assets_index.to_owned()),
        ("${auth_uuid}", account.uuid.clone()),
        (
            "${auth_access_token}",
            if account.access_token.is_empty() {
                "0".to_owned()
            } else {
                account.access_token.clone()
            },
        ),
        (
            "${user_type}",
            if account.account_type == "微软账户" {
                "msa".to_owned()
            } else {
                "legacy".to_owned()
            },
        ),
        ("${version_type}", "Turf Launcher".to_owned()),
        ("${user_properties}", "{}".to_owned()),
        (
            "${natives_directory}",
            natives_dir.to_string_lossy().into_owned(),
        ),
        ("${launcher_name}", "Turf Launcher".to_owned()),
        ("${launcher_version}", env!("CARGO_PKG_VERSION").to_owned()),
        ("${classpath_separator}", ";".to_owned()),
        ("${classpath}", classpath),
        (
            "${library_directory}",
            libraries_dir.to_string_lossy().into_owned(),
        ),
        ("${max_memory}", memory.to_string()),
        ("${authlib_injector_param}", String::new()),
        ("${clientid}", String::new()),
        ("${auth_xuid}", String::new()),
        ("${user_properties}", "{}".to_owned()),
    ];

    for arg in &mut args {
        for (key, value) in &replacements {
            if arg.contains(key) {
                *arg = arg.replace(key, value);
            }
        }
    }

    Ok(args)
}

fn maven_path(name: &str) -> String {
    let mut parts = name.split(':');
    let group = parts.next().unwrap_or_default();
    let artifact = parts.next().unwrap_or_default();
    let version = parts.next().unwrap_or_default();
    let classifier = parts.next();
    let file = match classifier {
        Some(value) if !value.is_empty() => format!("{artifact}-{version}-{value}.jar"),
        _ => format!("{artifact}-{version}.jar"),
    };
    format!(
        "{}/{}/{}/{}",
        group.replace('.', "/"),
        artifact,
        version,
        file
    )
}

fn classpath(
    json: &Value,
    libraries_dir: &Path,
    version_dir: &Path,
    jar_id: &str,
    version_id: &str,
) -> String {
    let mut entries: Vec<String> = Vec::new();

    if let Some(libraries) = json.get("libraries").and_then(Value::as_array) {
        for library in libraries {
            if !rule_allows(library.get("rules")) {
                continue;
            }
            let path = library
                .pointer("/downloads/artifact/path")
                .and_then(Value::as_str)
                .map(|value| value.to_owned())
                .or_else(|| library.get("name").and_then(Value::as_str).map(maven_path));
            let Some(path) = path else {
                continue;
            };
            let entry = libraries_dir.join(path).to_string_lossy().into_owned();
            if !entries.contains(&entry) {
                entries.push(entry);
            }
        }
    }

    let client_jar = if version_dir.join(format!("{version_id}.jar")).is_file() {
        version_dir.join(format!("{version_id}.jar"))
    } else {
        libraries_dir
            .parent()
            .unwrap_or(version_dir)
            .join("versions")
            .join(jar_id)
            .join(format!("{jar_id}.jar"))
    };
    entries.push(client_jar.to_string_lossy().into_owned());

    entries.join(";")
}

fn rule_allows(rules: Option<&Value>) -> bool {
    let Some(Value::Array(rules)) = rules else {
        return true;
    };
    if rules.is_empty() {
        return true;
    }

    let mut allowed = false;
    for rule in rules {
        let action = rule
            .get("action")
            .and_then(Value::as_str)
            .unwrap_or("allow");
        if rule_matches(rule) {
            allowed = action == "allow";
        }
    }

    allowed
}

fn rule_matches(rule: &Value) -> bool {
    if let Some(os) = rule.get("os") {
        if let Some(name) = os.get("name").and_then(Value::as_str) {
            if name != "windows" {
                return false;
            }
        }
        if let Some(arch) = os.get("arch").and_then(Value::as_str) {
            if arch != "x86_64" && arch != "amd64" {
                return false;
            }
        }
    }

    if let Some(features) = rule.get("features").and_then(Value::as_object) {
        for value in features.values() {
            if value.as_bool().unwrap_or(false) {
                return false;
            }
        }
    }

    true
}

fn push_strings(target: &mut Vec<String>, value: &Value) {
    match value {
        Value::String(text) => target.push(text.clone()),
        Value::Array(items) => {
            for item in items {
                if let Value::String(text) = item {
                    target.push(text.clone());
                }
            }
        }
        _ => {}
    }
}

fn game_log(game_dir: &Path) -> Result<File, String> {
    let dir = game_dir.join("logs");
    fs::create_dir_all(&dir).map_err(|error| format!("创建日志目录失败：{error}"))?;
    File::create(dir.join("turf-launcher.log"))
        .map_err(|error| format!("创建日志文件失败：{error}"))
}

fn javaw_path(java: &str) -> PathBuf {
    let path = PathBuf::from(java);
    let candidate = path.with_file_name("javaw.exe");
    if candidate.is_file() {
        candidate
    } else {
        path
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(path: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("json")
    }

    #[test]
    fn merge_fabric_profile_into_parent() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.tmp-verify/game");
        let parent = dir.join("versions/1.20.1/1.20.1.json");
        let child =
            dir.join("versions/fabric-loader-0.16.9-1.20.1/fabric-loader-0.16.9-1.20.1.json");
        if !parent.is_file() || !child.is_file() {
            return;
        }

        let merged = merge_version(read(&parent), read(&child));
        assert_eq!(
            merged.get("mainClass").and_then(Value::as_str),
            Some("net.fabricmc.loader.impl.launch.knot.KnotClient")
        );
        assert_eq!(
            merged
                .get("assetIndex")
                .and_then(|value| value.get("id"))
                .and_then(Value::as_str),
            Some("5")
        );
        let libraries = merged
            .get("libraries")
            .and_then(Value::as_array)
            .expect("libraries");
        assert!(libraries.len() > 20);
        assert!(libraries
            .iter()
            .any(|item| item.get("name").and_then(Value::as_str) == Some("org.ow2.asm:asm:9.7.1")));

        let settings = Settings {
            game_dir: dir.to_string_lossy().into_owned(),
            mirror: "official".to_owned(),
            custom_mirror: String::new(),
            auto_mirror: false,
            connections: 8,
            verify_files: true,
            java_path: String::new(),
            username: "Player".to_owned(),
            memory_mb: 2048,
        };
        let account = LaunchAccount {
            username: "Player".to_owned(),
            uuid: "00000000000000000000000000000000".to_owned(),
            access_token: String::new(),
            account_type: "离线账户".to_owned(),
        };
        let args = build_arguments(
            &merged,
            &dir,
            "fabric-loader-0.16.9-1.20.1",
            "1.20.1",
            &settings,
            &account,
        )
        .expect("args");

        assert!(args.iter().any(|arg| arg == "-cp"));
        assert!(args
            .iter()
            .any(|arg| arg.contains("fabric-loader-0.16.9.jar")));
        assert!(args
            .iter()
            .any(|arg| arg.contains("versions\\1.20.1\\1.20.1.jar")));
        assert!(args
            .iter()
            .any(|arg| arg == "net.fabricmc.loader.impl.launch.knot.KnotClient"));
        let leftover: Vec<&String> = args.iter().filter(|arg| arg.contains("${")).collect();
        assert!(leftover.is_empty(), "未替换：{leftover:?}");
    }
}
