use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::AppState;

const UPDATE_EVENT: &str = "launcher-update://progress";
const DOWNLOAD_DIR: &str = "turf-launcher-update";
const DEFAULT_UPDATE_BASE: &str = "https://api.shenv.top";

static CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub phase: String,
    pub downloaded: u64,
    pub total: u64,
    pub percent: f64,
    pub speed: u64,
    pub url: String,
    pub message: String,
}

fn update_base(value: &str) -> String {
    let trimmed = value.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        DEFAULT_UPDATE_BASE.to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn emit_progress(
    app: &AppHandle,
    phase: &str,
    downloaded: u64,
    total: u64,
    speed: u64,
    url: &str,
    message: &str,
) {
    let percent = if total > 0 {
        (downloaded as f64 / total as f64 * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let _ = app.emit(
        UPDATE_EVENT,
        UpdateProgress {
            phase: phase.to_owned(),
            downloaded,
            total,
            percent,
            speed,
            url: url.to_owned(),
            message: message.to_owned(),
        },
    );
}

fn describe_status(status: reqwest::StatusCode, body: &str) -> String {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(message) = value.get("error").and_then(serde_json::Value::as_str) {
            return message.to_owned();
        }
    }
    format!("更新服务返回 HTTP {status}")
}

/// 单独抽出请求逻辑，便于用真实服务做契约测试；命令层只负责取版本与设置。
pub(crate) async fn fetch_update(
    http: &reqwest::Client,
    base: &str,
    current: &str,
    platform: &str,
    arch: &str,
) -> Result<serde_json::Value, String> {
    let url = format!(
        "{}/api/v1/update?current={current}&platform={platform}&arch={arch}&channel=stable",
        base.trim_end_matches('/')
    );

    let response = http
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("连接更新服务失败：{error}"))?;

    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取更新信息失败：{error}"))?;

    if !status.is_success() {
        return Err(describe_status(status, &text));
    }

    let mut body: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| format!("解析更新信息失败：{error}"))?;

    if body.get("current").is_none() {
        if let Some(object) = body.as_object_mut() {
            object.insert(
                "current".to_owned(),
                serde_json::Value::String(current.to_owned()),
            );
        }
    }
    if body.get("checkedAt").is_none() {
        if let Some(object) = body.as_object_mut() {
            object.insert(
                "checkedAt".to_owned(),
                serde_json::Value::from(
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|value| value.as_millis() as u64)
                        .unwrap_or(0),
                ),
            );
        }
    }

    Ok(body)
}

/// 启动时调用：读取更新服务里的最新版本，返回值原样交给前端渲染。
/// 服务端已经算好 hasUpdate / force，前端只做展示与本地跳过记录。
#[tauri::command]
pub async fn check_launcher_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let current = app.package_info().version.to_string();
    let (base, http) = {
        let settings = state
            .settings
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        (update_base(&settings.update_url), state.http.clone())
    };

    fetch_update(
        &http,
        &base,
        &current,
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
    .await
}

fn safe_file_name(url: &str, preferred: Option<&str>) -> String {
    let push_clean = |value: &str| -> String {
        value
            .chars()
            .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
            .collect()
    };

    if let Some(name) = preferred {
        let cleaned = push_clean(name);
        if cleaned.len() > 4 {
            return cleaned;
        }
    }

    let path = url.split('?').next().unwrap_or(url);
    let name = push_clean(path.rsplit('/').next().unwrap_or(""));
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".exe") || lower.ends_with(".msi") {
        name
    } else {
        "Turf.Launcher.Update.exe".to_owned()
    }
}

fn download_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(DOWNLOAD_DIR);
    std::fs::create_dir_all(&dir).map_err(|error| format!("无法创建更新目录：{error}"))?;
    Ok(dir)
}

async fn download_one(
    app: &AppHandle,
    http: &reqwest::Client,
    url: &str,
    path: &PathBuf,
    expected_sha: Option<&str>,
    expected_size: u64,
) -> Result<(), String> {
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|error| format!("连接下载节点失败：{error}"))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!("下载节点返回 HTTP {status}"));
    }

    let total = response.content_length().unwrap_or(expected_size);
    let mut file = tokio::fs::File::create(path)
        .await
        .map_err(|error| format!("无法写入更新文件：{error}"))?;

    let mut stream = response.bytes_stream();
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_millis(200);

    emit_progress(app, "download", 0, total, 0, url, "正在下载更新");

    while let Some(chunk) = stream.next().await {
        if CANCELLED.load(Ordering::SeqCst) {
            drop(file);
            let _ = tokio::fs::remove_file(path).await;
            return Err("已取消下载".to_owned());
        }

        let chunk = chunk.map_err(|error| format!("下载中断：{error}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("写入更新文件失败：{error}"))?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let speed = (downloaded as f64 / elapsed) as u64;
            emit_progress(
                app,
                "download",
                downloaded,
                total,
                speed,
                url,
                "正在下载更新",
            );
            last_emit = Instant::now();
        }
    }

    file.flush()
        .await
        .map_err(|error| format!("写入更新文件失败：{error}"))?;
    drop(file);

    let elapsed = started.elapsed().as_secs_f64().max(0.001);
    let speed = (downloaded as f64 / elapsed) as u64;
    emit_progress(
        app,
        "verify",
        downloaded,
        total.max(downloaded),
        speed,
        url,
        "正在校验更新包",
    );

    if expected_size > 0 && downloaded != expected_size {
        let _ = tokio::fs::remove_file(path).await;
        return Err(format!(
            "更新包大小不一致（期望 {expected_size} 字节，实际 {downloaded} 字节）"
        ));
    }

    if let Some(expected) = expected_sha
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let actual = format!("{:x}", hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = tokio::fs::remove_file(path).await;
            return Err("更新包 SHA256 校验失败，已删除下载文件".to_owned());
        }
    }

    emit_progress(
        app,
        "ready",
        downloaded,
        downloaded,
        speed,
        url,
        "更新包下载完成",
    );
    Ok(())
}

/// 逐个尝试主地址与镜像；任意一个成功即返回本地文件路径。
#[tauri::command]
pub async fn download_launcher_update(
    app: AppHandle,
    state: State<'_, AppState>,
    urls: Vec<String>,
    file_name: Option<String>,
    sha256: Option<String>,
    size: Option<u64>,
) -> Result<String, String> {
    CANCELLED.store(false, Ordering::SeqCst);
    let http = state.http.clone();
    let candidates: Vec<String> = urls
        .into_iter()
        .map(|url| url.trim().to_owned())
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
        .collect();

    if candidates.is_empty() {
        return Err("没有可用的下载地址".to_owned());
    }

    let dir = download_dir()?;
    let file_name = safe_file_name(&candidates[0], file_name.as_deref());
    let path = dir.join(file_name);

    let mut last_error = String::new();
    for url in candidates {
        if CANCELLED.load(Ordering::SeqCst) {
            return Err("已取消下载".to_owned());
        }
        let _ = tokio::fs::remove_file(&path).await;
        match download_one(
            &app,
            &http,
            &url,
            &path,
            sha256.as_deref(),
            size.unwrap_or(0),
        )
        .await
        {
            Ok(()) => return Ok(path.to_string_lossy().into_owned()),
            Err(error) => {
                last_error = error;
                emit_progress(&app, "error", 0, 0, 0, &url, &last_error);
            }
        }
    }

    Err(format!("更新下载失败：{last_error}"))
}

#[tauri::command]
pub fn cancel_launcher_update() {
    CANCELLED.store(true, Ordering::SeqCst);
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn wait_block(pid: u32) -> String {
    format!(
        "$ErrorActionPreference = 'SilentlyContinue'\n\
         for ($i = 0; $i -lt 240; $i++) {{\n\
           if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{ break }}\n\
           Start-Sleep -Milliseconds 250\n\
         }}\n\
         Start-Sleep -Milliseconds 400\n"
    )
}

fn portable_script(target: &str, source: &str, pid: u32) -> String {
    format!(
        "$ErrorActionPreference = 'SilentlyContinue'\n\
         $target = {target}\n\
         $source = {source}\n\
         $backup = \"$target.old\"\n\
         {wait}\
         Remove-Item -LiteralPath $backup -Force\n\
         $done = $false\n\
         try {{\n\
           Move-Item -LiteralPath $target -Destination $backup -Force -ErrorAction Stop\n\
           Copy-Item -LiteralPath $source -Destination $target -Force -ErrorAction Stop\n\
           $done = $true\n\
         }} catch {{\n\
           $done = $false\n\
         }}\n\
         if ($done) {{\n\
           Start-Process -FilePath $target\n\
           Remove-Item -LiteralPath $source -Force\n\
         }} else {{\n\
           if (-not (Test-Path -LiteralPath $target) -and (Test-Path -LiteralPath $backup)) {{\n\
             Move-Item -LiteralPath $backup -Destination $target -Force\n\
           }}\n\
           if (Test-Path -LiteralPath $target) {{ Start-Process -FilePath $target }}\n\
         }}\n",
        target = ps_quote(target),
        source = ps_quote(source),
        wait = wait_block(pid),
    )
}

fn installer_script(target: &str, source: &str, pid: u32) -> String {
    format!(
        "$ErrorActionPreference = 'SilentlyContinue'\n\
         $target = {target}\n\
         $source = {source}\n\
         {wait}\
         if ($source.ToLower().EndsWith('.msi')) {{\n\
           Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', \"`\"$source`\"\", '/qn') -Wait\n\
         }} else {{\n\
           Start-Process -FilePath $source -ArgumentList '/S' -Wait\n\
         }}\n\
         Start-Sleep -Seconds 2\n\
         if (Test-Path -LiteralPath $target) {{\n\
           Start-Process -FilePath $target\n\
           Remove-Item -LiteralPath $source -Force\n\
         }} elseif (Test-Path -LiteralPath $source) {{\n\
           Start-Process -FilePath $source\n\
         }}\n",
        target = ps_quote(target),
        source = ps_quote(source),
        wait = wait_block(pid),
    )
}

/// 下载完成后调用：起一个脱离父进程的替换脚本，然后退出启动器。
/// portable 直接替换当前 exe；installer 静默安装后启动目标。
#[tauri::command]
pub fn install_launcher_update(
    app: AppHandle,
    path: String,
    package_type: Option<String>,
) -> Result<(), String> {
    let current =
        std::env::current_exe().map_err(|error| format!("无法定位启动器路径：{error}"))?;
    let update_file = PathBuf::from(&path);
    if !update_file.is_file() {
        return Err("更新文件不存在，请重新下载".to_owned());
    }

    #[cfg(target_os = "windows")]
    {
        let pid = std::process::id();
        let target = current.to_string_lossy().into_owned();
        let source = update_file.to_string_lossy().into_owned();
        let script = if package_type.as_deref() == Some("installer") {
            installer_script(&target, &source, pid)
        } else {
            portable_script(&target, &source, pid)
        };

        let script_path = update_file
            .parent()
            .map(|dir| dir.join("apply-update.ps1"))
            .or_else(|| {
                Some(
                    std::env::temp_dir()
                        .join(DOWNLOAD_DIR)
                        .join("apply-update.ps1"),
                )
            })
            .unwrap();
        if let Some(dir) = script_path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| format!("无法创建更新目录：{error}"))?;
        }
        std::fs::write(&script_path, script)
            .map_err(|error| format!("无法写入替换脚本：{error}"))?;

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .spawn()
            .map_err(|error| format!("无法启动替换脚本：{error}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (current, package_type);
        return Err("当前平台暂不支持自动替换启动器".to_owned());
    }

    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(500));
        handle.exit(0);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ps_quote_escapes_single_quotes() {
        assert_eq!(ps_quote(r"C:\O'Brien\Turf.exe"), r"'C:\O''Brien\Turf.exe'");
    }

    #[test]
    fn portable_script_restores_backup_when_copy_fails() {
        let script = portable_script(r"C:\Apps\Turf Launcher.exe", r"C:\Temp\new.exe", 4242);
        assert!(script.contains(r"$target = 'C:\Apps\Turf Launcher.exe'"));
        assert!(script.contains(r"$source = 'C:\Temp\new.exe'"));
        assert!(script.contains("Get-Process -Id 4242"));
        assert!(script.contains("Move-Item -LiteralPath $backup -Destination $target -Force"));
    }

    #[test]
    fn installer_script_uses_silent_msi_and_nsis_switches() {
        let script = installer_script(r"C:\Apps\Turf.exe", r"C:\Temp\setup.exe", 7);
        assert!(script.contains("'/qn'"));
        assert!(script.contains("'/S'"));
    }

    #[test]
    fn safe_file_name_keeps_installer_names_and_falls_back() {
        assert_eq!(
            safe_file_name(
                "https://example.com/Turf.Launcher_0.2.1_x64-setup.exe",
                None
            ),
            "Turf.Launcher_0.2.1_x64-setup.exe"
        );
        assert_eq!(
            safe_file_name("https://example.com/download", Some("Turf Launcher.exe")),
            "TurfLauncher.exe"
        );
        assert_eq!(
            safe_file_name("https://example.com/download", None),
            "Turf.Launcher.Update.exe"
        );
    }

    #[test]
    fn update_base_falls_back_to_public_service() {
        assert_eq!(update_base("  "), "https://api.shenv.top");
        assert_eq!(
            update_base("http://127.0.0.1:8090/"),
            "http://127.0.0.1:8090"
        );
    }

    #[tokio::test]
    #[ignore = "需要本地更新服务在 8090 运行"]
    async fn fetches_real_update_service_contract() {
        let client = reqwest::Client::new();
        let value = fetch_update(
            &client,
            "http://127.0.0.1:8090",
            "0.2.0",
            "windows",
            "x86_64",
        )
        .await
        .expect("更新服务应返回 200");
        assert_eq!(
            value.get("version").and_then(|item| item.as_str()),
            Some("0.2.0")
        );
        assert_eq!(
            value.get("current").and_then(|item| item.as_str()),
            Some("0.2.0")
        );
        assert_eq!(
            value.get("hasUpdate").and_then(|item| item.as_bool()),
            Some(false)
        );
        assert!(value.get("download").is_some());
        assert!(
            value
                .get("checkedAt")
                .and_then(|item| item.as_u64())
                .unwrap_or(0)
                > 0
        );
    }
}
