use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::{download, java, settings::Settings, version};

const STEP_EVENT: &str = "preflight://step";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightStep {
    pub step: u32,
    pub total: u32,
    pub label: String,
}

fn step(app: Option<&AppHandle>, index: u32, label: &str) {
    if let Some(app) = app {
        let _ = app.emit(
            STEP_EVENT,
            PreflightStep {
                step: index,
                total: 5,
                label: label.to_owned(),
            },
        );
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckItem {
    pub id: String,
    pub label: String,
    pub status: String,
    pub detail: String,
    pub fixable: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightReport {
    pub version_id: String,
    pub items: Vec<CheckItem>,
    pub missing_files: u32,
    pub missing_bytes: u64,
    pub can_launch: bool,
}

fn item(id: &str, label: &str, status: &str, detail: String, fixable: bool) -> CheckItem {
    CheckItem {
        id: id.to_owned(),
        label: label.to_owned(),
        status: status.to_owned(),
        detail,
        fixable,
    }
}

fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut index = 0;
    while value >= 1024.0 && index < UNITS.len() - 1 {
        value /= 1024.0;
        index += 1;
    }
    if index == 0 {
        format!("{value:.0} {}", UNITS[index])
    } else {
        format!("{value:.1} {}", UNITS[index])
    }
}

fn under(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

/// 启动前体检：只读本地文件与已安装的 Java，不触发任何下载。
pub fn check(
    settings: &Settings,
    version_id: &str,
    has_account: bool,
    authlib_server: &str,
    app: Option<&AppHandle>,
) -> PreflightReport {
    let game_dir = PathBuf::from(&settings.game_dir);
    let mut items: Vec<CheckItem> = Vec::new();
    let mut missing_files = 0u32;
    let mut missing_bytes = 0u64;

    let mut required_java = 8u32;
    let mut resolved = false;

    step(app, 1, "版本文件");
    match version::manifest::read(&game_dir, version_id) {
        Ok(manifest) => {
            let json = manifest.json;
            let jar_id = manifest.jar_id;
            resolved = true;
            required_java = java::required_major(&json, version_id);
            items.push(item(
                "version",
                "版本文件",
                "ok",
                format!("{version_id} · 客户端 {jar_id}"),
                false,
            ));

            let client = game_dir
                .join("versions")
                .join(&jar_id)
                .join(format!("{jar_id}.jar"));
            if client.is_file() {
                let size = std::fs::metadata(&client)
                    .map(|meta| meta.len())
                    .unwrap_or(0);
                items.push(item(
                    "client",
                    "客户端核心",
                    "ok",
                    format!("{jar_id}.jar · {}", human_bytes(size)),
                    false,
                ));
            } else {
                missing_files += 1;
                items.push(item(
                    "client",
                    "客户端核心",
                    "missing",
                    format!("缺少 {}", client.display()),
                    true,
                ));
            }
        }
        Err(error) => {
            items.push(item("version", "版本文件", "missing", error, false));
        }
    }

    step(app, 2, "Java 运行时");
    match java::pick(&settings.java_path, required_java) {
        Ok(info) => items.push(item(
            "java",
            "Java 运行时",
            "ok",
            format!("Java {} · {}", info.major, info.version),
            false,
        )),
        Err(error) => items.push(item("java", "Java 运行时", "missing", error, false)),
    }

    if resolved {
        step(app, 3, "依赖库与游戏资源");
        match download::plan_from_local(&game_dir, version_id) {
            Ok(plan) => {
                let libraries_dir = game_dir.join("libraries");
                let assets_dir = game_dir.join("assets");
                let mut lib_missing = 0u32;
                let mut asset_missing = 0u32;

                for job in &plan.jobs {
                    if !download::job_missing(job, false) {
                        continue;
                    }
                    missing_bytes += job.size;
                    if under(&job.dest, &libraries_dir) {
                        lib_missing += 1;
                    } else if under(&job.dest, &assets_dir) {
                        asset_missing += 1;
                    }
                }
                missing_files += lib_missing + asset_missing;

                items.push(if lib_missing == 0 {
                    item("libraries", "依赖库", "ok", "全部就位".to_owned(), false)
                } else {
                    item(
                        "libraries",
                        "依赖库",
                        "missing",
                        format!("缺少 {lib_missing} 个文件"),
                        true,
                    )
                });

                let natives_dir = plan.version_dir.join("natives");
                let natives_ready = plan.natives.is_empty()
                    || std::fs::read_dir(&natives_dir)
                        .map(|mut entries| entries.next().is_some())
                        .unwrap_or(false);
                items.push(if natives_ready {
                    item("natives", "本地库", "ok", "已解压".to_owned(), false)
                } else {
                    item(
                        "natives",
                        "本地库",
                        "missing",
                        "本地库未解压".to_owned(),
                        true,
                    )
                });

                items.push(if asset_missing == 0 {
                    item("assets", "游戏资源", "ok", "全部就位".to_owned(), false)
                } else {
                    item(
                        "assets",
                        "游戏资源",
                        "missing",
                        format!("缺少 {asset_missing} 个文件"),
                        true,
                    )
                });
            }
            Err(error) => {
                items.push(item("libraries", "依赖库", "missing", error, false));
            }
        }
    }

    let memory = settings.memory_mb;
    items.push(if memory < 512 {
        item(
            "memory",
            "内存分配",
            "warn",
            format!("{memory} MB 偏低，建议至少 2048 MB"),
            false,
        )
    } else if memory > 32768 {
        item(
            "memory",
            "内存分配",
            "warn",
            format!("{memory} MB 超出常见范围，可能无法启动"),
            false,
        )
    } else {
        item("memory", "内存分配", "ok", format!("{memory} MB"), false)
    });

    items.push(if has_account {
        item("account", "账户", "ok", "已就绪".to_owned(), false)
    } else {
        item(
            "account",
            "账户",
            "missing",
            "没有可用账户，请先在账户页添加".to_owned(),
            false,
        )
    });

    // 第三方账户在启动时才注入器，缺 jar 会晚一步失败，体检阶段先拦下。
    if !authlib_server.trim().is_empty() {
        let jar = game_dir.join("authlib-injector.jar");
        items.push(if jar.is_file() {
            item(
                "authlib",
                "认证注入器",
                "ok",
                format!("{} · {}", authlib_server.trim(), jar.display()),
                false,
            )
        } else {
            item(
                "authlib",
                "认证注入器",
                "missing",
                format!(
                    "第三方账户需要把 authlib-injector.jar 放到 {}",
                    jar.display()
                ),
                false,
            )
        });
    }

    step(app, 4, "磁盘空间");
    if let Some(available) = free_space(&game_dir) {
        items.push(if missing_bytes > 0 && available < missing_bytes {
            item(
                "disk",
                "磁盘空间",
                "missing",
                format!(
                    "补全需要 {}，可用仅 {}",
                    human_bytes(missing_bytes),
                    human_bytes(available)
                ),
                false,
            )
        } else {
            item(
                "disk",
                "磁盘空间",
                "ok",
                format!("可用 {}", human_bytes(available)),
                false,
            )
        });
    }

    let writable = writable_dir(&game_dir);
    items.push(if writable {
        item(
            "dir",
            "游戏目录",
            "ok",
            game_dir.display().to_string(),
            false,
        )
    } else {
        item(
            "dir",
            "游戏目录",
            "missing",
            format!("{} 不可写", game_dir.display()),
            false,
        )
    });

    let can_launch = items
        .iter()
        .all(|entry| entry.status == "ok" || entry.status == "warn" || entry.fixable);

    step(app, 5, "检查完成");

    PreflightReport {
        version_id: version_id.to_owned(),
        items,
        missing_files,
        missing_bytes,
        can_launch,
    }
}

#[cfg(target_os = "windows")]
fn free_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            directory: *const u16,
            free_bytes_available: *mut u64,
            total_bytes: *mut u64,
            total_free_bytes: *mut u64,
        ) -> i32;
    }

    let mut target = path.to_path_buf();
    while !target.exists() {
        if !target.pop() {
            return None;
        }
    }

    let wide: Vec<u16> = target
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut available: u64 = 0;
    let mut total: u64 = 0;
    let mut free: u64 = 0;

    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, &mut total, &mut free) };
    if ok == 0 {
        None
    } else {
        Some(available)
    }
}

#[cfg(not(target_os = "windows"))]
fn free_space(_path: &Path) -> Option<u64> {
    None
}

fn writable_dir(path: &Path) -> bool {
    if std::fs::create_dir_all(path).is_err() {
        return false;
    }
    let probe = path.join(".turf-write-test");
    match std::fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_covers_every_item_on_empty_dir() {
        let game_dir = std::env::temp_dir().join("turf-preflight-test");
        let settings = Settings {
            game_dir: game_dir.to_string_lossy().into_owned(),
            ..Settings::default()
        };

        let report = check(&settings, "1.20.1", true, "", None);
        let ids: Vec<&str> = report.items.iter().map(|item| item.id.as_str()).collect();

        assert!(ids.contains(&"version"), "缺少版本文件检查");
        assert!(ids.contains(&"java"), "缺少 Java 检查");
        assert!(ids.contains(&"memory"), "缺少内存检查");
        assert!(ids.contains(&"account"), "缺少账户检查");
        assert!(ids.contains(&"dir"), "缺少目录检查");
        assert!(ids.contains(&"disk"), "缺少磁盘检查");
        assert!(
            report
                .items
                .iter()
                .any(|item| item.id == "version" && item.status == "missing"),
            "空目录应报告版本文件缺失"
        );
        assert!(!report.can_launch, "缺版本文件时不应允许启动");

        let _ = std::fs::remove_dir_all(&game_dir);
    }

    #[test]
    fn authlib_server_requires_injector_jar() {
        let game_dir =
            std::env::temp_dir().join(format!("turf-preflight-authlib-{}", std::process::id()));
        let settings = Settings {
            game_dir: game_dir.to_string_lossy().into_owned(),
            ..Settings::default()
        };

        let report = check(&settings, "1.20.1", true, "https://example.com", None);
        let injector = report
            .items
            .iter()
            .find(|item| item.id == "authlib")
            .expect("第三方账户应产生注入器检查项");
        assert_eq!(injector.status, "missing");
        assert!(
            injector.detail.contains("authlib-injector.jar"),
            "{}",
            injector.detail
        );

        let _ = std::fs::remove_dir_all(&game_dir);
    }
}
