//! Forge / NeoForge 官方 installer jar 的解包层。
//!
//! 每个 installer 只会调用一两次，重开 zip 的开销可以接受，不为此引入持有文件句柄的结构体。

use std::fs;
use std::io::Read;
use std::path::Path;

use serde_json::{json, Value};
use zip::ZipArchive;

#[derive(Debug)]
pub(crate) struct InstallerBundle {
    /// `version.json` 解析后的值；installer 没有该条目时为 `Value::Null`
    pub(crate) version_json: Value,
    /// `install_profile.json` 解析后的值
    pub(crate) profile: Value,
    /// `data/client.lzma` 的原始字节
    pub(crate) client_lzma: Vec<u8>,
}

fn open_installer(path: &Path) -> Result<ZipArchive<fs::File>, String> {
    let file = fs::File::open(path)
        .map_err(|error| format!("打开安装器失败（{}）：{error}", path.display()))?;
    ZipArchive::new(file).map_err(|error| format!("读取安装器失败（{}）：{error}", path.display()))
}

fn read_entry_bytes(archive: &mut ZipArchive<fs::File>, name: &str) -> Result<Vec<u8>, String> {
    let mut entry = archive
        .by_name(name)
        .map_err(|error| format!("安装器缺少 {name}：{error}"))?;
    let mut bytes = Vec::new();
    entry
        .read_to_end(&mut bytes)
        .map_err(|error| format!("读取 {name} 失败：{error}"))?;
    Ok(bytes)
}

/// 一次性读出安装器内与安装相关的三个条目。
/// `path` 是 installer jar 的本地路径。
pub(crate) fn read_installer(path: &Path) -> Result<InstallerBundle, String> {
    let mut archive = open_installer(path)?;

    let profile_bytes = match archive.by_name("install_profile.json") {
        Ok(mut entry) => {
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).map_err(|error| {
                format!(
                    "读取 install_profile.json 失败（{}）：{error}",
                    path.display()
                )
            })?;
            bytes
        }
        Err(_) => {
            return Err(format!(
                "安装器缺少 install_profile.json（{}）",
                path.display()
            ))
        }
    };
    let profile: Value = serde_json::from_slice(&profile_bytes).map_err(|error| {
        format!(
            "解析 install_profile.json 失败（{}）：{error}",
            path.display()
        )
    })?;
    if !profile.is_object() {
        return Err(format!(
            "install_profile.json 不是 JSON 对象（{}）",
            path.display()
        ));
    }

    let version_json = match archive.by_name("version.json") {
        Ok(mut entry) => {
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).map_err(|error| {
                format!("读取 version.json 失败（{}）：{error}", path.display())
            })?;
            serde_json::from_slice(&bytes)
                .map_err(|error| format!("解析 version.json 失败（{}）：{error}", path.display()))?
        }
        Err(_) => Value::Null,
    };

    let client_lzma = read_entry_bytes(&mut archive, "data/client.lzma")
        .map_err(|error| format!("{error}（{}）", path.display()))?;

    Ok(InstallerBundle {
        version_json,
        profile,
        client_lzma,
    })
}

pub(crate) fn check_profile_name(
    profile: &Value,
    expected: &str,
    game_version: &str,
) -> Result<(), String> {
    let Some(actual) = profile.get("profileName").and_then(Value::as_str) else {
        return Err(format!("安装器档案名缺失，期望 {expected}"));
    };
    if actual.eq_ignore_ascii_case(expected) {
        return Ok(());
    }
    if expected.eq_ignore_ascii_case("neoforge")
        && actual.eq_ignore_ascii_case("forge")
        && game_version == "1.20.1"
    {
        return Ok(());
    }
    Err(format!(
        "安装器档案名为 {actual}，与期望的 {expected} 不符（游戏版本 {game_version}）"
    ))
}

/// `processors` 缺失或为空数组的是 Legacy 安装器（1.12 及更早），没有后处理步骤可跑。
pub(crate) fn is_legacy(profile: &Value) -> bool {
    match profile.get("processors") {
        Some(Value::Array(list)) => list.is_empty(),
        _ => true,
    }
}

/// 新版 installer 用 `version.json`；Legacy 没有它，退回 `install_profile.versionInfo`。
pub(crate) fn version_template(bundle: &InstallerBundle) -> Result<Value, String> {
    if bundle.version_json.is_object() {
        return Ok(bundle.version_json.clone());
    }
    match bundle.profile.get("versionInfo") {
        Some(info) if info.is_object() => Ok(info.clone()),
        _ => Err("安装器内没有可用的版本信息".to_owned()),
    }
}

/// 只覆写身份字段，其余交给模板与 inheritsFrom 合并。
pub(crate) fn build_version_json(
    template: Value,
    version_id: &str,
    game_version: &str,
) -> Result<Value, String> {
    let Value::Object(mut map) = template else {
        return Err("版本 JSON 模板不是对象".to_owned());
    };
    map.insert("id".to_owned(), Value::String(version_id.to_owned()));
    map.insert(
        "inheritsFrom".to_owned(),
        Value::String(game_version.to_owned()),
    );
    Ok(Value::Object(map))
}

/// 读 installer 里 `maven/<maven 路径>` 对应的条目，用于把 Forge 主 jar 落到 libraries。
pub(crate) fn read_embedded_maven(installer: &Path, maven_path: &str) -> Result<Vec<u8>, String> {
    let maven_path = maven_path.trim_start_matches('/');
    let entry_name = format!("maven/{maven_path}");
    let mut archive = open_installer(installer)?;
    let bytes = read_entry_bytes(&mut archive, &entry_name)
        .map_err(|error| format!("{error}（{}）", installer.display()))?;
    Ok(bytes)
}

/// `install_profile.path` 是 Forge 主 jar（universal / client）的 maven 坐标。
pub(crate) fn main_jar_coordinate(profile: &Value) -> Option<String> {
    profile
        .get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
}

pub(crate) fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建目录失败（{}）：{error}", parent.display()))?;
        }
    }
    let text = serde_json::to_string_pretty(value)
        .map_err(|error| format!("序列化 JSON 失败（{}）：{error}", path.display()))?;
    fs::write(path, text).map_err(|error| format!("写入 JSON 失败（{}）：{error}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;

    fn temp_dir(case: &str) -> PathBuf {
        std::env::temp_dir().join(format!("turf-profile-test-{}-{case}", std::process::id()))
    }

    fn make_installer(path: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(path).expect("create");
        let mut writer = zip::ZipWriter::new(file);
        let options: zip::write::FileOptions<'_, ()> = zip::write::FileOptions::default();
        for (name, bytes) in entries {
            writer.start_file(name.to_string(), options).expect("start");
            writer.write_all(bytes).expect("write");
        }
        writer.finish().expect("finish");
    }

    fn cleanup(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }

    fn full_profile() -> String {
        json!({
            "profileName": "forge",
            "processors": [],
            "versionInfo": { "id": "1.20.1-forge-47.4.0", "inheritsFrom": "1.20.1", "type": "release" }
        })
        .to_string()
    }

    #[test]
    fn read_installer_full() {
        let dir = temp_dir("full");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("forge-installer.jar");
        make_installer(
            &installer,
            &[
                ("install_profile.json", full_profile().as_bytes()),
                (
                    "version.json",
                    br#"{"id":"1.20.1-forge-47.4.0","inheritsFrom":"1.20.1"}"#,
                ),
                ("data/client.lzma", b"\x5d\x00\x00\x80\x00lzma-bytes"),
            ],
        );
        let bundle = read_installer(&installer).expect("read");
        assert_eq!(bundle.profile["profileName"], "forge");
        assert_eq!(bundle.version_json["id"], "1.20.1-forge-47.4.0");
        assert_eq!(bundle.client_lzma, b"\x5d\x00\x00\x80\x00lzma-bytes");
        cleanup(&dir);
    }

    #[test]
    fn read_installer_legacy_without_version_json() {
        let dir = temp_dir("legacy");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("legacy-installer.jar");
        make_installer(
            &installer,
            &[
                ("install_profile.json", full_profile().as_bytes()),
                ("data/client.lzma", b"lzma"),
            ],
        );
        let bundle = read_installer(&installer).expect("read");
        assert!(bundle.version_json.is_null());
        let template = version_template(&bundle).expect("template");
        assert_eq!(template["id"], "1.20.1-forge-47.4.0");
        assert_eq!(template["type"], "release");
        cleanup(&dir);
    }

    #[test]
    fn read_installer_missing_client_lzma() {
        let dir = temp_dir("no-lzma");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("no-lzma.jar");
        make_installer(
            &installer,
            &[("install_profile.json", full_profile().as_bytes())],
        );
        let error = read_installer(&installer).expect_err("should fail");
        assert!(error.contains("data/client.lzma"), "{error}");
        cleanup(&dir);
    }

    #[test]
    fn read_installer_missing_profile() {
        let dir = temp_dir("no-profile");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("no-profile.jar");
        make_installer(&installer, &[("data/client.lzma", b"lzma")]);
        let error = read_installer(&installer).expect_err("should fail");
        assert!(error.contains("install_profile.json"), "{error}");
        cleanup(&dir);
    }

    #[test]
    fn read_installer_profile_not_object() {
        let dir = temp_dir("profile-array");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("profile-array.jar");
        make_installer(
            &installer,
            &[
                ("install_profile.json", b"[1,2,3]"),
                ("data/client.lzma", b"lzma"),
            ],
        );
        let error = read_installer(&installer).expect_err("should fail");
        assert!(error.contains("不是 JSON 对象"), "{error}");
        cleanup(&dir);
    }

    #[test]
    fn read_installer_not_a_zip() {
        let dir = temp_dir("not-zip");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("garbage.jar");
        fs::write(&installer, b"this is definitely not a zip file").unwrap();
        let error = read_installer(&installer).expect_err("should fail");
        assert!(error.contains("读取安装器失败"), "{error}");
        assert!(error.contains("garbage.jar"), "{error}");
        cleanup(&dir);
    }

    #[test]
    fn check_profile_name_cases() {
        let profile = json!({ "profileName": "forge" });
        assert!(check_profile_name(&profile, "forge", "1.20.1").is_ok());
        assert!(check_profile_name(&profile, "FORGE", "1.20.1").is_ok());
        let error = check_profile_name(&profile, "neoforge", "1.21").expect_err("should fail");
        assert!(error.contains("forge"), "{error}");

        let missing = json!({});
        let error = check_profile_name(&missing, "forge", "1.20.1").expect_err("should fail");
        assert!(error.contains("缺失"), "{error}");
    }

    #[test]
    fn check_profile_name_neoforge_1201_allows_forge() {
        let profile = json!({ "profileName": "forge" });
        assert!(check_profile_name(&profile, "neoforge", "1.20.1").is_ok());
        assert!(check_profile_name(&profile, "NeoForge", "1.20.1").is_ok());
        assert!(check_profile_name(&profile, "neoforge", "1.21").is_err());
    }

    #[test]
    fn is_legacy_cases() {
        assert!(is_legacy(&json!({})));
        assert!(is_legacy(&json!({ "processors": [] })));
        assert!(is_legacy(&json!({ "processors": "not-an-array" })));
        assert!(!is_legacy(&json!({ "processors": [{ "jar": "x" }] })));
    }

    #[test]
    fn build_version_json_overwrites_identity_and_keeps_rest() {
        let template = json!({
            "id": "1.20.1-forge-47.4.0",
            "inheritsFrom": "1.20.1",
            "releaseTime": "2024-01-01T00:00:00+00:00",
            "type": "release",
            "mainClass": "cpw.mods.bootstraplauncher.BootstrapLauncher"
        });
        let result = build_version_json(template, "my-instance", "1.20.1").expect("build");
        assert_eq!(result["id"], "my-instance");
        assert_eq!(result["inheritsFrom"], "1.20.1");
        assert_eq!(result["releaseTime"], "2024-01-01T00:00:00+00:00");
        assert_eq!(result["type"], "release");
        assert_eq!(
            result["mainClass"],
            "cpw.mods.bootstraplauncher.BootstrapLauncher"
        );
    }

    #[test]
    fn build_version_json_rejects_non_object() {
        let error = build_version_json(json!([]), "x", "1.20.1").expect_err("should fail");
        assert!(error.contains("不是对象"), "{error}");
        let error = build_version_json(Value::Null, "x", "1.20.1").expect_err("should fail");
        assert!(error.contains("不是对象"), "{error}");
    }

    #[test]
    fn read_embedded_maven_cases() {
        let dir = temp_dir("maven");
        fs::create_dir_all(&dir).unwrap();
        let installer = dir.join("maven.jar");
        let coordinate = "net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0.jar";
        let entry_name = format!("maven/{coordinate}");
        make_installer(
            &installer,
            &[
                ("install_profile.json", full_profile().as_bytes()),
                (entry_name.as_str(), b"universal-jar-bytes"),
            ],
        );
        let bytes = read_embedded_maven(&installer, coordinate).expect("read");
        assert_eq!(bytes, b"universal-jar-bytes");
        let bytes = read_embedded_maven(&installer, &format!("/{coordinate}"))
            .expect("read with leading slash");
        assert_eq!(bytes, b"universal-jar-bytes");
        let error = read_embedded_maven(&installer, "net/missing/1.0/missing-1.0.jar")
            .expect_err("should fail");
        assert!(
            error.contains("maven/net/missing/1.0/missing-1.0.jar"),
            "{error}"
        );
        cleanup(&dir);
    }

    #[test]
    fn main_jar_coordinate_cases() {
        let profile = json!({ "path": "net/minecraftforge:forge:1.20.1-47.4.0" });
        assert_eq!(
            main_jar_coordinate(&profile).as_deref(),
            Some("net/minecraftforge:forge:1.20.1-47.4.0")
        );
        assert!(main_jar_coordinate(&json!({})).is_none());
        assert!(main_jar_coordinate(&json!({ "path": "" })).is_none());
        assert!(main_jar_coordinate(&json!({ "path": 42 })).is_none());
    }

    #[test]
    fn write_json_creates_nested_dirs() {
        let dir = temp_dir("write-json");
        let target = dir.join("a").join("b").join("c").join("version.json");
        let value = json!({ "id": "x", "nested": { "k": [1, 2, 3] } });
        write_json(&target, &value).expect("write");
        let text = fs::read_to_string(&target).expect("read back");
        let parsed: Value = serde_json::from_str(&text).expect("parse");
        assert_eq!(parsed, value);
        cleanup(&dir);
    }
}
