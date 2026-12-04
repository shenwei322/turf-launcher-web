use std::{
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::Emitter;

use crate::{account::LaunchAccount, java, settings::Settings};

mod args;
mod pipeline;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub version_id: String,
    pub pid: u32,
    pub started_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub version_id: String,
    pub pid: u32,
    pub line: String,
    pub stream: String,
}

pub struct GameHandle {
    child: Child,
    status: GameStatus,
}

pub type GameState = Arc<Mutex<Vec<GameHandle>>>;

pub fn launch(
    app: &tauri::AppHandle,
    game: &GameState,
    settings: &Settings,
    account: &LaunchAccount,
    version_id: &str,
) -> Result<GameStatus, String> {
    let handle = app.clone();
    let mut reporter = pipeline::Reporter::new(version_id, move |event| {
        let _ = handle.emit("game://stage", event);
    });

    let patch = reporter.step("resolve", || {
        crate::version::patch::build(settings, version_id)
    })?;
    let runtime = reporter.step("java", || {
        java::pick(&patch.settings.java_path, patch.required_java)
    })?;
    let args = reporter.step("arguments", || {
        args::build(&patch, &patch.settings, account)
    })?;
    // 首次进入游戏时直接落到简体中文，并关闭辅助功能引导页。
    let _ = ensure_chinese_language(&patch.game_root);
    let (mut child, log_path) = reporter.step("spawn", || {
        let log_path = game_log(&patch.game_root)?;
        let child = spawn(&runtime.path, &args, &patch.game_root)?;
        Ok((child, log_path))
    })?;

    let pid = child.id();
    let version = version_id.to_owned();
    let level = patch.settings.log_level.clone();
    let verbose_stderr = patch.settings.error_report;

    if let Some(stream) = child.stdout.take() {
        spawn_log_reader(
            app.clone(),
            version.clone(),
            pid,
            stream,
            "stdout",
            log_path.clone(),
            level.clone(),
            verbose_stderr,
        );
    }
    if let Some(stream) = child.stderr.take() {
        spawn_log_reader(
            app.clone(),
            version,
            pid,
            stream,
            "stderr",
            log_path,
            level,
            verbose_stderr,
        );
    }

    let status = GameStatus {
        version_id: version_id.to_owned(),
        pid,
        started_at: now_ms(),
    };
    game.lock()
        .unwrap_or_else(|error| error.into_inner())
        .push(GameHandle {
            child,
            status: status.clone(),
        });

    reporter.finish();
    Ok(status)
}
/// javaw 不写标准输出，抓日志必须用 java.exe，并用 CREATE_NO_WINDOW 避免弹控制台。
fn spawn(runtime: &str, args: &[String], game_root: &Path) -> Result<Child, String> {
    let mut command = Command::new(runtime);
    command
        .args(args)
        .current_dir(game_root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
        .spawn()
        .map_err(|error| format!("创建进程失败：{error}"))
}
pub fn stop(game: &GameState, pid: u32) -> Result<(), String> {
    let mut guard = game.lock().unwrap_or_else(|error| error.into_inner());
    let Some(index) = guard.iter().position(|handle| handle.status.pid == pid) else {
        return Err("没有正在运行的游戏".to_owned());
    };

    let mut handle = guard.remove(index);
    match handle.child.kill() {
        Ok(()) => {
            let _ = handle.child.wait();
            Ok(())
        }
        Err(error) => Err(format!("结束进程失败：{error}")),
    }
}

pub fn status(game: &GameState) -> Vec<GameStatus> {
    let mut guard = game.lock().unwrap_or_else(|error| error.into_inner());
    guard.retain_mut(|handle| matches!(handle.child.try_wait(), Ok(None)));
    guard.iter().map(|handle| handle.status.clone()).collect()
}

fn game_log(game_dir: &Path) -> Result<PathBuf, String> {
    let dir = game_dir.join("logs");
    fs::create_dir_all(&dir).map_err(|error| format!("创建日志目录失败：{error}"))?;
    let path = dir.join("turf-launcher.log");
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|error| format!("创建日志文件失败：{error}"))?;
    let _ = writeln!(file, "\n===== 启动 {} =====", local_stamp());
    Ok(path)
}

/// options.txt 是 Minecraft 的客户端设置；首次进入时补上语言与引导标记。
/// 只补缺失的项，已存在的一律不动：玩家自己改过语言后再启动不该被改回去。
fn ensure_chinese_language(game_root: &Path) -> Result<(), String> {
    let path = game_root.join("options.txt");
    let text = fs::read_to_string(&path).unwrap_or_default();
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let has_lang = lines.iter().any(|line| line.starts_with("lang:"));
    let has_onboard = lines
        .iter()
        .any(|line| line.starts_with("onboardAccessibility:"));

    if !has_lang {
        lines.push("lang:zh_cn".to_owned());
    }
    if !has_onboard {
        lines.push("onboardAccessibility:false".to_owned());
    }

    fs::write(&path, format!("{}\n", lines.join("\n")))
        .map_err(|error| format!("写入 Minecraft 语言设置失败：{error}"))
}

#[cfg(target_os = "windows")]
fn local_stamp() -> String {
    #[repr(C)]
    #[derive(Default)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(time: *mut SystemTime);
    }

    let mut time = SystemTime::default();
    unsafe { GetLocalTime(&mut time) };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        time.year, time.month, time.day, time.hour, time.minute, time.second
    )
}

#[cfg(not(target_os = "windows"))]
fn local_stamp() -> String {
    now_ms().to_string()
}

/// 游戏进程的 stdout/stderr 同时写入 turf-launcher.log 并通过事件推给界面；
/// 事件在读取线程里发，避免阻塞启动命令返回。
fn spawn_log_reader(
    app: tauri::AppHandle,
    version_id: String,
    pid: u32,
    stream: impl Read + Send + 'static,
    kind: &'static str,
    path: PathBuf,
    level: String,
    verbose_stderr: bool,
) {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .ok();
        let mut buffer = Vec::new();

        loop {
            buffer.clear();
            match reader.read_until(b'\n', &mut buffer) {
                Ok(0) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buffer).trim_end().to_owned();
                    if !(kind == "stderr" && verbose_stderr) && !keep(&level, &line) {
                        continue;
                    }
                    if let Some(file) = file.as_mut() {
                        let _ = writeln!(file, "{line}");
                    }
                    if !line.is_empty() {
                        let _ = app.emit(
                            "game://log",
                            LogLine {
                                version_id: version_id.clone(),
                                pid,
                                line,
                                stream: kind.to_owned(),
                            },
                        );
                    }
                }
                Err(_) => break,
            }
        }
    });
}

/// Minecraft 的日志行形如 `[08:18:07] [Client thread/INFO]: ...`，按方括号里的级别过滤。
fn keep(level: &str, line: &str) -> bool {
    let error = line.contains("/ERROR]") || line.contains("/FATAL]");
    let warn = line.contains("/WARN]");
    match level {
        "error" => error,
        "warn" => error || warn,
        "debug" => true,
        _ => !line.contains("/DEBUG]") && !line.contains("/TRACE]"),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options_dir(case: &str) -> PathBuf {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("turf-options-{}-{case}", now_ms()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn preserves_language_the_player_already_chose() {
        let dir = options_dir("preserve");
        fs::write(
            dir.join("options.txt"),
            "lang:en_us\nonboardAccessibility:true\nfov:0.5\n",
        )
        .expect("seed options");

        ensure_chinese_language(&dir).expect("write options");

        let text = fs::read_to_string(dir.join("options.txt")).expect("read options");
        assert!(text.contains("lang:en_us"), "玩家选的语言被改掉了：{text}");
        assert!(
            text.contains("onboardAccessibility:true"),
            "玩家关掉的引导被改回来了：{text}"
        );
        assert!(text.contains("fov:0.5"), "其他设置不该被丢：{text}");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fills_missing_language_and_onboarding() {
        let dir = options_dir("fill");
        fs::write(dir.join("options.txt"), "fov:0.5\n").expect("seed options");

        ensure_chinese_language(&dir).expect("write options");

        let text = fs::read_to_string(dir.join("options.txt")).expect("read options");
        assert!(text.contains("lang:zh_cn"), "缺失的语言项应补上：{text}");
        assert!(
            text.contains("onboardAccessibility:false"),
            "缺失的引导项应补上：{text}"
        );
        assert!(text.contains("fov:0.5"), "其他设置不该被丢：{text}");

        let _ = fs::remove_dir_all(&dir);
    }
}
