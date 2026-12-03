//! 实例的存储态：版本 JSON 与它的继承链。
//!
//! 这里只回答"磁盘上有什么"——合并后的版本 JSON、客户端 jar 指向哪个版本、
//! 实例是否隔离、目录在哪。启动期要施加的东西（Java 要求、隔离后的 gameDir、
//! 模块化判定）在 `patch` 里，二者不混在一个对象里。

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde_json::Value;

#[derive(Debug, Clone)]
pub struct InstanceManifest {
    pub dir: PathBuf,
    /// 已按 `inheritsFrom` 合并的版本 JSON。
    pub json: Value,
    /// 客户端 jar 所在的版本目录名（加载器版本通常指向原版）。
    pub jar_id: String,
}

pub fn read(game_dir: &Path, version_id: &str) -> Result<InstanceManifest, String> {
    let dir = game_dir.join("versions").join(version_id);
    let (json, jar_id) = resolve(game_dir, version_id, 0)?;
    Ok(InstanceManifest { dir, json, jar_id })
}

fn resolve(game_dir: &Path, version_id: &str, depth: usize) -> Result<(Value, String), String> {
    if depth > 8 {
        return Err("版本继承层级过深".to_owned());
    }
    let dir = game_dir.join("versions").join(version_id);
    let path = dir.join(format!("{version_id}.json"));
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("读取版本 JSON 失败（{version_id}）：{error}"))?;
    let json: Value = serde_json::from_str(&text)
        .map_err(|error| format!("版本 JSON 解析失败（{version_id}）：{error}"))?;

    let Some(parent) = json.get("inheritsFrom").and_then(Value::as_str) else {
        return Ok((json, version_id.to_owned()));
    };
    let (parent_json, parent_jar) = resolve(game_dir, parent, depth + 1)?;
    let parent_has_jar = game_dir
        .join("versions")
        .join(&parent_jar)
        .join(format!("{parent_jar}.jar"))
        .is_file();
    let jar_id = if parent_has_jar {
        parent_jar
    } else {
        version_id.to_owned()
    };
    Ok((merge_version(parent_json, json), jar_id))
}

/// 同 group:artifact:classifier 视为同一依赖，版本不同时由子版本覆盖。
/// 带 classifier 的条目（如 Forge 的 `:universal`）与无 classifier 的条目互不替换。
fn library_key(name: &str) -> String {
    let mut parts = name.split(':');
    let group = parts.next().unwrap_or_default();
    let artifact = parts.next().unwrap_or_default();
    let classifier = parts.nth(1).unwrap_or_default();
    if classifier.is_empty() {
        format!("{group}:{artifact}")
    } else {
        format!("{group}:{artifact}:{classifier}")
    }
}

pub(crate) fn merge_version(mut parent: Value, child: Value) -> Value {
    let Some(child_object) = child.as_object() else {
        return parent;
    };

    for (key, value) in child_object {
        match key.as_str() {
            "libraries" => {
                let mut merged = parent
                    .get("libraries")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if let Some(list) = value.as_array() {
                    for library in list {
                        let name = library
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if let Some(index) = merged.iter().position(|item| {
                            item.get("name").and_then(Value::as_str).map(library_key)
                                == Some(library_key(name))
                        }) {
                            merged[index] = library.clone();
                        } else {
                            merged.push(library.clone());
                        }
                    }
                }
                parent["libraries"] = Value::Array(merged);
            }
            "arguments" => {
                // serde_json 的 Index 只认字面 key，写 `parent["arguments/game"]` 会生成一个
                // 名字带斜杠的顶层字段，jvm 与 game 参数整组丢失，加载器拿不到 libraryDirectory。
                if !parent
                    .get("arguments")
                    .map(Value::is_object)
                    .unwrap_or(false)
                {
                    parent["arguments"] = Value::Object(serde_json::Map::new());
                }
                for field in ["game", "jvm"] {
                    let mut merged = parent
                        .pointer(&format!("/arguments/{field}"))
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    if let Some(list) = value.get(field).and_then(Value::as_array) {
                        merged.extend(list.iter().cloned());
                    }
                    if let Some(object) = parent.get_mut("arguments").and_then(Value::as_object_mut)
                    {
                        object.insert(field.to_owned(), Value::Array(merged));
                    }
                }
            }
            _ => {
                parent[key] = value.clone();
            }
        }
    }

    parent
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_keeps_loader_arguments_nested() {
        let parent = serde_json::json!({
            "id": "26.3",
            "arguments": { "game": ["--username", "${auth_player_name}"], "jvm": ["-Xmx2G"] }
        });
        let child = serde_json::json!({
            "id": "neoforge-26.3.0.100",
            "arguments": {
                "game": ["--fml.mcVersion", "26.3"],
                "jvm": ["-DlibraryDirectory=${library_directory}"]
            }
        });

        let merged = merge_version(parent, child);
        assert!(merged.get("arguments/game").is_none());
        assert!(merged.get("arguments/jvm").is_none());

        let game = merged
            .pointer("/arguments/game")
            .and_then(Value::as_array)
            .expect("game");
        assert!(game.iter().any(|item| item == "--fml.mcVersion"));
        let jvm = merged
            .pointer("/arguments/jvm")
            .and_then(Value::as_array)
            .expect("jvm");
        assert!(jvm
            .iter()
            .any(|item| item == "-DlibraryDirectory=${library_directory}"));
        assert!(jvm.iter().any(|item| item == "-Xmx2G"));
    }

    #[test]
    fn merge_overrides_library_by_name_and_keeps_others() {
        let parent = serde_json::json!({
            "libraries": [
                { "name": "a:a:1" },
                { "name": "a:a:1:natives-windows" },
                { "name": "b:b:1" }
            ]
        });
        let child = serde_json::json!({
            "libraries": [{ "name": "a:a:2" }]
        });

        let merged = merge_version(parent, child);
        let libraries = merged
            .get("libraries")
            .and_then(Value::as_array)
            .expect("libs");
        assert_eq!(
            libraries.len(),
            3,
            "同 group:artifact 覆盖，classifier 不合并"
        );
        assert_eq!(
            libraries[0].get("name").and_then(Value::as_str),
            Some("a:a:2")
        );
        assert_eq!(
            libraries[1].get("name").and_then(Value::as_str),
            Some("a:a:1:natives-windows")
        );
        assert_eq!(
            libraries[2].get("name").and_then(Value::as_str),
            Some("b:b:1")
        );
    }
}
