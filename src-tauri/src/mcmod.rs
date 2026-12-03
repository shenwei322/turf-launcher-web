use std::{collections::HashMap, sync::Mutex, time::Duration};

use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};

/// MCMOD 百科没有公开 API，这个社区端点把站内搜索转成 JSON：
/// `{"data":{"chinese_name":"机械动力","sub_name":"Create"},...}`。
/// 只做名称与简介的补充，请求失败一律回退英文原文，不影响列表渲染。
const ENDPOINT: &str = "https://mcmod-api.zkitefly.eu.org/s";
const TIMEOUT: Duration = Duration::from_secs(6);
const CONCURRENCY: usize = 6;
const SUMMARY_LIMIT: usize = 110;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZhInfo {
    pub name: String,
    pub summary: String,
}

#[derive(Deserialize, Default)]
struct Hit {
    #[serde(default)]
    data: Option<HitData>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    address: Option<String>,
}

#[derive(Deserialize, Default)]
struct HitData {
    #[serde(default)]
    chinese_name: Option<String>,
    #[serde(default)]
    sub_name: Option<String>,
    #[serde(default)]
    mcmod_id: Option<String>,
    #[serde(default)]
    category: Option<String>,
}

/// 命中结果按英文原名缓存：同一批项目在翻页、重开详情时不再重复请求。
static CACHE: Mutex<Option<HashMap<String, Option<ZhInfo>>>> = Mutex::new(None);

fn cached(title: &str) -> Option<Option<ZhInfo>> {
    let guard = CACHE.lock().unwrap_or_else(|error| error.into_inner());
    guard.as_ref().and_then(|map| map.get(title).cloned())
}

fn store(title: &str, value: Option<ZhInfo>) {
    let mut guard = CACHE.lock().unwrap_or_else(|error| error.into_inner());
    guard
        .get_or_insert_with(HashMap::new)
        .insert(title.to_owned(), value);
}

fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn has_cjk(value: &str) -> bool {
    value
        .chars()
        .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
}

/// MCMOD 简介混着 wiki 标记（`[h1=...]`、`[mark:...]`）与少量 HTML，只留正文。
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut depth = 0usize;
    let mut in_tag = false;

    for ch in text.chars() {
        match ch {
            '[' => depth += 1,
            ']' => depth = depth.saturating_sub(1),
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if depth == 0 && !in_tag => out.push(ch),
            _ => {}
        }
    }

    let joined = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut summary: String = joined.chars().take(SUMMARY_LIMIT).collect();
    if joined.chars().count() > SUMMARY_LIMIT {
        summary.push('…');
    }
    summary
}

fn encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

/// Modrinth 的 title 带空格（`Twilight Forest`），MCMOD 的收录名常常不带（`TwilightForest`）。
fn keys(title: &str) -> Vec<String> {
    let trimmed = title.trim().to_owned();
    let compact: String = trimmed.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.is_empty() || compact == trimmed {
        vec![trimmed]
    } else {
        vec![trimmed, compact]
    }
}

fn accept(title: &str, hits: Vec<Hit>) -> Option<ZhInfo> {
    let wanted = normalize(title);
    if wanted.is_empty() {
        return None;
    }

    for hit in hits {
        let Some(data) = hit.data else { continue };
        let name = data.chinese_name.unwrap_or_default().trim().to_owned();
        if name.is_empty() || !has_cjk(&name) {
            continue;
        }

        let sub = normalize(&data.sub_name.unwrap_or_default());
        let own = normalize(&name);
        let matched = (!sub.is_empty() && sub.contains(&wanted)) || own.contains(&wanted);
        if !matched {
            continue;
        }

        return Some(ZhInfo {
            name,
            summary: clean(hit.description.as_deref().unwrap_or_default()),
        });
    }

    None
}

async fn search(http: &reqwest::Client, key: &str) -> Option<Vec<Hit>> {
    let url = format!("{ENDPOINT}/key={}", encode(key));
    let response = http.get(url).timeout(TIMEOUT).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.json::<Vec<Hit>>().await.ok()
}

async fn fetch(http: &reqwest::Client, title: &str) -> Option<ZhInfo> {
    for key in keys(title) {
        if let Some(hits) = search(http, &key).await {
            if let Some(info) = accept(title, hits) {
                return Some(info);
            }
        }
    }
    None
}

/// MCMOD 作为独立社区来源时的搜索结果。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McmodHit {
    pub id: String,
    pub title: String,
    pub sub_title: String,
    pub summary: String,
    pub category: String,
    pub page_url: String,
}

/// MCMOD 分类编号来自百科的 `category` 字段，只映射常见几类，其余原样保留。
fn category_name(value: &str) -> String {
    match value {
        "1" => "科技".to_owned(),
        "2" => "魔法".to_owned(),
        "3" => "冒险".to_owned(),
        "4" => "农业".to_owned(),
        "5" => "装饰".to_owned(),
        "6" => "辅助".to_owned(),
        "7" => "生存".to_owned(),
        "8" => "整合包".to_owned(),
        "" => String::new(),
        _ => "其他".to_owned(),
    }
}

/// 搜索 MCMOD 百科，作为 Modrinth / CurseForge 之外的第三个来源。
/// 接口返回的是站内搜索结果（含简介），已按名称相关度排序。
pub async fn search_projects(
    http: &reqwest::Client,
    query: &str,
    limit: usize,
) -> Result<Vec<McmodHit>, String> {
    let text = query.trim();
    if text.is_empty() {
        return Ok(Vec::new());
    }

    let hits = search(http, text)
        .await
        .ok_or_else(|| "MCMOD 搜索请求失败".to_owned())?;

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for hit in hits {
        let Hit {
            data,
            description,
            address,
        } = hit;
        let Some(data) = data else { continue };
        let title = data.chinese_name.unwrap_or_default().trim().to_owned();
        if title.is_empty() {
            continue;
        }
        let id = data.mcmod_id.unwrap_or_default();
        if id.is_empty() || !seen.insert(id.clone()) {
            continue;
        }
        let summary = clean(description.as_deref().unwrap_or_default());
        out.push(McmodHit {
            id: format!("mcmod-{id}"),
            title,
            sub_title: data.sub_name.unwrap_or_default().trim().to_owned(),
            summary,
            category: category_name(data.category.as_deref().unwrap_or_default()),
            page_url: address.unwrap_or_default(),
        });
        if out.len() >= limit {
            break;
        }
    }

    Ok(out)
}

#[tauri::command]
pub async fn search_mcmod(
    state: tauri::State<'_, crate::AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<McmodHit>, String> {
    let http = state.http.clone();
    search_projects(&http, &query, limit.unwrap_or(20).clamp(1, 50)).await
}

#[tauri::command]
pub async fn lookup_project_zh(
    state: tauri::State<'_, crate::AppState>,
    titles: Vec<String>,
) -> Result<HashMap<String, ZhInfo>, String> {
    let mut wanted: Vec<String> = Vec::new();
    for title in titles {
        let key = title.trim().to_owned();
        if !key.is_empty() && !wanted.contains(&key) {
            wanted.push(key);
        }
    }

    let http = state.http.clone();
    let found = stream::iter(wanted.into_iter().map(|title| {
        let http = http.clone();
        async move {
            if let Some(hit) = cached(&title) {
                return (title, hit);
            }
            let info = fetch(&http, &title).await;
            store(&title, info.clone());
            (title, info)
        }
    }))
    .buffer_unordered(CONCURRENCY)
    .collect::<Vec<_>>()
    .await;

    Ok(found
        .into_iter()
        .filter_map(|(title, info)| info.map(|info| (title, info)))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(name: &str, sub: &str, description: &str) -> Hit {
        Hit {
            data: Some(HitData {
                chinese_name: Some(name.to_owned()),
                sub_name: Some(sub.to_owned()),
                ..Default::default()
            }),
            description: Some(description.to_owned()),
            ..Default::default()
        }
    }

    #[test]
    fn clean_drops_wiki_markup_and_truncates() {
        let text = "[mark:title_menu]机械动力是一个[h1=概述]科技模组，添加齿轮与传动。[b]";
        assert_eq!(clean(text), "机械动力是一个科技模组，添加齿轮与传动。");

        let long = "字".repeat(SUMMARY_LIMIT + 20);
        let summary = clean(&long);
        assert_eq!(summary.chars().count(), SUMMARY_LIMIT + 1);
        assert!(summary.ends_with('…'));
    }

    #[test]
    fn keys_adds_compact_variant() {
        assert_eq!(
            keys("Twilight Forest"),
            vec!["Twilight Forest", "TwilightForest"]
        );
        assert_eq!(keys("JEI"), vec!["JEI"]);
    }

    #[test]
    fn accept_requires_matching_sub_name_and_cjk() {
        let hits = vec![
            hit("Twilight Forest", "The Twilight Forest", "简介"),
            hit(
                "暮色森林",
                "The Twilight Forest",
                "暮色森林是一个维度模组。",
            ),
        ];
        let picked = accept("Twilight Forest", hits).expect("应命中带中文名的条目");
        assert_eq!(picked.name, "暮色森林");

        let english_only = vec![hit("IrisShaders", "", "")];
        assert!(
            accept("Iris Shaders", english_only).is_none(),
            "无中文名应拒绝"
        );

        let unrelated = vec![hit("斯巴达的武器", "Spartan Weaponry", "")];
        assert!(
            accept("Twilight Forest", unrelated).is_none(),
            "副标题不匹配应拒绝"
        );
    }

    #[test]
    #[ignore = "需要网络：实测 MCMOD 端点"]
    fn fetch_reads_real_endpoint() {
        let http = reqwest::Client::builder()
            .user_agent("TurfLauncher/test")
            .build()
            .expect("client");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");

        let create = runtime.block_on(fetch(&http, "Create"));
        println!("Create -> {create:?}");
        assert_eq!(create.map(|info| info.name), Some("机械动力".to_owned()));
    }

    #[tokio::test]
    #[ignore = "需要网络：实测 MCMOD 搜索"]
    async fn search_projects_live() {
        let http = reqwest::Client::builder()
            .user_agent("TurfLauncher/test")
            .build()
            .expect("client");
        let hits = search_projects(&http, "机械动力", 5)
            .await
            .expect("search should succeed");
        println!("{hits:?}");
        assert!(!hits.is_empty(), "应至少命中一条");
        assert!(hits[0].page_url.starts_with("https://www.mcmod.cn/"));
        assert!(!hits[0].summary.contains("[h1="), "简介应已清理 wiki 标记");
    }
}
