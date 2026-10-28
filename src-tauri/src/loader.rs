use std::{fs, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{download, mirror::Mirror, settings::Settings};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LoaderVersion {
    pub version: String,
    pub stable: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct FabricLoader {
    version: String,
    stable: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct FabricProfile {
    id: String,
    #[serde(rename = "inheritsFrom")]
    inherits_from: String,
    #[serde(default)]
    libraries: Vec<Value>,
    #[serde(rename = "mainClass", default)]
    main_class: Option<String>,
    #[serde(default)]
    arguments: Option<Value>,
    #[serde(rename = "releaseTime", default)]
    release_time: Option<String>,
    #[serde(default)]
    time: Option<String>,
}

fn loader_meta(loader: &str) -> &'static str {
    if loader == "quilt" {
        "https://meta.quiltmc.org/v3/versions/loader"
    } else {
        "https://meta.fabricmc.net/v2/versions/loader"
    }
}

pub async fn list_loaders(
    http: &reqwest::Client,
    loader: &str,
) -> Result<Vec<LoaderVersion>, String> {
    let response = http
        .get(loader_meta(loader))
        .send()
        .await
        .map_err(|error| format!("获取加载器版本失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("获取加载器版本失败：HTTP {}", response.status()));
    }
    let list: Vec<FabricLoader> = response
        .json()
        .await
        .map_err(|error| format!("解析加载器版本失败：{error}"))?;
    Ok(list
        .into_iter()
        .map(|entry| LoaderVersion {
            version: entry.version,
            stable: entry.stable,
        })
        .collect())
}

pub async fn install(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    loader: &str,
    game_version: &str,
    loader_version: &str,
    instance_name: Option<&str>,
) -> Result<String, String> {
    let url = format!(
        "{}/{game_version}/{loader_version}/profile/json",
        loader_meta(loader)
    );
    let response = http
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("获取加载器档案失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "获取加载器档案失败：HTTP {}（{loader} {loader_version} / {game_version}）",
            response.status()
        ));
    }
    let profile: FabricProfile = response
        .json()
        .await
        .map_err(|error| format!("解析加载器档案失败：{error}"))?;

    let game_dir = Path::new(&settings.game_dir);
    let parent_json = game_dir
        .join("versions")
        .join(&profile.inherits_from)
        .join(format!("{}.json", profile.inherits_from));
    if !parent_json.is_file() {
        return Err(format!(
            "需要先安装 {} 原版，加载器只能叠加在已安装的版本上",
            profile.inherits_from
        ));
    }

    let version_id = match instance_name {
        Some(name) => download::sanitize_instance(name)?,
        None => profile.id.clone(),
    };
    let dir = game_dir.join("versions").join(&version_id);
    fs::create_dir_all(&dir).map_err(|error| format!("创建实例目录失败：{error}"))?;

    let mut json = serde_json::Map::new();
    json.insert("id".to_owned(), Value::String(version_id.clone()));
    json.insert(
        "inheritsFrom".to_owned(),
        Value::String(profile.inherits_from.clone()),
    );
    if let Some(main_class) = profile.main_class {
        json.insert("mainClass".to_owned(), Value::String(main_class));
    }
    if let Some(arguments) = profile.arguments {
        json.insert("arguments".to_owned(), arguments);
    }
    if let Some(time) = profile.release_time {
        json.insert("releaseTime".to_owned(), Value::String(time));
    } else if let Some(time) = profile.time {
        json.insert("releaseTime".to_owned(), Value::String(time));
    }
    json.insert("type".to_owned(), Value::String("release".to_owned()));
    json.insert("libraries".to_owned(), Value::Array(profile.libraries));

    let path = dir.join(format!("{version_id}.json"));
    let text = serde_json::to_string_pretty(&Value::Object(json))
        .map_err(|error| format!("写入加载器档案失败：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("写入加载器档案失败：{error}"))?;

    let libraries = download::libraries_of(&path)?;
    let task = std::sync::Arc::new(download::TaskHandle::new(&version_id));
    task.set_phase_without_app("download", "正在下载加载器依赖");
    download::download_libraries(http, mirror, settings, &task, libraries).await?;

    Ok(version_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mirror::MirrorKind;

    #[test]
    #[ignore = "需要网络与真实游戏目录，手动运行"]
    fn install_fabric_into_temp_dir() {
        let game_dir = std::env::var("TURF_TEST_GAME_DIR").expect("TURF_TEST_GAME_DIR");
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .expect("client");
        let mirror = Mirror {
            kind: MirrorKind::Official,
            base: String::new(),
        };
        let settings = Settings {
            game_dir,
            mirror: "official".to_owned(),
            custom_mirror: String::new(),
            auto_mirror: false,
            connections: 8,
            verify_files: true,
            java_path: String::new(),
            username: "Player".to_owned(),
            memory_mb: 2048,
        };
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        let id = runtime
            .block_on(install(
                &http, &mirror, &settings, "fabric", "1.20.1", "0.16.9", None,
            ))
            .expect("install");
        assert_eq!(id, "fabric-loader-0.16.9-1.20.1");
        let profile = Path::new(&settings.game_dir)
            .join("versions")
            .join(&id)
            .join(format!("{id}.json"));
        let text = std::fs::read_to_string(&profile).expect("profile");
        let json: Value = serde_json::from_str(&text).expect("json");
        assert_eq!(
            json.get("mainClass").and_then(Value::as_str),
            Some("net.fabricmc.loader.impl.launch.knot.KnotClient")
        );
        let libs = download::libraries_of(&profile).expect("libs");
        assert_eq!(libs.len(), 8);
    }
}
