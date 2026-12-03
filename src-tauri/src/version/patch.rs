//! 启动期补丁：在存储态之上施加隔离、Java 要求与模块化判定。
//!
//! 补丁不写盘，只把"这次启动要用什么"算出来，交给参数拼装与进程创建。

use std::path::PathBuf;

use serde_json::Value;

use super::manifest;
use crate::{java, settings::Settings};

#[derive(Debug, Clone)]
pub struct LaunchPatch {
    pub version_id: String,
    pub game_dir: PathBuf,
    pub version_dir: PathBuf,
    /// 施加隔离后的实际 gameDir：隔离实例指到 `versions/<id>`，否则是全局目录。
    pub game_root: PathBuf,
    pub jar_id: String,
    pub json: Value,
    pub required_java: u32,
    /// 加载器用 `-p` / `--module-path` 时，classpath 不能再挂原版 jar。
    pub modular: bool,
    /// 全局预设叠加实例覆盖后的只读视图，启动链路只读它。
    pub settings: Settings,
}

pub fn build(settings: &Settings, version_id: &str) -> Result<LaunchPatch, String> {
    let game_dir = PathBuf::from(&settings.game_dir);
    let manifest = manifest::read(&game_dir, version_id)?;
    let version_dir = manifest.dir.clone();
    if !version_dir.join(format!("{version_id}.json")).is_file() {
        return Err(format!(
            "找不到版本文件：{}",
            version_dir.join(format!("{version_id}.json")).display()
        ));
    }
    let game_root =
        crate::instance::game_root(&game_dir, version_id).unwrap_or_else(|| game_dir.clone());
    let effective = settings.effective(&crate::instance::override_of(&game_dir, version_id));

    Ok(LaunchPatch {
        version_id: version_id.to_owned(),
        required_java: java::required_major(&manifest.json, version_id),
        modular: is_modular(&manifest.json),
        game_dir,
        version_dir,
        game_root,
        jar_id: manifest.jar_id,
        json: manifest.json,
        settings: effective,
    })
}

fn is_modular(json: &Value) -> bool {
    json.pointer("/arguments/jvm")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .any(|text| text == "-p" || text == "--module-path")
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_module_path_arguments() {
        let modular = serde_json::json!({
            "arguments": { "jvm": ["-p", "ALL-MODULE-PATH"] }
        });
        assert!(is_modular(&modular));

        let classic = serde_json::json!({
            "arguments": { "jvm": ["-cp", "a.jar"] }
        });
        assert!(!is_modular(&classic));
        assert!(!is_modular(&serde_json::json!({})));
    }
}
