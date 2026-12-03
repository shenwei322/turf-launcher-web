use serde::{Deserialize, Serialize};
use std::time::Duration;

const API: &str = "https://api.curseforge.com/v1";
const GAME_ID: u32 = 432;
/// 搜索对延迟敏感：网络不通时 6 秒就放弃，把结果让给 Modrinth。
const SEARCH_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeHit {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub downloads: u64,
    pub icon_url: String,
    pub categories: Vec<String>,
    pub game_versions: Vec<String>,
    pub page_url: String,
    /// ISO 8601，前端 `Date.parse` 后统一比较。
    pub updated_at: String,
}

#[derive(Debug, Default, Deserialize)]
struct SearchResponse {
    #[serde(default)]
    data: Vec<ModEntry>,
    #[serde(default)]
    pagination: Pagination,
}

#[derive(Debug, Default, Deserialize)]
struct Pagination {
    #[serde(rename = "totalCount", default)]
    total_count: u64,
}

#[derive(Debug, Deserialize)]
struct ModEntry {
    id: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    slug: String,
    #[serde(default)]
    summary: String,
    #[serde(rename = "downloadCount", default)]
    download_count: u64,
    #[serde(rename = "dateModified", default)]
    date_modified: String,
    #[serde(default)]
    logo: Option<Logo>,
    #[serde(default)]
    links: Option<Links>,
    #[serde(default)]
    authors: Vec<Author>,
    #[serde(default)]
    categories: Vec<Category>,
    #[serde(rename = "latestFilesIndexes", default)]
    latest_files: Vec<FileIndex>,
}

#[derive(Debug, Deserialize)]
struct Logo {
    #[serde(default)]
    url: String,
}

#[derive(Debug, Deserialize)]
struct Links {
    #[serde(rename = "websiteUrl", default)]
    website_url: String,
}

#[derive(Debug, Deserialize)]
struct Author {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct Category {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct FileIndex {
    #[serde(rename = "gameVersion", default)]
    game_version: String,
    #[serde(rename = "modLoader", default)]
    mod_loader: Option<u32>,
}

/// CurseForge 不直接给加载器名字，只给 latestFilesIndexes 里的枚举值。
fn loader_name(id: u32) -> Option<&'static str> {
    match id {
        1 => Some("forge"),
        4 => Some("fabric"),
        5 => Some("quilt"),
        6 => Some("neoforge"),
        _ => None,
    }
}

/// CurseForge 的 classId 是固定编号，与 Modrinth 的 project_type 不同。
fn class_id(kind: &str) -> Option<u32> {
    match kind {
        "mod" => Some(6),
        "modpack" => Some(4471),
        "resourcepack" => Some(12),
        "shader" => Some(6552),
        "datapack" => Some(6945),
        _ => None,
    }
}

fn site_path(kind: &str) -> &'static str {
    match kind {
        "modpack" => "modpacks",
        "resourcepack" => "texture-packs",
        "shader" => "shaders",
        "datapack" => "data-packs",
        _ => "mc-mods",
    }
}

/// sortField 编号取自 CurseForge 官方枚举：2 热度、3 更新时间、6 总下载、11 发布时间。
fn sort_field(sort: Option<&str>) -> u32 {
    match sort {
        Some("downloads") => 6,
        Some("newest") => 11,
        Some("updated") => 3,
        Some("follows") => 2,
        _ => 2,
    }
}

fn loader_type(loader: Option<&str>) -> Option<u32> {
    match loader {
        Some("forge") => Some(1),
        Some("fabric") => Some(4),
        Some("quilt") => Some(5),
        Some("neoforge") => Some(6),
        _ => None,
    }
}

pub async fn search(
    http: &reqwest::Client,
    api_key: &str,
    kind: &str,
    query: &str,
    game_version: Option<&str>,
    loader: Option<&str>,
    sort: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<(Vec<CurseForgeHit>, u64), String> {
    let Some(class) = class_id(kind) else {
        return Ok((Vec::new(), 0));
    };

    let mut params: Vec<(&str, String)> = vec![
        ("gameId", GAME_ID.to_string()),
        ("classId", class.to_string()),
        ("index", offset.to_string()),
        ("pageSize", limit.to_string()),
        ("sortField", sort_field(sort).to_string()),
        ("sortOrder", "desc".to_owned()),
    ];
    let query = query.trim();
    if !query.is_empty() {
        params.push(("searchFilter", query.to_owned()));
    }
    if let Some(version) = game_version
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        params.push(("gameVersion", version.to_owned()));
    }
    if let Some(loader) = loader_type(loader) {
        params.push(("modLoaderType", loader.to_string()));
    }

    let payload: SearchResponse = get_json(http, api_key, "/mods/search", &params).await?;

    let path = site_path(kind);
    let hits = payload
        .data
        .into_iter()
        .map(|entry| {
            let mut game_versions: Vec<String> = Vec::new();
            let mut loaders: Vec<String> = Vec::new();
            for index in &entry.latest_files {
                if !index.game_version.is_empty() && !game_versions.contains(&index.game_version) {
                    game_versions.push(index.game_version.clone());
                }
                if let Some(name) = index.mod_loader.and_then(loader_name) {
                    if !loaders.iter().any(|item| item == name) {
                        loaders.push(name.to_owned());
                    }
                }
            }
            let page_url = entry
                .links
                .as_ref()
                .map(|links| links.website_url.clone())
                .filter(|url| !url.is_empty())
                .unwrap_or_else(|| {
                    format!("https://www.curseforge.com/minecraft/{path}/{}", entry.slug)
                });
            CurseForgeHit {
                id: entry.id.to_string(),
                slug: entry.slug,
                title: entry.name,
                description: entry.summary,
                author: entry
                    .authors
                    .first()
                    .map(|author| author.name.clone())
                    .unwrap_or_default(),
                downloads: entry.download_count,
                icon_url: entry.logo.map(|logo| logo.url).unwrap_or_default(),
                categories: {
                    // 真实分类排前面供卡片标签使用，加载器追加在末尾供 loaderLabel 提取。
                    let mut categories: Vec<String> =
                        entry.categories.into_iter().map(|item| item.name).collect();
                    categories.extend(loaders);
                    categories
                },
                game_versions,
                page_url,
                updated_at: entry.date_modified,
            }
        })
        .collect();

    Ok((hits, payload.pagination.total_count))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeDetail {
    pub id: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub icon_url: String,
    pub downloads: u64,
    pub author: String,
    pub categories: Vec<String>,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub updated_at: String,
    pub page_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeFile {
    pub id: String,
    pub name: String,
    pub file_name: String,
    pub download_url: String,
    pub size: u64,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub date: String,
}

#[derive(Debug, Deserialize)]
struct Envelope<T> {
    data: Option<T>,
}

#[derive(Debug, Default, Deserialize)]
struct FileList {
    #[serde(default)]
    data: Vec<FileEntry>,
}

#[derive(Debug, Deserialize)]
struct FileEntry {
    id: u64,
    #[serde(rename = "displayName", default)]
    display_name: String,
    #[serde(rename = "fileName", default)]
    file_name: String,
    #[serde(rename = "downloadUrl", default)]
    download_url: Option<String>,
    #[serde(rename = "fileLength", default)]
    file_length: u64,
    #[serde(rename = "gameVersions", default)]
    game_versions: Vec<String>,
    #[serde(rename = "fileDate", default)]
    file_date: String,
}

/// 整合包 manifest 只给 projectID/fileID，下载地址要逐个换出来。
#[derive(Debug, Clone, Deserialize)]
pub struct CfFile {
    #[serde(rename = "fileName")]
    pub file_name: String,
    #[serde(rename = "downloadUrl", default)]
    pub download_url: Option<String>,
    #[serde(rename = "fileLength", default)]
    pub file_length: u64,
    #[serde(default)]
    pub hashes: Vec<CfHash>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CfHash {
    pub value: String,
    /// 1 = SHA1，2 = MD5。
    pub algo: u32,
}

impl CfFile {
    pub fn sha1(&self) -> String {
        self.hashes
            .iter()
            .find(|hash| hash.algo == 1)
            .map(|hash| hash.value.clone())
            .unwrap_or_default()
    }
}

pub async fn file_by_id(
    http: &reqwest::Client,
    api_key: &str,
    mod_id: u32,
    file_id: u32,
) -> Result<CfFile, String> {
    let envelope: Envelope<CfFile> = get_json(
        http,
        api_key,
        &format!("/mods/{mod_id}/files/{file_id}"),
        &[],
    )
    .await?;
    envelope
        .data
        .ok_or_else(|| "CurseForge 未返回文件信息".to_owned())
}

/// 作者禁止第三方分发时 `downloadUrl` 为空，改走 download-url 接口拿直链。
pub async fn download_url(
    http: &reqwest::Client,
    api_key: &str,
    mod_id: u32,
    file_id: u32,
) -> Result<String, String> {
    let envelope: Envelope<String> = get_json(
        http,
        api_key,
        &format!("/mods/{mod_id}/files/{file_id}/download-url"),
        &[],
    )
    .await?;
    envelope
        .data
        .filter(|url| !url.is_empty())
        .ok_or_else(|| "该作者未授权第三方下载，请到 CurseForge 官网获取".to_owned())
}

/// MCIM 国内镜像：官方 API 不可达时自动改用，不需要用户开代理。
const MIRROR: &str = "https://mod.mcimirror.top/curseforge/v1";

async fn get_json<T: serde::de::DeserializeOwned>(
    http: &reqwest::Client,
    api_key: &str,
    path: &str,
    params: &[(&str, String)],
) -> Result<T, String> {
    let mut last_error = String::new();
    let key = api_key.trim();

    // 官方优先；没有 key 时直接用 MCIM 公共镜像，避免官方必然 401/403。
    let bases: &[&str] = if key.is_empty() {
        &[MIRROR]
    } else {
        &[API, MIRROR]
    };
    for base in bases {
        let url = format!("{base}{path}");
        let mut request = http
            .get(&url)
            .header("Accept", "application/json")
            .timeout(SEARCH_TIMEOUT)
            .query(params);
        if !key.is_empty() {
            request = request.header("x-api-key", key);
        }
        let result = request.send().await;

        let response = match result {
            Ok(response) => response,
            Err(error) => {
                // reqwest 的 Display 只有 "error sending request"，根因在 source 链里。
                let mut text = format!("{base} 请求失败：{error}");
                let mut source = std::error::Error::source(&error);
                while let Some(inner) = source {
                    text.push_str(&format!("（{inner}）"));
                    source = inner.source();
                }
                last_error = text;
                continue;
            }
        };

        if response.status() == reqwest::StatusCode::FORBIDDEN
            || response.status() == reqwest::StatusCode::UNAUTHORIZED
        {
            last_error = if key.is_empty() {
                format!("{base} 返回 HTTP {}（MCIM 镜像不可用）", response.status())
            } else {
                "CurseForge API Key 无效，请在设置中重新填写".to_owned()
            };
            continue;
        }
        if !response.status().is_success() {
            last_error = format!("{base} 返回 HTTP {}", response.status());
            continue;
        }

        return response
            .json()
            .await
            .map_err(|error| format!("解析 CurseForge 响应失败：{error}"));
    }

    Err(last_error)
}

fn loader_key(value: &str) -> Option<&'static str> {
    match value.to_ascii_lowercase().as_str() {
        "forge" => Some("forge"),
        "fabric" => Some("fabric"),
        "quilt" => Some("quilt"),
        "neoforge" => Some("neoforge"),
        _ => None,
    }
}

/// 文件接口的 gameVersions 把加载器名和游戏版本混在一起，这里按首字符是不是数字拆分。
fn split_versions(values: &[String]) -> (Vec<String>, Vec<String>) {
    let mut games: Vec<String> = Vec::new();
    let mut loaders: Vec<String> = Vec::new();
    for value in values {
        let is_game = value
            .chars()
            .next()
            .is_some_and(|first| first.is_ascii_digit());
        if is_game {
            if !games.contains(value) {
                games.push(value.clone());
            }
        } else if let Some(name) = loader_key(value) {
            if !loaders.iter().any(|item| item == name) {
                loaders.push(name.to_owned());
            }
        }
    }
    (games, loaders)
}

pub async fn detail(
    http: &reqwest::Client,
    api_key: &str,
    mod_id: &str,
) -> Result<CurseForgeDetail, String> {
    let envelope: Envelope<ModEntry> =
        get_json(http, api_key, &format!("/mods/{mod_id}"), &[]).await?;
    let entry = envelope
        .data
        .ok_or_else(|| "CurseForge 未返回项目详情".to_owned())?;

    let body =
        get_json::<Envelope<String>>(http, api_key, &format!("/mods/{mod_id}/description"), &[])
            .await
            .ok()
            .and_then(|payload| payload.data)
            .unwrap_or_default();

    let mut game_versions: Vec<String> = Vec::new();
    let mut loaders: Vec<String> = Vec::new();
    for index in &entry.latest_files {
        if !index.game_version.is_empty() && !game_versions.contains(&index.game_version) {
            game_versions.push(index.game_version.clone());
        }
        if let Some(name) = index.mod_loader.and_then(loader_name) {
            if !loaders.iter().any(|item| item == name) {
                loaders.push(name.to_owned());
            }
        }
    }

    let page_url = entry
        .links
        .as_ref()
        .map(|links| links.website_url.clone())
        .filter(|url| !url.is_empty())
        .unwrap_or_else(|| {
            format!(
                "https://www.curseforge.com/minecraft/mc-mods/{}",
                entry.slug
            )
        });

    Ok(CurseForgeDetail {
        id: entry.id.to_string(),
        title: entry.name,
        description: entry.summary,
        body,
        icon_url: entry.logo.map(|logo| logo.url).unwrap_or_default(),
        downloads: entry.download_count,
        author: entry
            .authors
            .first()
            .map(|author| author.name.clone())
            .unwrap_or_default(),
        categories: entry.categories.into_iter().map(|item| item.name).collect(),
        game_versions,
        loaders,
        updated_at: entry.date_modified,
        page_url,
    })
}

pub async fn files(
    http: &reqwest::Client,
    api_key: &str,
    mod_id: &str,
    game_version: Option<&str>,
    loader: Option<&str>,
) -> Result<Vec<CurseForgeFile>, String> {
    let mut params: Vec<(&str, String)> = vec![("pageSize", "50".to_owned())];
    if let Some(version) = game_version
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        params.push(("gameVersion", version.to_owned()));
    }
    if let Some(loader) = loader_type(loader) {
        params.push(("modLoaderType", loader.to_string()));
    }

    let payload: FileList =
        get_json(http, api_key, &format!("/mods/{mod_id}/files"), &params).await?;

    let mut files = Vec::new();
    for entry in payload.data {
        let (games, loaders) = split_versions(&entry.game_versions);
        // downloadUrl 为空说明作者禁止第三方分发，改走 download-url 接口再取一次。
        let download_url = match entry.download_url.filter(|url| !url.is_empty()) {
            Some(url) => url,
            None => get_json::<Envelope<String>>(
                http,
                api_key,
                &format!("/mods/{mod_id}/files/{}/download-url", entry.id),
                &[],
            )
            .await
            .ok()
            .and_then(|payload| payload.data)
            .filter(|url| !url.is_empty())
            .unwrap_or_default(),
        };
        files.push(CurseForgeFile {
            id: entry.id.to_string(),
            name: if entry.display_name.is_empty() {
                entry.file_name.clone()
            } else {
                entry.display_name
            },
            file_name: entry.file_name,
            download_url,
            size: entry.file_length,
            game_versions: games,
            loaders,
            date: entry.file_date,
        });
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 需要真实网络与 API Key：设置 CF_KEY 后跑 `cargo test --lib detail -- --ignored`。
    #[tokio::test]
    #[ignore]
    async fn detail_reachable_through_app_client() {
        let key = std::env::var("CF_KEY").expect("设置 CF_KEY 环境变量");
        let http = crate::build_http_client(&crate::settings::Settings::default());
        let result = detail(&http, &key, "238222").await;
        match result {
            Ok(entry) => println!("ok: {} versions={}", entry.title, entry.game_versions.len()),
            Err(error) => panic!("{error}"),
        }
    }

    #[test]
    fn class_id_covers_supported_kinds() {
        assert_eq!(class_id("mod"), Some(6));
        assert_eq!(class_id("modpack"), Some(4471));
        assert_eq!(class_id("datapack"), Some(6945));
        assert_eq!(class_id("game"), None);
    }

    #[test]
    fn loader_type_maps_known_loaders() {
        assert_eq!(loader_type(Some("fabric")), Some(4));
        assert_eq!(loader_type(Some("neoforge")), Some(6));
        assert_eq!(loader_type(Some("")), None);
    }
}
