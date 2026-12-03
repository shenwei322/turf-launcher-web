use std::{fs, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{download, mirror::Mirror, settings::Settings};

mod install_forgelike;
mod processors;
mod profile;

const FORGE_MAVEN: &str = "https://maven.minecraftforge.net/net/minecraftforge/forge";
const NEOFORGE_MAVEN: &str = "https://maven.neoforged.net/releases/net/neoforged/neoforge";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoaderKind {
    Fabric,
    Quilt,
    Forge,
    NeoForge,
}

impl LoaderKind {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "fabric" => Ok(Self::Fabric),
            "quilt" => Ok(Self::Quilt),
            "forge" => Ok(Self::Forge),
            "neoforge" => Ok(Self::NeoForge),
            other => Err(format!("未知的加载器：{other}")),
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Fabric => "fabric",
            Self::Quilt => "quilt",
            Self::Forge => "forge",
            Self::NeoForge => "neoforge",
        }
    }

    /// Forge 系没有 meta 档案，只能跑官方 installer。
    pub fn uses_installer(self) -> bool {
        matches!(self, Self::Forge | Self::NeoForge)
    }
}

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

/// `/v2/versions/loader/{mc}` 返回的是 `{ loader: {...}, intermediary: {...} }`，
/// 只有不带版本号的 `/v2/versions/loader` 才是裸的 loader 数组。
#[derive(Debug, Clone, Deserialize)]
struct FabricLoaderEntry {
    loader: FabricLoader,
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

/// meta.fabricmc.net / meta.quiltmc.org 在部分网络下不可达，优先走 BMCLAPI 镜像。
fn loader_meta(loader: &str, game_version: &str) -> Vec<String> {
    if loader == "quilt" {
        vec![
            format!("https://bmclapi2.bangbang93.com/quilt-meta/v3/versions/loader/{game_version}"),
            format!("https://meta.quiltmc.org/v3/versions/loader/{game_version}"),
        ]
    } else {
        vec![
            format!(
                "https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader/{game_version}"
            ),
            format!("https://meta.fabricmc.net/v2/versions/loader/{game_version}"),
        ]
    }
}

fn loader_profile_urls(loader: &str, game_version: &str, loader_version: &str) -> Vec<String> {
    let suffix = format!("{game_version}/{loader_version}/profile/json");
    if loader == "quilt" {
        vec![
            format!("https://bmclapi2.bangbang93.com/quilt-meta/v3/versions/loader/{suffix}"),
            format!("https://meta.quiltmc.org/v3/versions/loader/{suffix}"),
        ]
    } else {
        vec![
            format!("https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader/{suffix}"),
            format!("https://meta.fabricmc.net/v2/versions/loader/{suffix}"),
        ]
    }
}

async fn fetch_fabric_profile(
    http: &reqwest::Client,
    loader: &str,
    game_version: &str,
    loader_version: &str,
) -> Result<FabricProfile, String> {
    let mut last_error = String::new();
    for url in loader_profile_urls(loader, game_version, loader_version) {
        match http.get(&url).send().await {
            Ok(response) if response.status().is_success() => {
                match response.json::<FabricProfile>().await {
                    Ok(profile) => return Ok(profile),
                    Err(error) => last_error = format!("解析加载器档案失败：{error}"),
                }
            }
            Ok(response) => {
                last_error = format!("获取加载器档案失败：HTTP {}", response.status());
            }
            Err(error) => last_error = format!("获取加载器档案失败：{error}"),
        }
    }
    Err(last_error)
}

pub async fn list_loaders(
    http: &reqwest::Client,
    loader: &str,
    game_version: Option<&str>,
) -> Result<Vec<LoaderVersion>, String> {
    let kind = LoaderKind::parse(loader)?;
    match kind {
        LoaderKind::Forge => list_forge(http, game_version).await,
        LoaderKind::NeoForge => list_neoforge(http, game_version).await,
        LoaderKind::Fabric | LoaderKind::Quilt => list_fabric(http, kind.id(), game_version).await,
    }
}

async fn list_fabric(
    http: &reqwest::Client,
    loader: &str,
    game_version: Option<&str>,
) -> Result<Vec<LoaderVersion>, String> {
    let Some(game_version) = game_version
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Err("请先选择游戏版本".to_owned());
    };
    let mut last_error = String::new();
    for url in loader_meta(loader, game_version) {
        match fetch_fabric_list(http, &url).await {
            Ok(list) => return Ok(list),
            // 保留第一个（镜像）的失败原因，官方源多半是被墙超时，信息量更小。
            Err(error) => {
                if last_error.is_empty() {
                    last_error = error;
                }
            }
        }
    }
    Err(last_error)
}

async fn fetch_fabric_list(
    http: &reqwest::Client,
    url: &str,
) -> Result<Vec<LoaderVersion>, String> {
    let response = http.get(url).send().await.map_err(|error| {
        let mut text = format!("获取加载器版本失败：{error}");
        let mut source = std::error::Error::source(&error);
        while let Some(inner) = source {
            text.push_str(&format!("（{inner}）"));
            source = inner.source();
        }
        text
    })?;
    if !response.status().is_success() {
        return Err(format!("获取加载器版本失败：HTTP {}", response.status()));
    }
    let list: Vec<FabricLoaderEntry> = response
        .json()
        .await
        .map_err(|error| format!("解析加载器版本失败：{error}"))?;
    Ok(list
        .into_iter()
        .map(|entry| LoaderVersion {
            version: entry.loader.version,
            stable: entry.loader.stable,
        })
        .collect())
}

/// Forge 的 maven 版本号本身就是 `<mc>-<forge>`，直接按前缀过滤即可。
async fn list_forge(
    http: &reqwest::Client,
    game_version: Option<&str>,
) -> Result<Vec<LoaderVersion>, String> {
    let xml = fetch_text(http, &format!("{FORGE_MAVEN}/maven-metadata.xml")).await?;
    let mut list = xml_versions(&xml);
    if let Some(mc) = game_version
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let prefix = format!("{mc}-");
        list.retain(|version| version.starts_with(&prefix));
    }
    list.reverse();
    Ok(list
        .into_iter()
        .map(|version| LoaderVersion {
            version,
            stable: false,
        })
        .collect())
}

/// NeoForge 的版本号是 `<mc-minor>.<mc-patch>.<build>`，mc 由前两段推回。
async fn list_neoforge(
    http: &reqwest::Client,
    game_version: Option<&str>,
) -> Result<Vec<LoaderVersion>, String> {
    let xml = fetch_text(http, &format!("{NEOFORGE_MAVEN}/maven-metadata.xml")).await?;
    let mut list = xml_versions(&xml);
    if let Some(mc) = game_version
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        list.retain(|version| neoforge_mc(version).as_deref() == Some(mc));
    }
    list.reverse();
    Ok(list
        .into_iter()
        .map(|version| LoaderVersion {
            version,
            stable: false,
        })
        .collect())
}

/// NeoForge 版本号是 `<mc 主>.<mc 次>.<mc 补丁>.<build>`，26 之后 Minecraft 改用不带前导 1 的版本号。
fn neoforge_mc(version: &str) -> Option<String> {
    let parts: Vec<&str> = version.split('.').collect();
    let major: u32 = parts.first()?.parse().ok()?;
    let minor: u32 = parts
        .get(1)
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    let patch: u32 = parts
        .get(2)
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    Some(if major >= 26 {
        if patch == 0 {
            format!("{major}.{minor}")
        } else {
            format!("{major}.{minor}.{patch}")
        }
    } else if minor == 0 {
        format!("1.{major}")
    } else {
        format!("1.{major}.{minor}")
    })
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
    let kind = LoaderKind::parse(loader)?;
    if kind.uses_installer() {
        install_installer(
            http,
            settings,
            kind.id(),
            game_version,
            loader_version,
            instance_name,
        )
        .await
    } else {
        install_profile(
            http,
            mirror,
            settings,
            kind.id(),
            game_version,
            loader_version,
            instance_name,
        )
        .await
    }
}

async fn install_profile(
    http: &reqwest::Client,
    mirror: &Mirror,
    settings: &Settings,
    loader: &str,
    game_version: &str,
    loader_version: &str,
    instance_name: Option<&str>,
) -> Result<String, String> {
    let profile = fetch_fabric_profile(http, loader, game_version, loader_version).await?;

    let game_dir = Path::new(&settings.game_dir);
    require_parent(game_dir, &profile.inherits_from)?;

    let version_id = match instance_name {
        Some(name) => download::sanitize_instance(name)?,
        None => profile.id.clone(),
    };
    let dir = game_dir.join("versions").join(&version_id);
    fs::create_dir_all(&dir)
        .map_err(|error| format!("创建实例目录失败（{}）：{error}", dir.display()))?;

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

/// Forge / NeoForge 没有 meta 档案，只有官方 installer：下载后自行解包并执行 processors。
async fn install_installer(
    http: &reqwest::Client,
    settings: &Settings,
    loader: &str,
    game_version: &str,
    loader_version: &str,
    instance_name: Option<&str>,
) -> Result<String, String> {
    // 库条目用 Source::Url 直连，不经镜像；Mirror 只为满足下载接口的签名。
    let mirror = crate::mirror::Mirror::of_kind(crate::mirror::MirrorKind::Official, settings);
    install_forgelike::install_unpacked(
        http,
        &mirror,
        settings,
        loader,
        game_version,
        loader_version,
        instance_name,
    )
    .await
}

fn require_parent(game_dir: &Path, game_version: &str) -> Result<(), String> {
    let parent = game_dir
        .join("versions")
        .join(game_version)
        .join(format!("{game_version}.json"));
    if parent.is_file() {
        return Ok(());
    }
    Err(format!(
        "需要先安装 {game_version} 原版，加载器只能叠加在已安装的版本上"
    ))
}

/// processors 是 Forge 自带的 java 程序，按目标版本要求挑一份能跑的运行时，过低会直接抛 UnsupportedClassVersionError。
fn required_java(game_version: &str) -> u32 {
    let mut parts = game_version.split('.');
    let major: u32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(1);
    if major >= 2 {
        return 21;
    }
    let minor: u32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let patch: u32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    match minor {
        21..=99 => 21,
        20 if patch >= 5 => 21,
        18..=20 => 17,
        17 => 16,
        _ => 8,
    }
}

pub(crate) fn tail(text: &str, limit: usize) -> String {
    let trimmed = text.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= limit {
        return trimmed.to_owned();
    }
    chars[chars.len() - limit..].iter().collect()
}

async fn fetch_text(http: &reqwest::Client, url: &str) -> Result<String, String> {
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|error| format!("请求失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("请求失败：HTTP {}（{url}）", response.status()));
    }
    response
        .text()
        .await
        .map_err(|error| format!("读取响应失败：{error}"))
}

async fn fetch_binary(http: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let fetch = |client: reqwest::Client| {
        let url = url.to_owned();
        async move {
            let response = client
                .get(&url)
                // 安装器约 9 MB；代理节点对 maven 可能挂起，给整个请求一个上限。
                .timeout(std::time::Duration::from_secs(180))
                .send()
                .await
                .map_err(|error| format!("下载安装器失败：{error}"))?;
            if !response.status().is_success() {
                return Err(format!(
                    "下载安装器失败：HTTP {}（{url}）",
                    response.status()
                ));
            }
            response
                .bytes()
                .await
                .map(|bytes| bytes.to_vec())
                .map_err(|error| format!("读取安装器失败：{error}"))
        }
    };
    match fetch(http.clone()).await {
        Ok(bytes) => Ok(bytes),
        Err(proxy_error) => {
            // 代理节点对 maven 可能挂起或返回不完整响应，直连再试一次。
            let direct = reqwest::Client::builder()
                .no_proxy()
                .timeout(std::time::Duration::from_secs(180))
                .build()
                .map_err(|error| format!("下载安装器失败：{error}"))?;
            fetch(direct).await.map_err(|error| {
                format!("下载安装器失败（代理与直连均失败）：{proxy_error}；{error}")
            })
        }
    }
}

fn xml_versions(xml: &str) -> Vec<String> {
    let mut list = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<version>") {
        let after = &rest[start + "<version>".len()..];
        let Some(end) = after.find("</version>") else {
            break;
        };
        list.push(after[..end].trim().to_owned());
        rest = &after[end + "</version>".len()..];
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mirror::MirrorKind;

    #[tokio::test]
    #[ignore]
    async fn fabric_list_through_app_client() {
        let http = crate::build_http_client(&crate::settings::Settings::default());
        match list_loaders(&http, "fabric", Some("26.3")).await {
            Ok(list) => println!("ok: {} versions, first={:?}", list.len(), list.first()),
            Err(error) => panic!("{error}"),
        }
    }

    #[tokio::test]
    async fn neoforge_version_maps_back_to_minecraft() {
        assert_eq!(neoforge_mc("21.1.72").as_deref(), Some("1.21.1"));
        assert_eq!(neoforge_mc("20.6.119").as_deref(), Some("1.20.6"));
        assert_eq!(neoforge_mc("21.0.167").as_deref(), Some("1.21"));
        assert_eq!(neoforge_mc("26.3.0.100").as_deref(), Some("26.3"));
        assert_eq!(neoforge_mc("26.1.2.125").as_deref(), Some("26.1.2"));
    }

    #[tokio::test]
    async fn required_java_follows_minecraft_version() {
        assert_eq!(required_java("1.16.5"), 8);
        assert_eq!(required_java("1.17.1"), 16);
        assert_eq!(required_java("1.20.1"), 17);
        assert_eq!(required_java("1.20.6"), 21);
        assert_eq!(required_java("1.21.1"), 21);
        assert_eq!(required_java("26.3"), 21);
    }

    #[tokio::test]
    async fn xml_versions_reads_maven_metadata() {
        let xml = "<metadata><versioning><versions>\
            <version>1.20.1-47.2.0</version><version>1.20.1-47.4.0</version>\
            </versions></versioning></metadata>";
        assert_eq!(
            xml_versions(xml),
            vec!["1.20.1-47.2.0".to_owned(), "1.20.1-47.4.0".to_owned()]
        );
    }

    #[tokio::test]
    #[ignore = "需要网络、Java 与真实游戏目录，手动运行"]

    async fn install_neoforge_into_temp_dir() {
        let game_dir = std::env::var("TURF_TEST_GAME_DIR").expect("TURF_TEST_GAME_DIR");
        let mc = std::env::var("TURF_TEST_NEOFORGE_MC").unwrap_or_else(|_| "26.3".to_owned());
        let loader =
            std::env::var("TURF_TEST_NEOFORGE_VERSION").unwrap_or_else(|_| "26.3.0.100".to_owned());
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(900))
            .build()
            .expect("client");
        let mirror = Mirror {
            kind: MirrorKind::Official,
            base: String::new(),
        };
        let settings = Settings {
            game_dir: game_dir.clone(),
            ..Settings::default()
        };
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        let id = runtime
            .block_on(install(
                &http, &mirror, &settings, "neoforge", &mc, &loader, None,
            ))
            .expect("install");
        let profile = Path::new(&game_dir)
            .join("versions")
            .join(&id)
            .join(format!("{id}.json"));
        assert!(profile.is_file(), "缺少 {id} 的实例档案");
    }

    #[tokio::test]
    #[ignore = "需要网络、Java 与真实游戏目录，手动运行"]

    async fn install_forge_into_temp_dir() {
        let game_dir = std::env::var("TURF_TEST_GAME_DIR").expect("TURF_TEST_GAME_DIR");
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(900))
            .build()
            .expect("client");
        let mirror = Mirror {
            kind: MirrorKind::Official,
            base: String::new(),
        };
        let settings = Settings {
            game_dir: game_dir.clone(),
            ..Settings::default()
        };
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");
        let id = runtime
            .block_on(install(
                &http, &mirror, &settings, "forge", "1.20.1", "47.4.0", None,
            ))
            .expect("install");
        let profile = Path::new(&game_dir)
            .join("versions")
            .join(&id)
            .join(format!("{id}.json"));
        assert!(profile.is_file(), "缺少 {id} 的实例档案");
    }

    #[tokio::test]
    #[ignore = "需要网络与真实游戏目录，手动运行"]

    async fn install_fabric_into_temp_dir() {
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
            list_mode: "paged".to_owned(),
            ..Settings::default()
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

    #[test]
    fn loader_kind_roundtrips_and_rejects_unknown() {
        for id in ["fabric", "quilt", "forge", "neoforge"] {
            assert_eq!(LoaderKind::parse(id).expect("parse").id(), id);
        }
        assert_eq!(LoaderKind::parse("Fabric").expect("case").id(), "fabric");
        assert!(LoaderKind::parse("liteloader").is_err());
        assert!(LoaderKind::Forge.uses_installer());
        assert!(LoaderKind::NeoForge.uses_installer());
        assert!(!LoaderKind::Fabric.uses_installer());
    }
}
