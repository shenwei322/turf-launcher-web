use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};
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
    /// mod 声明的目标版本范围（来自 mods.toml 的 minecraft 依赖），空表示未声明。
    pub mc_requirement: String,
    /// 与当前实例的游戏版本、加载器是否匹配；非 mod 资源恒为 true。
    pub compatible: bool,
    /// 资源安装时记录的项目图标；本地已有文件没有元数据时为 None。
    pub icon_url: Option<String>,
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
    /// 版本隔离：实例使用独立的 gameDir，mod / 存档 / 资源包互不影响。
    pub isolated: bool,
    /// 整合包资源图标；原版实例为空，前端回退到版本图标。
    pub icon_url: Option<String>,
}

/// 实例级配置文件名，放在 `versions/<id>/` 下，随实例目录一起删除。
const INSTANCE_META: &str = "turf.json";

/// 资源分类与目录名的唯一映射：读取、统计与后续操作都从这里取，避免各处硬编码。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResourceKind {
    Mod,
    ResourcePack,
    Shader,
    Datapack,
}

impl ResourceKind {
    pub fn dir(self) -> &'static str {
        match self {
            Self::Mod => "mods",
            Self::ResourcePack => "resourcepacks",
            Self::Shader => "shaderpacks",
            Self::Datapack => "datapacks",
        }
    }

    /// 只有 mod 需要按 Minecraft 版本与加载器过滤兼容性。
    pub fn checks_compat(self) -> bool {
        self == Self::Mod
    }
}

fn instance_path(game_dir: &Path, version_id: &str) -> Option<PathBuf> {
    let id = safe_component(version_id).ok()?;
    Some(game_dir.join("versions").join(id))
}

/// 读取旧版 `turf.json` 的隔离标记；现在所有实例都按实例目录运行，仅用于兼容旧配置与测试。
#[allow(dead_code)]
pub fn is_isolated(game_dir: &Path, version_id: &str) -> bool {
    instance_path(game_dir, version_id)
        .map(|dir| dir.join(INSTANCE_META))
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| json.get("isolated").and_then(serde_json::Value::as_bool))
        .unwrap_or(false)
}

/// 写入隔离标记；只改 turf.json，不动版本档案。
pub fn set_isolated(game_dir: &Path, version_id: &str, isolated: bool) -> Result<(), String> {
    let dir = instance_path(game_dir, version_id).ok_or("实例名无效")?;
    if !dir.is_dir() {
        return Err("实例不存在".to_owned());
    }
    let path = dir.join(INSTANCE_META);
    let mut json = fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .unwrap_or_else(|| serde_json::Value::Object(Default::default()));
    let object = json
        .as_object_mut()
        .ok_or("实例配置文件损坏，无法写入隔离设置")?;
    object.insert("isolated".to_owned(), serde_json::Value::Bool(isolated));
    let text = serde_json::to_string_pretty(&json)
        .map_err(|error| format!("序列化实例配置失败：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("写入实例配置失败：{error}"))
}

/// 读取实例图标 URL；没有写 turf.json 时返回 None。
pub fn icon_of(game_dir: &Path, version_id: &str) -> Option<String> {
    instance_path(game_dir, version_id)
        .map(|dir| dir.join(INSTANCE_META))
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| {
            json.get("iconUrl")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
}

/// 写入/清除整合包图标；url 为空时删除字段。
pub fn set_icon(game_dir: &Path, version_id: &str, url: Option<&str>) -> Result<(), String> {
    let dir = instance_path(game_dir, version_id).ok_or("实例名无效")?;
    if !dir.is_dir() {
        return Err("实例不存在".to_owned());
    }
    let path = dir.join(INSTANCE_META);
    let mut json = fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .unwrap_or_else(|| serde_json::Value::Object(Default::default()));
    let object = json
        .as_object_mut()
        .ok_or("实例配置文件损坏，无法写入图标")?;
    match url.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => {
            object.insert(
                "iconUrl".to_owned(),
                serde_json::Value::String(value.to_owned()),
            );
        }
        None => {
            object.remove("iconUrl");
        }
    }
    let text = serde_json::to_string_pretty(&json)
        .map_err(|error| format!("序列化实例配置失败：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("写入实例配置失败：{error}"))
}

/// 所有实例都使用 `versions/<id>` 作为游戏目录：mod、资源包、光影、存档与配置
/// 各自独立；原版库与 assets 仍由启动参数共享。`turf.json` 的 isolated 仅作兼容标记。
pub fn game_root(game_dir: &Path, version_id: &str) -> Option<PathBuf> {
    instance_path(game_dir, version_id)
}

/// 前端资源类别 → 目录名。与 `ResourceKind` 共用映射，避免安装目录与扫描目录漂移。
fn kind_dir(kind: &str) -> Option<&'static str> {
    match kind {
        "mod" => Some(ResourceKind::Mod.dir()),
        "resourcepack" => Some(ResourceKind::ResourcePack.dir()),
        "shader" => Some(ResourceKind::Shader.dir()),
        "datapack" => Some(ResourceKind::Datapack.dir()),
        _ => None,
    }
}

/// 实例接收社区资源的目录。隔离实例落在 `versions/<id>/<dir>`，未隔离落全局 `gameDir/<dir>`。
pub fn resource_dir(game_dir: &Path, version_id: &str, kind: &str) -> Result<PathBuf, String> {
    let dir = kind_dir(kind).ok_or_else(|| format!("未知资源类别：{kind}"))?;
    let instance = instance_path(game_dir, version_id).ok_or("实例名无效")?;
    if !instance.is_dir() {
        return Err("实例不存在".to_owned());
    }
    let root = game_root(game_dir, version_id).unwrap_or_else(|| game_dir.to_path_buf());
    let target = root.join(dir);
    fs::create_dir_all(&target).map_err(|error| format!("无法创建资源目录：{error}"))?;
    // 建得出目录不代表写得进文件：安全软件拦写盘时只会在这里暴露，提前报比下载到一半失败清楚。
    let probe = target.join(".turf-write-probe");
    fs::write(&probe, b"")
        .map_err(|error| format!("资源目录不可写（可能被安全软件拦截）：{error}"))?;
    let _ = fs::remove_file(&probe);
    Ok(target)
}

/// 实例级设置覆盖：只记录与全局不同的项，缺省表示沿用全局预设。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InstanceOverride {
    pub memory_mb: Option<u32>,
    pub java_path: Option<String>,
    pub java_args: Option<String>,
}

/// 读取实例覆盖；文件缺失、字段损坏或值类型不对时回退为空覆盖。
pub fn override_of(game_dir: &Path, version_id: &str) -> InstanceOverride {
    instance_path(game_dir, version_id)
        .map(|dir| dir.join(INSTANCE_META))
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| json.get("settings").cloned())
        .and_then(|value| serde_json::from_value::<InstanceOverride>(value).ok())
        .unwrap_or_default()
}

/// 写入实例覆盖；全为空时移除 `settings` 块，回到纯全局预设。
pub fn set_override(
    game_dir: &Path,
    version_id: &str,
    value: &InstanceOverride,
) -> Result<(), String> {
    let dir = instance_path(game_dir, version_id).ok_or("实例名无效")?;
    if !dir.is_dir() {
        return Err("实例不存在".to_owned());
    }
    let path = dir.join(INSTANCE_META);
    let mut json = fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .unwrap_or_else(|| serde_json::Value::Object(Default::default()));
    let object = json
        .as_object_mut()
        .ok_or("实例配置文件损坏，无法写入设置")?;

    let mut settings = serde_json::Map::new();
    if let Some(memory) = value.memory_mb {
        settings.insert("memoryMb".to_owned(), serde_json::json!(memory));
    }
    if let Some(java_path) = value
        .java_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        settings.insert("javaPath".to_owned(), serde_json::json!(java_path));
    }
    if let Some(java_args) = value
        .java_args
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        settings.insert("javaArgs".to_owned(), serde_json::json!(java_args));
    }

    if settings.is_empty() {
        object.remove("settings");
    } else {
        object.insert("settings".to_owned(), serde_json::Value::Object(settings));
    }

    let text = serde_json::to_string_pretty(&json)
        .map_err(|error| format!("序列化实例配置失败：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("写入实例配置失败：{error}"))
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

fn version_json(game_dir: &Path, version_id: &str) -> Value {
    let path = game_dir
        .join("versions")
        .join(version_id)
        .join(format!("{version_id}.json"));
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

fn mc_version(json: &Value, version_id: &str) -> String {
    let raw = json
        .get("inheritsFrom")
        .and_then(Value::as_str)
        .or_else(|| json.get("id").and_then(Value::as_str))
        .unwrap_or(version_id);
    raw.split('-').next().unwrap_or(raw).to_owned()
}

pub fn overview(game_dir: &Path, version_id: &str) -> Result<InstanceOverview, String> {
    let dir = game_dir.join("versions").join(safe_component(version_id)?);
    let json = version_json(game_dir, version_id);
    Ok(InstanceOverview {
        version_id: version_id.to_owned(),
        path: dir.to_string_lossy().into_owned(),
        size: dir_size(&dir),
        modified: modified(&dir),
        loader: crate::download::loader_of(game_dir, version_id, &json),
        has_jar: crate::download::client_jar_present(
            &game_dir.join("versions"),
            version_id,
            Some(&json),
        ),
        isolated: true,
        icon_url: icon_of(game_dir, version_id),
    })
}

/// 从资源文件自身提取特色图标：资源包用 pack.png，mod 用 fabric/quilt/forge 声明的图标。
fn resource_icon(path: &Path) -> Option<String> {
    let modified = fs::metadata(path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let key = (path.to_path_buf(), modified);
    let cache = ICON_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Some(hit) = cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .get(&key)
        .cloned()
    {
        return hit;
    }
    let value = extract_icon(path);
    cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(key, value.clone());
    value
}

static ICON_CACHE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<(std::path::PathBuf, u64), Option<String>>>,
> = std::sync::OnceLock::new();

fn extract_icon(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    let candidate = icon_entry(&mut archive)?;
    let mut entry = archive.by_name(&candidate).ok()?;
    // 图标只用于列表缩略展示，过大的源图直接放弃，避免 IPC 负载膨胀。
    if entry.size() > 96 * 1024 {
        return None;
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    std::io::Read::read_to_end(&mut entry, &mut bytes).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let lower = candidate.to_lowercase();
    let mime = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/png"
    };
    Some(format!("data:{mime};base64,{}", base64_encode(&bytes)))
}

fn icon_entry(archive: &mut zip::ZipArchive<fs::File>) -> Option<String> {
    // 资源包 / 光影包 / 数据包的标准图标。
    if read_entry_text(archive, "pack.png").is_some() {
        return Some("pack.png".to_owned());
    }
    // Fabric / Quilt 的元数据。
    for meta in ["fabric.mod.json", "quilt.mod.json"] {
        if let Some(text) = read_entry_text(archive, meta) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                // Fabric 的 icon 可以是字符串，也可以是按尺寸分组的对象。
                let icon = json.get("icon").and_then(|value| match value {
                    serde_json::Value::String(value) => Some(value.as_str()),
                    serde_json::Value::Object(map) => {
                        map.values().find_map(serde_json::Value::as_str)
                    }
                    _ => None,
                });
                if let Some(icon) = icon {
                    let icon = icon.trim_start_matches('/').to_owned();
                    if !icon.is_empty() && read_entry_text(archive, &icon).is_some() {
                        return Some(icon);
                    }
                }
            }
        }
    }
    // Forge / NeoForge 的 logoFile。
    for meta in ["META-INF/mods.toml", "META-INF/neoforge.mods.toml"] {
        if let Some(text) = read_entry_text(archive, meta) {
            for line in text.lines() {
                let line = line.trim();
                if let Some(rest) = line.strip_prefix("logoFile") {
                    let value = rest
                        .trim_start_matches(|c: char| c == '=' || c.is_whitespace())
                        .trim_matches('"')
                        .trim_matches('\'')
                        .trim_start_matches('/')
                        .to_owned();
                    if !value.is_empty() && read_entry_text(archive, &value).is_some() {
                        return Some(value);
                    }
                }
            }
        }
    }
    // 兜底：根目录常见图标名。
    for name in ["icon.png", "logo.png", "icon.jpg", "logo.jpg"] {
        if read_entry_text(archive, name).is_some() {
            return Some(name.to_owned());
        }
    }
    None
}

fn read_entry_text(archive: &mut zip::ZipArchive<fs::File>, name: &str) -> Option<String> {
    let mut entry = archive.by_name(name).ok()?;
    if entry.size() > 512 * 1024 {
        return None;
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    std::io::Read::read_to_end(&mut entry, &mut bytes).ok()?;
    if bytes.is_empty() {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn resources_in(dir: &Path, kind: ResourceKind, mc: &str, loader: &str) -> Vec<ResourceFile> {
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
            let info = if lower.ends_with(".jar") || lower.ends_with(".jar.disabled") {
                jar_metadata(&path)
            } else {
                JarMeta::default()
            };
            let compatible = if !kind.checks_compat() || (mc.is_empty() && loader.is_empty()) {
                true
            } else {
                info.compatible(mc, loader)
            };
            Some(ResourceFile {
                id: name.clone(),
                name: display_name,
                path: path.to_string_lossy().into_owned(),
                size: meta.len(),
                enabled,
                modified: modified(&path),
                version: info.version,
                description: info.description,
                mc_requirement: info.mc_range,
                compatible,
                icon_url: resource_icon(&path),
            })
        })
        .collect::<Vec<_>>();
    result.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    result
}

#[derive(Default, Clone)]
struct JarMeta {
    version: String,
    description: String,
    mc_range: String,
    /// forge / neoforge / fabric / quilt；空表示认不出加载器元数据。
    kind: &'static str,
}

impl JarMeta {
    fn compatible(&self, mc: &str, loader: &str) -> bool {
        if self.kind.is_empty() {
            return true;
        }
        let family = match loader {
            "NeoForge" => self.kind == "neoforge" || self.kind == "forge",
            "Forge" => self.kind == "forge",
            "Fabric" => self.kind == "fabric",
            "Quilt" => self.kind == "quilt" || self.kind == "fabric",
            _ => false,
        };
        if !family {
            return false;
        }
        if self.mc_range.is_empty() {
            return true;
        }
        range_allows(&self.mc_range, mc)
    }
}

fn version_key(value: &str) -> Vec<u32> {
    value
        .split(|character: char| !character.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse().ok())
        .collect()
}

fn range_allows(range: &str, mc: &str) -> bool {
    let target = version_key(mc);
    if target.is_empty() {
        return true;
    }
    let inner = range
        .trim()
        .trim_start_matches('[')
        .trim_start_matches('(')
        .trim_end_matches(']')
        .trim_end_matches(')');
    let mut parts = inner.split(',');
    let low = parts.next().unwrap_or("").trim();
    let high = parts.next().unwrap_or("").trim();
    if !low.is_empty() && target < version_key(low) {
        return false;
    }
    if !high.is_empty() {
        let bound = version_key(high);
        return if range.contains(')') {
            target < bound
        } else {
            target <= bound
        };
    }
    true
}

fn toml_value(line: &str) -> String {
    line.split('=')
        .nth(1)
        .map(|value| {
            value
                .split('#')
                .next()
                .unwrap_or(value)
                .trim()
                .trim_matches('"')
                .to_owned()
        })
        .unwrap_or_default()
}

fn mc_range(text: &str) -> String {
    let mut inside = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("[[") {
            inside = false;
            continue;
        }
        if trimmed.starts_with("modId") {
            inside = toml_value(trimmed) == "minecraft";
            continue;
        }
        if inside && trimmed.starts_with("versionRange") {
            return toml_value(trimmed);
        }
    }
    String::new()
}

fn jar_metadata(path: &Path) -> JarMeta {
    let modified = fs::metadata(path)
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let key = (path.to_path_buf(), modified);
    let cache =
        JAR_META_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Some(hit) = cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .get(&key)
        .cloned()
    {
        return hit;
    }
    let value = read_jar_metadata(path);
    cache
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(key, value.clone());
    value
}

static JAR_META_CACHE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<(std::path::PathBuf, u64), JarMeta>>,
> = std::sync::OnceLock::new();

fn read_jar_metadata(path: &Path) -> JarMeta {
    let Ok(file) = fs::File::open(path) else {
        return JarMeta::default();
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return JarMeta::default();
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
                .find(|line| line.trim_start().starts_with("version="))
                .map(|line| toml_value(line.trim()))
                .unwrap_or_default();
            return JarMeta {
                version,
                description: String::new(),
                mc_range: mc_range(&text),
                kind: if name.contains("neoforge") {
                    "neoforge"
                } else {
                    "forge"
                },
            };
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
            let kind = match name {
                "fabric.mod.json" => "fabric",
                "quilt.mod.json" => "quilt",
                _ => "",
            };
            return JarMeta {
                version,
                description,
                mc_range: String::new(),
                kind,
            };
        }
    }
    JarMeta::default()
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

pub fn resources(game_dir: &Path, version_id: &str) -> InstanceResources {
    let json = version_json(game_dir, version_id);
    let mc = mc_version(&json, version_id);
    let loader = crate::download::loader_of(game_dir, version_id, &json);
    // 隔离实例从自己的目录读资源，未隔离走全局 .minecraft。
    let root = game_root(game_dir, version_id).unwrap_or_else(|| game_dir.to_path_buf());
    let mut result = InstanceResources {
        mods: resources_in(
            &root.join(ResourceKind::Mod.dir()),
            ResourceKind::Mod,
            &mc,
            &loader,
        ),
        resourcepacks: resources_in(
            &root.join(ResourceKind::ResourcePack.dir()),
            ResourceKind::ResourcePack,
            "",
            "",
        ),
        shaders: resources_in(
            &root.join(ResourceKind::Shader.dir()),
            ResourceKind::Shader,
            "",
            "",
        ),
        datapacks: resources_in(
            &root.join(ResourceKind::Datapack.dir()),
            ResourceKind::Datapack,
            "",
            "",
        ),
        worlds: worlds(&root),
        logs: logs(&root),
        options: options(&root),
    };
    let icons = resource_icons(game_dir, version_id);
    if !icons.is_empty() {
        for file in result
            .mods
            .iter_mut()
            .chain(result.resourcepacks.iter_mut())
            .chain(result.shaders.iter_mut())
            .chain(result.datapacks.iter_mut())
        {
            // 文件自带的图标优先；没有时才用资源中心安装时记录的图标。
            if file.icon_url.is_none() {
                if let Some(url) = icons.get(&file.name) {
                    file.icon_url = Some(url.clone());
                }
            }
        }
    }
    result
}

/// 读取实例 `turf.json` 中的资源图标映射：文件名 → 项目图标 URL。
fn resource_icons(game_dir: &Path, version_id: &str) -> std::collections::HashMap<String, String> {
    instance_path(game_dir, version_id)
        .map(|dir| dir.join(INSTANCE_META))
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|json| {
            json.get("resourceIcons")
                .and_then(serde_json::Value::as_object)
                .cloned()
        })
        .map(|object| {
            object
                .into_iter()
                .filter_map(|(name, value)| value.as_str().map(|url| (name, url.to_owned())))
                .collect()
        })
        .unwrap_or_default()
}

/// 记录资源安装时的项目图标；url 为空时删除该项。
pub fn set_resource_icon(
    game_dir: &Path,
    version_id: &str,
    file_name: &str,
    url: Option<&str>,
) -> Result<(), String> {
    let dir = instance_path(game_dir, version_id).ok_or("实例名无效")?;
    if !dir.is_dir() {
        return Err("实例不存在".to_owned());
    }
    let path = dir.join(INSTANCE_META);
    let mut json = fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .unwrap_or_else(|| serde_json::Value::Object(Default::default()));
    let object = json
        .as_object_mut()
        .ok_or("实例配置文件损坏，无法写入资源图标")?;
    let mut icons = object
        .get("resourceIcons")
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();
    match url.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => {
            icons.insert(
                file_name.to_owned(),
                serde_json::Value::String(value.to_owned()),
            );
        }
        None => {
            icons.remove(file_name);
        }
    }
    if icons.is_empty() {
        object.remove("resourceIcons");
    } else {
        object.insert("resourceIcons".to_owned(), serde_json::Value::Object(icons));
    }
    let text = serde_json::to_string_pretty(&json)
        .map_err(|error| format!("序列化实例配置失败：{error}"))?;
    fs::write(&path, text).map_err(|error| format!("写入实例配置失败：{error}"))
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
    // 游戏日志可能夹带非 UTF-8 字节，按有损解码避免整份日志读不出来。
    let bytes = fs::read(game_dir.join("logs").join(name))
        .map_err(|error| format!("读取日志失败：{error}"))?;
    Ok(String::from_utf8_lossy(&bytes)
        .lines()
        .map(str::to_owned)
        .collect())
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root() -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("turf-isolation-{stamp}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn isolated_flag_roundtrip() {
        let root = temp_root();
        let instance = root.join("versions").join("1.21.11-fabric-0.20.1");
        fs::create_dir_all(&instance).expect("create instance");

        assert!(!is_isolated(&root, "1.21.11-fabric-0.20.1"));
        assert!(game_root(&root, "1.21.11-fabric-0.20.1").is_none());

        set_isolated(&root, "1.21.11-fabric-0.20.1", true).expect("enable isolation");
        assert!(is_isolated(&root, "1.21.11-fabric-0.20.1"));
        assert_eq!(
            game_root(&root, "1.21.11-fabric-0.20.1"),
            Some(instance.clone())
        );
        assert!(instance.join("turf.json").is_file());

        set_isolated(&root, "1.21.11-fabric-0.20.1", false).expect("disable isolation");
        assert!(!is_isolated(&root, "1.21.11-fabric-0.20.1"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn isolation_rejects_missing_instance() {
        let root = temp_root();
        assert!(set_isolated(&root, "not-installed", true).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resource_dir_rejects_unknown_kind_and_missing_instance() {
        let root = temp_root();
        assert!(resource_dir(&root, "1.20.1", "nope").is_err());
        assert!(resource_dir(&root, "not-installed", "mod").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resource_dir_follows_isolation() {
        let root = temp_root();
        let id = "1.20.1";
        let instance = root.join("versions").join(id);
        fs::create_dir_all(&instance).expect("create instance");

        let shared = resource_dir(&root, id, "mod").expect("shared dir");
        assert_eq!(shared, root.join("mods"));
        assert!(shared.is_dir());

        set_isolated(&root, id, true).expect("isolate");
        let isolated = resource_dir(&root, id, "resourcepack").expect("isolated dir");
        assert_eq!(isolated, instance.join("resourcepacks"));
        assert!(isolated.is_dir());
        // 探针文件用完即删，不留在用户目录里。
        assert!(!isolated.join(".turf-write-probe").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn override_reads_settings_block() {
        let root = temp_root();
        let dir = root.join("versions").join("1.20.1");
        fs::create_dir_all(&dir).expect("dir");
        fs::write(
            dir.join(INSTANCE_META),
            r#"{"isolated":true,"settings":{"memoryMb":6144,"javaArgs":"-Dfoo=1"}}"#,
        )
        .expect("write");

        let value = override_of(&root, "1.20.1");
        assert_eq!(value.memory_mb, Some(6144));
        assert_eq!(value.java_args.as_deref(), Some("-Dfoo=1"));
        assert!(value.java_path.is_none(), "未写的字段不算覆盖");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn override_roundtrip_keeps_isolation() {
        let root = temp_root();
        let dir = root.join("versions").join("1.20.1");
        fs::create_dir_all(&dir).expect("dir");
        fs::write(dir.join(INSTANCE_META), r#"{"isolated":true}"#).expect("write");

        set_override(
            &root,
            "1.20.1",
            &InstanceOverride {
                memory_mb: Some(6144),
                java_path: Some(" C:/jdk/bin/java.exe ".to_owned()),
                java_args: None,
            },
        )
        .expect("set");

        assert!(is_isolated(&root, "1.20.1"), "写设置不能丢掉隔离标记");
        let value = override_of(&root, "1.20.1");
        assert_eq!(value.memory_mb, Some(6144));
        assert_eq!(value.java_path.as_deref(), Some("C:/jdk/bin/java.exe"));
        assert!(value.java_args.is_none());

        set_override(&root, "1.20.1", &InstanceOverride::default()).expect("clear");
        let cleared = fs::read_to_string(dir.join(INSTANCE_META)).expect("read");
        assert!(!cleared.contains("\"settings\""), "空覆盖应移除设置块");
        assert!(cleared.contains("\"isolated\": true"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resource_kinds_own_their_directories() {
        assert_eq!(ResourceKind::Mod.dir(), "mods");
        assert_eq!(ResourceKind::ResourcePack.dir(), "resourcepacks");
        assert_eq!(ResourceKind::Shader.dir(), "shaderpacks");
        assert_eq!(ResourceKind::Datapack.dir(), "datapacks");

        assert!(ResourceKind::Mod.checks_compat(), "只有 mod 需要版本过滤");
        assert!(!ResourceKind::Shader.checks_compat());
    }
}
