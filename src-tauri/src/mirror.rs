use crate::settings::Settings;

pub const OFFICIAL_MANIFEST: &str =
    "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json";
pub const OFFICIAL_LIBRARIES: &str = "https://libraries.minecraft.net";
pub const OFFICIAL_RESOURCES: &str = "https://resources.download.minecraft.net";
pub const DEFAULT_BMCLAPI: &str = "https://bmclapi2.bangbang93.com";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MirrorKind {
    Official,
    Bmclapi,
    Custom,
}

#[derive(Clone)]
pub struct Mirror {
    pub kind: MirrorKind,
    pub base: String,
}

/// 每个待下载文件都保留官方地址与逻辑身份，镜像源只负责按路径规则改写。
#[derive(Clone)]
pub enum Source {
    Url(String),
    VersionJson { id: String, official: String },
    Client { id: String, official: String },
    Maven { path: String },
    Asset { hash: String },
    AssetIndex { official: String },
}

impl Mirror {
    pub fn from_settings(settings: &Settings) -> Self {
        match settings.mirror.as_str() {
            "official" => Self {
                kind: MirrorKind::Official,
                base: String::new(),
            },
            "custom" => {
                let base = settings.custom_mirror.trim().trim_end_matches('/');
                if base.is_empty() {
                    Self {
                        kind: MirrorKind::Bmclapi,
                        base: DEFAULT_BMCLAPI.to_owned(),
                    }
                } else {
                    Self {
                        kind: MirrorKind::Custom,
                        base: base.to_owned(),
                    }
                }
            }
            _ => Self {
                kind: MirrorKind::Bmclapi,
                base: DEFAULT_BMCLAPI.to_owned(),
            },
        }
    }

    pub fn label(&self) -> &'static str {
        match self.kind {
            MirrorKind::Official => "官方源",
            MirrorKind::Bmclapi => "BMCLAPI",
            MirrorKind::Custom => "自定义源",
        }
    }

    pub fn manifest_url(&self) -> String {
        if self.kind == MirrorKind::Official {
            OFFICIAL_MANIFEST.to_owned()
        } else {
            format!("{}/mc/game/version_manifest_v2.json", self.base)
        }
    }

    pub fn resolve(&self, source: &Source) -> String {
        if self.kind == MirrorKind::Official {
            return match source {
                Source::Url(url) => url.clone(),
                Source::VersionJson { official, .. } => official.clone(),
                Source::Client { official, .. } => official.clone(),
                Source::Maven { path } => format!("{OFFICIAL_LIBRARIES}/{path}"),
                Source::Asset { hash } => asset_url(OFFICIAL_RESOURCES, hash),
                Source::AssetIndex { official } => official.clone(),
            };
        }

        match source {
            Source::Url(url) => url.clone(),
            Source::VersionJson { id, .. } => format!("{}/version/{id}/json", self.base),
            Source::Client { id, .. } => format!("{}/version/{id}/client", self.base),
            Source::Maven { path } => format!("{}/maven/{path}", self.base),
            Source::Asset { hash } => asset_url(&format!("{}/assets", self.base), hash),
            // 资源索引不按 /assets/indexes 提供，镜像只替换官方地址的 host。
            Source::AssetIndex { official } => rebase_host(official, &self.base),
        }
    }
}

fn rebase_host(url: &str, base: &str) -> String {
    let Some(scheme_end) = url.find("://") else {
        return url.to_owned();
    };
    let after_scheme = &url[scheme_end + 3..];
    match after_scheme.find('/') {
        Some(path_start) => format!("{base}{}", &after_scheme[path_start..]),
        None => base.to_owned(),
    }
}

fn asset_url(base: &str, hash: &str) -> String {
    let prefix = hash.get(..2).unwrap_or("00");
    format!("{base}/{prefix}/{hash}")
}
