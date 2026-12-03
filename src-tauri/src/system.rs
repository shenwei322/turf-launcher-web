use std::{path::Path, process::Command};

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub total_mb: u64,
    pub available_mb: u64,
}

pub fn open_dir(path: &Path) -> Result<(), String> {
    if !path.exists() {
        std::fs::create_dir_all(path)
            .map_err(|error| format!("创建目录失败（{}）：{error}", path.display()))?;
    }

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("explorer");
        command.arg(path);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(path);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(path);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("打开目录失败：{error}"))
}

/// 只放行 http/https，避免把任意协议交给系统 shell。
pub fn open_url(url: &str) -> Result<(), String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只支持 http/https 链接".to_owned());
    }

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", url]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(url);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(url);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("打开链接失败：{error}"))
}

#[cfg(target_os = "windows")]
pub fn memory() -> MemoryInfo {
    #[repr(C)]
    struct StatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut StatusEx) -> i32;
    }

    let mut status = StatusEx {
        length: std::mem::size_of::<StatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };

    if unsafe { GlobalMemoryStatusEx(&mut status) } == 0 {
        return MemoryInfo {
            total_mb: 0,
            available_mb: 0,
        };
    }

    MemoryInfo {
        total_mb: status.total_phys / 1024 / 1024,
        available_mb: status.avail_phys / 1024 / 1024,
    }
}

#[cfg(not(target_os = "windows"))]
pub fn memory() -> MemoryInfo {
    let text = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let read = |key: &str| -> u64 {
        text.lines()
            .find(|line| line.starts_with(key))
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|value| value.parse::<u64>().ok())
            .map(|kb| kb / 1024)
            .unwrap_or(0)
    };

    MemoryInfo {
        total_mb: read("MemTotal:"),
        available_mb: read("MemAvailable:"),
    }
}

/// 「关于」页展示的运行环境快照。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub app_version: String,
    pub build_hash: String,
    pub os_name: String,
    pub os_version: String,
    pub arch: String,
    pub total_mb: u64,
    pub available_mb: u64,
}

pub fn info() -> SystemInfo {
    let (os_name, os_version) = os_label();
    let memory = memory();
    SystemInfo {
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        build_hash: option_env!("GLIMMER_BUILD_HASH")
            .unwrap_or("unknown")
            .to_owned(),
        os_name,
        os_version,
        // 与 Windows 上常见的 `x86_64` 写法对齐，而不是 Rust 的 `x86-64`。
        arch: std::env::consts::ARCH.replace('-', "_"),
        total_mb: memory.total_mb,
        available_mb: memory.available_mb,
    }
}

#[cfg(target_os = "windows")]
fn os_label() -> (String, String) {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    let hive = RegKey::predef(HKEY_LOCAL_MACHINE);
    let Ok(key) =
        hive.open_subkey_with_flags(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", KEY_READ)
    else {
        return ("Windows".to_owned(), String::new());
    };

    let product: String = key.get_value("ProductName").unwrap_or_default();
    let display: String = key.get_value("DisplayVersion").unwrap_or_default();
    let build: u32 = key
        .get_value::<String, _>("CurrentBuild")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);

    // Win11 的 ProductName 仍然报 "Windows 10"，只能靠 build 号纠正。
    let mut name = product.trim().to_owned();
    if build >= 22000 && name.contains("Windows 10") {
        name = name.replace("Windows 10", "Windows 11");
    }
    if name.is_empty() {
        name = "Windows".to_owned();
    }

    let version = match (display.trim().is_empty(), build) {
        (true, 0) => String::new(),
        (true, build) => format!("build {build}"),
        (false, 0) => display.trim().to_owned(),
        (false, build) => format!("{} · build {build}", display.trim()),
    };

    (name, version)
}

#[cfg(not(target_os = "windows"))]
fn os_label() -> (String, String) {
    (std::env::consts::OS.to_owned(), String::new())
}

/// 目标目录所在盘的剩余空间；装资源前用它判断会不会写到磁盘满。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSpace {
    pub total_bytes: u64,
    pub free_bytes: u64,
}

#[cfg(target_os = "windows")]
pub fn disk_space(path: &Path) -> Option<DiskSpace> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            directory: *const u16,
            free_to_caller: *mut u64,
            total_bytes: *mut u64,
            total_free: *mut u64,
        ) -> i32;
    }

    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_to_caller = 0u64;
    let mut total_bytes = 0u64;
    let mut total_free = 0u64;

    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_to_caller,
            &mut total_bytes,
            &mut total_free,
        )
    };
    if ok == 0 || total_bytes == 0 {
        return None;
    }

    Some(DiskSpace {
        total_bytes,
        free_bytes: free_to_caller,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn disk_space(path: &Path) -> Option<DiskSpace> {
    // 非 Windows 不引入新依赖去查 statvfs，交给前端把这项检查标成「未检测」。
    let _ = path;
    None
}
