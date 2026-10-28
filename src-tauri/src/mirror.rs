use std::{sync::Mutex, time::Duration, time::Instant};

use serde::Serialize;

use crate::settings::Settings;

pub const OFFICIAL_MANIFEST: &str =
    "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json";
pub const OFFICIAL_LIBRARIES: &str = "https://libraries.minecraft.net";
pub const OFFICIAL_RESOURCES: &str = "https://resources.download.minecraft.net";
pub const DEFAULT_BMCLAPI: &str = "https://bmclapi2.bangbang93.com";

const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

/// 自动选源的结果只保留在内存：探测发生在启动与切换设置时，进程退出即失效。
static PREFERRED: Mutex<Option<MirrorKind>> = Mutex::new(None);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MirrorKind {
    Official,
    Bmclapi,
    Custom,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorProbe {
    pub id: String,
    pub label: String,
    pub latency_ms: u64,
    pub ok: bool,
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
        if settings.auto_mirror {
            if let Some(kind) = preferred() {
                return Self::of_kind(kind, settings);
            }
        }
        Self::of_kind(Self::configured_kind(settings), settings)
    }

    /// `mirror` 字段记录用户在设置里选的那一项，自动选源不会改写它。
    pub fn configured_kind(settings: &Settings) -> MirrorKind {
        match settings.mirror.as_str() {
            "official" => MirrorKind::Official,
            "custom" if !settings.custom_mirror.trim().is_empty() => MirrorKind::Custom,
            _ => MirrorKind::Bmclapi,
        }
    }

    pub fn of_kind(kind: MirrorKind, settings: &Settings) -> Self {
        let base = match kind {
            MirrorKind::Official => String::new(),
            MirrorKind::Bmclapi => DEFAULT_BMCLAPI.to_owned(),
            MirrorKind::Custom => settings
                .custom_mirror
                .trim()
                .trim_end_matches('/')
                .to_owned(),
        };
        if kind == MirrorKind::Custom && base.is_empty() {
            return Self {
                kind: MirrorKind::Bmclapi,
                base: DEFAULT_BMCLAPI.to_owned(),
            };
        }
        Self { kind, base }
    }

    pub fn id(&self) -> &'static str {
        match self.kind {
            MirrorKind::Official => "official",
            MirrorKind::Bmclapi => "bmclapi",
            MirrorKind::Custom => "custom",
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

/// 逐个读取版本清单的响应头，用耗时近似延迟；成功与否都以 `ok` 返回给界面。
pub async fn probe(http: &reqwest::Client, settings: &Settings) -> Vec<MirrorProbe> {
    let kinds = [
        MirrorKind::Official,
        MirrorKind::Bmclapi,
        MirrorKind::Custom,
    ];
    let targets: Vec<Mirror> = kinds
        .iter()
        .filter(|kind| **kind != MirrorKind::Custom || !settings.custom_mirror.trim().is_empty())
        .map(|kind| Mirror::of_kind(*kind, settings))
        .collect();

    let mut probes = Vec::with_capacity(targets.len());
    for mirror in targets {
        let url = mirror.manifest_url();
        let started = Instant::now();
        let ok = match http.get(&url).timeout(PROBE_TIMEOUT).send().await {
            Ok(response) => response.status().is_success(),
            Err(_) => false,
        };
        probes.push(MirrorProbe {
            id: mirror.id().to_owned(),
            label: mirror.label().to_owned(),
            latency_ms: started.elapsed().as_millis() as u64,
            ok,
        });
    }
    probes
}

pub fn apply_preferred(probes: &[MirrorProbe]) {
    let fastest = probes
        .iter()
        .filter(|probe| probe.ok)
        .min_by_key(|probe| probe.latency_ms);

    let kind = fastest.and_then(|probe| match probe.id.as_str() {
        "official" => Some(MirrorKind::Official),
        "bmclapi" => Some(MirrorKind::Bmclapi),
        "custom" => Some(MirrorKind::Custom),
        _ => None,
    });

    *PREFERRED.lock().unwrap_or_else(|error| error.into_inner()) = kind;
}

/// 自动选源缓存，供界面与启动流程确认当前生效的源。
pub fn preferred() -> Option<MirrorKind> {
    *PREFERRED.lock().unwrap_or_else(|error| error.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(mirror: &str, custom: &str) -> Settings {
        Settings {
            mirror: mirror.to_owned(),
            custom_mirror: custom.to_owned(),
            auto_mirror: false,
            ..Settings::default()
        }
    }

    #[test]
    fn of_kind_keeps_custom_base_and_falls_back_when_empty() {
        let custom = Mirror::of_kind(
            MirrorKind::Custom,
            &settings("custom", " https://m.example/ "),
        );
        assert_eq!(custom.kind, MirrorKind::Custom);
        assert_eq!(custom.base, "https://m.example");

        let empty = Mirror::of_kind(MirrorKind::Custom, &settings("custom", "  "));
        assert_eq!(empty.kind, MirrorKind::Bmclapi);
        assert_eq!(empty.base, DEFAULT_BMCLAPI);
    }

    #[test]
    fn apply_preferred_picks_lowest_latency_success() {
        let probes = vec![
            MirrorProbe {
                id: "official".to_owned(),
                label: "官方源".to_owned(),
                latency_ms: 2400,
                ok: true,
            },
            MirrorProbe {
                id: "bmclapi".to_owned(),
                label: "BMCLAPI".to_owned(),
                latency_ms: 180,
                ok: true,
            },
            MirrorProbe {
                id: "custom".to_owned(),
                label: "自定义源".to_owned(),
                latency_ms: 40,
                ok: false,
            },
        ];

        apply_preferred(&probes);
        assert_eq!(preferred(), Some(MirrorKind::Bmclapi));

        let auto = Settings {
            auto_mirror: true,
            ..settings("official", "")
        };
        assert_eq!(Mirror::from_settings(&auto).kind, MirrorKind::Bmclapi);

        let manual = settings("official", "");
        assert_eq!(Mirror::from_settings(&manual).kind, MirrorKind::Official);
    }

    #[test]
    #[ignore = "需要网络：实测各下载源延迟"]
    fn probe_measures_real_latency() {
        let http = reqwest::Client::builder()
            .user_agent("TurfLauncher/test")
            .connect_timeout(PROBE_TIMEOUT)
            .build()
            .expect("client");
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime");

        let probes = runtime.block_on(probe(&http, &settings("bmclapi", "")));
        for probe in &probes {
            println!(
                "{} ({}) ok={} {}ms",
                probe.label, probe.id, probe.ok, probe.latency_ms
            );
        }

        assert!(probes.len() >= 2, "官方源与 BMCLAPI 都应参与探测");
        assert!(probes.iter().any(|probe| probe.ok), "至少一个源应可用");
    }
}
