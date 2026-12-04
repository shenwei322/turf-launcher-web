//! 启动参数拼装。
//!
//! 关键约定：先按参数边界分组，再按需去重。朴素地按 token 去重会把 `-cp a;b` 这种
//! 多值参数拆坏（PCL 的 `ArgumentsJvm.cs` 同样踩过），所以这里只对已知的标量开关
//! 收敛为"最后一次生效"，其余参数原样保留。

use std::{collections::HashMap, path::Path};

use serde_json::Value;

use crate::{account::LaunchAccount, settings::Settings, version::patch::LaunchPatch};

/// 重复出现时只保留最后一次的标量开关。`-D` 与 `-X` 类按前缀识别，见 `flag_key`。
const SINGLE_KEYS: &[&str] = &[
    "-Xmx",
    "-Xms",
    "-Xss",
    "-cp",
    "-classpath",
    "-p",
    "--module-path",
    "-Djava.library.path",
];

pub(crate) fn build(
    patch: &LaunchPatch,
    settings: &Settings,
    account: &LaunchAccount,
) -> Result<Vec<String>, String> {
    let json = &patch.json;
    let game_dir = patch.game_dir.as_path();
    let game_root = patch.game_root.as_path();
    let version_id = patch.version_id.as_str();
    let jar_id = patch.jar_id.as_str();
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
    let natives_dir = patch.version_dir.join("natives");
    // Forge 用 `-p` 把 patched client 作为 minecraft 模块加载；原版 jar 留在 classpath 上会被当成
    // 自动模块 `_1._20._1`，与 minecraft 模块导出同一个包，模块解析直接抛 ResolutionException。
    let modular = patch.modular;
    let classpath = classpath(
        json,
        &libraries_dir,
        &patch.version_dir,
        jar_id,
        version_id,
        !modular,
    );
    let memory = settings.memory_mb.max(512);

    let mut jvm: Vec<String> = vec![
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
        jvm.push(format!("-Djava.library.path={}", natives_dir.display()));
    }

    // 第三方 Yggdrasil：没有注入器时正版登录流程会失败，宁可启动前报错。
    if !account.server.trim().is_empty() {
        let jar = game_dir.join("authlib-injector.jar");
        jvm.push(authlib_param(&jar, &account.server)?);
    }

    if let Some(list) = json.pointer("/arguments/jvm").and_then(Value::as_array) {
        for entry in list {
            match entry {
                Value::String(text) => jvm.push(text.clone()),
                Value::Object(_) => {
                    if !rule_allows(entry.get("rules")) {
                        continue;
                    }
                    if let Some(value) = entry.get("value") {
                        push_strings(&mut jvm, value);
                    }
                }
                _ => {}
            }
        }
    }

    // 用户参数放最后：同样出现 `-Xmx` 时，后写入的那一份才生效。
    for extra in settings.java_args.split_whitespace() {
        jvm.push(extra.to_owned());
    }

    let mut args = dedupe(jvm);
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
        (
            "${game_directory}",
            game_root.to_string_lossy().into_owned(),
        ),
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

/// 一个"参数边界"：开关本身加上紧跟其后的非开关值（如 `-cp a;b`、`-p ALL-MODULE-PATH`）。
struct Group {
    key: String,
    tokens: Vec<String>,
}

fn groups(tokens: &[String]) -> Vec<Group> {
    let mut list: Vec<Group> = Vec::new();
    for token in tokens {
        if token.starts_with('-') && token.parse::<f64>().is_err() {
            list.push(Group {
                key: flag_key(token),
                tokens: vec![token.clone()],
            });
        } else if let Some(last) = list.last_mut() {
            last.tokens.push(token.clone());
        } else {
            list.push(Group {
                key: String::new(),
                tokens: vec![token.clone()],
            });
        }
    }
    list
}

/// `-Xmx4G` → `-Xmx`，`-Dfoo=bar` → `-Dfoo`，其余原样。
fn flag_key(token: &str) -> String {
    if let Some(rest) = token.strip_prefix("-D") {
        let name = rest.split('=').next().unwrap_or(rest);
        return format!("-D{name}");
    }
    if let Some(rest) = token.strip_prefix("-X") {
        let end = rest
            .find(|value: char| !value.is_ascii_alphabetic())
            .unwrap_or(rest.len());
        return format!("-X{}", &rest[..end]);
    }
    token.to_owned()
}

fn dedupe(tokens: Vec<String>) -> Vec<String> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut list: Vec<Group> = Vec::new();

    for group in groups(&tokens) {
        if SINGLE_KEYS.contains(&group.key.as_str()) {
            if let Some(index) = seen.get(&group.key).copied() {
                // 保留原位置、替换为最后一次的取值：classpath 仍在主类之前。
                list[index] = group;
                continue;
            }
            seen.insert(group.key.clone(), list.len());
        }
        list.push(group);
    }

    list.into_iter()
        .flat_map(|group| group.tokens)
        .collect::<Vec<_>>()
}

/// 第三方 Yggdrasil 需要 authlib-injector 作为 javaagent；jar 缺失时明确报错而不是静默用正版登录。
fn authlib_param(jar: &Path, server: &str) -> Result<String, String> {
    if !jar.is_file() {
        return Err(format!(
            "第三方账户需要 authlib-injector：把 authlib-injector.jar 放到 {}",
            jar.display()
        ));
    }
    Ok(format!("-javaagent:{}={}", jar.display(), server.trim()))
}

fn classpath(
    json: &Value,
    libraries_dir: &Path,
    version_dir: &Path,
    jar_id: &str,
    version_id: &str,
    include_client: bool,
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

    if include_client {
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
    }

    entries.join(";")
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

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn flag_key_cuts_value_but_keeps_name() {
        assert_eq!(flag_key("-Xmx4G"), "-Xmx");
        assert_eq!(flag_key("-Xss1m"), "-Xss");
        assert_eq!(flag_key("-Djava.library.path=C:/x"), "-Djava.library.path");
        assert_eq!(flag_key("-cp"), "-cp");
        assert_eq!(flag_key("--module-path"), "--module-path");
    }

    #[test]
    fn groups_keep_multi_value_arguments_together() {
        let list = groups(&tokens(&["-cp", "a.jar;b.jar", "-Dfoo=1", "value"]));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].tokens, tokens(&["-cp", "a.jar;b.jar"]));
        assert_eq!(list[1].tokens, tokens(&["-Dfoo=1", "value"]));
    }

    #[test]
    fn dedupe_keeps_last_scalar_and_its_position() {
        let merged = dedupe(tokens(&[
            "-Xmx2G", "-Dfoo=1", "-Xmx8G", "-cp", "a.jar", "-Dfoo=2",
        ]));
        assert_eq!(
            merged,
            tokens(&["-Xmx8G", "-Dfoo=1", "-cp", "a.jar", "-Dfoo=2"])
        );
    }

    #[test]
    fn dedupe_collapses_classpath_as_one_unit() {
        let merged = dedupe(tokens(&["-cp", "old.jar", "-Dfoo=1", "-cp", "new.jar"]));
        assert_eq!(merged, tokens(&["-cp", "new.jar", "-Dfoo=1"]));
    }

    #[test]
    fn additive_module_flags_survive() {
        let merged = dedupe(tokens(&[
            "--add-opens",
            "java.base/a=ALL-UNNAMED",
            "--add-opens",
            "java.base/b=ALL-UNNAMED",
        ]));
        assert_eq!(merged.len(), 4);
    }

    #[test]
    fn negative_number_is_treated_as_value() {
        let merged = dedupe(tokens(&["-Dfoo=-1"]));
        assert_eq!(merged, tokens(&["-Dfoo=-1"]));
    }

    #[test]
    fn build_prefers_user_memory_and_keeps_single_classpath() {
        let json = serde_json::json!({
            "mainClass": "net.minecraft.client.main.Main",
            "arguments": {
                "jvm": ["-Xmx2G", "-DlibraryDirectory=${library_directory}"],
                "game": ["--username", "${auth_player_name}"]
            }
        });
        let settings = Settings {
            memory_mb: 4096,
            java_args: "-Xmx6G -Dcustom=1".to_owned(),
            ..Settings::default()
        };
        let account = LaunchAccount {
            username: "Steve".to_owned(),
            uuid: "0".repeat(32),
            access_token: String::new(),
            account_type: "离线账户".to_owned(),
            server: String::new(),
        };
        let patch = fixture(json, "1.20.1", "1.20.1", false);

        let args = build(&patch, &settings, &account).expect("args");

        let memories: Vec<&String> = args.iter().filter(|arg| arg.starts_with("-Xmx")).collect();
        assert_eq!(memories, vec!["-Xmx6G"]);
        assert_eq!(
            args.iter().filter(|arg| *arg == "-cp").count(),
            1,
            "classpath 只能出现一次"
        );
        assert!(args.iter().any(|arg| arg == "Steve"));
        assert!(args.iter().all(|arg| !arg.contains("${")));
        let main = args
            .iter()
            .position(|arg| arg == "net.minecraft.client.main.Main")
            .expect("main class");
        let cp = args.iter().position(|arg| arg == "-cp").expect("-cp");
        assert!(cp < main, "classpath 必须在主类之前");
    }

    #[test]
    fn authlib_param_requires_jar_and_builds_javaagent() {
        assert!(authlib_param(Path::new("Z:/missing/authlib-injector.jar"), "https://x").is_err());

        let jar = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let param = authlib_param(&jar, "https://littleskin.cn/api/yggdrasil").expect("param");
        assert!(param.starts_with("-javaagent:"), "{param}");
        assert!(
            param.ends_with("=https://littleskin.cn/api/yggdrasil"),
            "{param}"
        );
    }

    fn fixture(json: Value, version_id: &str, jar_id: &str, modular: bool) -> LaunchPatch {
        let game_dir = std::path::PathBuf::from("game");
        LaunchPatch {
            version_id: version_id.to_owned(),
            version_dir: game_dir.join("versions").join(version_id),
            game_dir: game_dir.clone(),
            game_root: game_dir,
            jar_id: jar_id.to_owned(),
            json,
            required_java: 17,
            modular,
            settings: Settings::default(),
        }
    }

    fn read(path: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("json")
    }

    #[test]
    #[ignore = "依赖 ../.tmp-verify 下的真实游戏目录，缺失时静默跳过；手动运行才有意义"]
    fn merge_fabric_profile_into_parent() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.tmp-verify/game");
        let parent = dir.join("versions/1.20.1/1.20.1.json");
        let child =
            dir.join("versions/fabric-loader-0.16.9-1.20.1/fabric-loader-0.16.9-1.20.1.json");
        if !parent.is_file() || !child.is_file() {
            return;
        }

        let merged = crate::version::manifest::merge_version(read(&parent), read(&child));
        assert_eq!(
            merged.get("mainClass").and_then(Value::as_str),
            Some("net.fabricmc.loader.impl.launch.knot.KnotClient")
        );
        let libraries = merged
            .get("libraries")
            .and_then(Value::as_array)
            .expect("libraries");
        assert!(libraries.len() > 20);

        let settings = Settings {
            game_dir: dir.to_string_lossy().into_owned(),
            ..Settings::default()
        };
        let account = LaunchAccount {
            username: "Player".to_owned(),
            uuid: "0".repeat(32),
            access_token: String::new(),
            account_type: "离线账户".to_owned(),
            server: String::new(),
        };
        let patch = fixture(merged, "fabric-loader-0.16.9-1.20.1", "1.20.1", false);
        let args = build(&patch, &settings, &account).expect("args");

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

    #[test]
    #[ignore = "需要 TURF_TEST_GAME_DIR 指向已装 Forge 实例的游戏目录，缺失时静默跳过"]
    fn forge_arguments_expand_module_path() {
        let Ok(game_dir) = std::env::var("TURF_TEST_GAME_DIR") else {
            return;
        };
        let dir = Path::new(&game_dir);
        let parent = dir.join("versions/1.20.1/1.20.1.json");
        let child = dir.join("versions/1.20.1-forge-47.4.0/1.20.1-forge-47.4.0.json");
        if !parent.is_file() || !child.is_file() {
            return;
        }

        let merged = crate::version::manifest::merge_version(read(&parent), read(&child));
        let settings = Settings {
            game_dir: game_dir.clone(),
            ..Settings::default()
        };
        let account = LaunchAccount {
            username: "Player".to_owned(),
            uuid: "0".repeat(32),
            access_token: String::new(),
            account_type: "离线账户".to_owned(),
            server: String::new(),
        };
        let patch = fixture(merged, "1.20.1-forge-47.4.0", "1.20.1", true);
        let args = build(&patch, &settings, &account).expect("args");

        let leftover: Vec<&String> = args.iter().filter(|arg| arg.contains("${")).collect();
        assert!(leftover.is_empty(), "未替换：{leftover:?}");
        assert!(args.iter().any(|arg| arg == "-p"), "缺少 module path");
        assert!(args.iter().any(|arg| arg == "ALL-MODULE-PATH"));
        assert!(args
            .iter()
            .any(|arg| arg.starts_with("-DlibraryDirectory=")));
        assert!(args.iter().any(|arg| arg.contains("bootstraplauncher")));
        assert!(args
            .iter()
            .any(|arg| arg == "cpw.mods.bootstraplauncher.BootstrapLauncher"));
    }
}
