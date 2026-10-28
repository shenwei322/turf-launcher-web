use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub game_dir: String,
    pub mirror: String,
    pub custom_mirror: String,
    pub auto_mirror: bool,
    pub connections: u32,
    pub verify_files: bool,
    pub java_path: String,
    pub username: String,
    pub memory_mb: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            game_dir: default_game_dir().to_string_lossy().into_owned(),
            mirror: "bmclapi".to_owned(),
            custom_mirror: String::new(),
            auto_mirror: true,
            connections: 32,
            verify_files: false,
            java_path: String::new(),
            username: "Player".to_owned(),
            memory_mb: 4096,
        }
    }
}

impl Settings {
    pub fn sanitized(mut self) -> Self {
        self.connections = self.connections.clamp(1, 128);
        self.memory_mb = self.memory_mb.clamp(512, 32768);
        self.username = self.username.trim().to_owned();
        if self.username.is_empty() {
            self.username = "Player".to_owned();
        }
        if self.game_dir.trim().is_empty() {
            self.game_dir = default_game_dir().to_string_lossy().into_owned();
        }
        self
    }
}

pub fn default_game_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join(".minecraft");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".minecraft");
    }
    PathBuf::from(".minecraft")
}

pub fn config_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("Turf Launcher");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".config").join("turf-launcher");
    }
    PathBuf::from(".")
}

pub fn config_file() -> PathBuf {
    config_dir().join("settings.json")
}

pub fn load() -> Settings {
    fs::read_to_string(config_file())
        .ok()
        .and_then(|text| serde_json::from_str::<Settings>(&text).ok())
        .map(Settings::sanitized)
        .unwrap_or_default()
}

pub fn save(settings: &Settings) -> Result<(), String> {
    fs::create_dir_all(config_dir()).map_err(|error| format!("无法创建配置目录：{error}"))?;
    let text = serde_json::to_string_pretty(settings)
        .map_err(|error| format!("配置序列化失败：{error}"))?;
    fs::write(config_file(), text).map_err(|error| format!("配置写入失败：{error}"))
}
