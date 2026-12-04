use std::{
    fs::File,
    io::{self, Read},
    path::Path,
};

use serde_json::Value;
use sha1::{Digest, Sha1};

pub(crate) struct Placeholders<'a> {
    pub game_dir: &'a Path,
    pub library_dir: &'a Path,
    pub game_version: &'a str,
    pub main_jar: &'a Path,
    pub installer: &'a Path,
}

fn path_str(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn strip_single_quotes(value: &str) -> &str {
    if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
        &value[1..value.len() - 1]
    } else {
        value
    }
}

fn resolve_fixed(name: &str, ph: &Placeholders<'_>) -> Option<String> {
    match name {
        "MINECRAFT_VERSION" => Some(ph.game_version.to_owned()),
        "MINECRAFT_JAR" => Some(path_str(ph.main_jar)),
        "ROOT" => Some(path_str(ph.game_dir)),
        "LIBRARY_DIR" => Some(path_str(ph.library_dir)),
        "INSTALLER" => Some(path_str(ph.installer)),
        "SIDE" => Some("client".to_owned()),
        _ => None,
    }
}

/// 方括号内的内容按 maven 坐标解析成 libraries 下的路径；解析不了则原样返回。
fn resolve_bracketed(inner: &str, library_dir: &Path) -> String {
    let coords = inner.strip_prefix("maven:").unwrap_or(inner);
    match maven_path(coords) {
        Some(rel) => path_str(&library_dir.join(rel)),
        None => format!("[{inner}]"),
    }
}

/// 把字符串里所有 `[坐标]` 片段替换成本地库路径；坐标无法解析的片段原样保留。
fn expand_inline_maven(arg: &str, library_dir: &Path) -> Result<String, String> {
    if !arg.contains('[') {
        return Ok(arg.to_owned());
    }

    let mut out = String::with_capacity(arg.len());
    let mut rest = arg;

    while let Some(start) = rest.find('[') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find(']') else {
            return Err(format!(
                "processor 参数含未闭合的方括号：{}",
                &rest[start..]
            ));
        };
        let inner = &after[..end];
        // 不是坐标的方括号（如普通文本）原样保留，只有看起来像坐标的才尝试解析。
        if inner.contains(':') {
            out.push_str(&resolve_bracketed(inner, library_dir));
        } else {
            out.push('[');
            out.push_str(inner);
            out.push(']');
        }
        rest = &after[end + 1..];
    }

    out.push_str(rest);
    Ok(out)
}

/// `data.*.client` 的取值：先剥单引号，整体是 `[坐标]` 时换成库路径，否则原样。
fn resolve_data_value(value: &str, library_dir: &Path) -> String {
    let value = strip_single_quotes(value);
    match value
        .strip_prefix('[')
        .and_then(|body| body.strip_suffix(']'))
    {
        Some(inner) if inner.contains(':') => resolve_bracketed(inner, library_dir),
        _ => value.to_owned(),
    }
}

/// 把 `args` 里的一项按 `data` 与固定占位符展开成一个或多个参数。
pub(crate) fn expand_arg(
    arg: &str,
    data: &Value,
    ph: &Placeholders<'_>,
) -> Result<Vec<String>, String> {
    let whole = arg
        .strip_prefix('{')
        .and_then(|body| body.strip_suffix('}'))
        .filter(|body| !body.contains('{'));

    if let Some(name) = whole {
        if let Some(value) = resolve_fixed(name, ph) {
            return Ok(vec![value]);
        }
        if let Some(value) = data
            .get(name)
            .and_then(|entry| entry.get("client"))
            .and_then(Value::as_str)
        {
            return Ok(vec![resolve_data_value(value, ph.library_dir)]);
        }
        return Ok(vec![arg.to_owned()]);
    }

    // 整个参数就是 `[坐标]` 时直接展开成路径，末尾不能带分隔符。
    // 内部还有方括号说明是 `[a] [b]` 这种多段串，交给内联替换逐个处理。
    if let Some(inner) = arg
        .strip_prefix('[')
        .and_then(|body| body.strip_suffix(']'))
    {
        if inner.contains(':') && !inner.contains('[') {
            return Ok(vec![resolve_bracketed(inner, ph.library_dir)]);
        }
    }

    Ok(vec![expand_inline_maven(arg, ph.library_dir)?])
}

pub(crate) fn maven_path(name: &str) -> Option<String> {
    let (head, last) = match name.rsplit_once(':') {
        Some((head, last)) => (head, last),
        None => return None,
    };
    // `@zip` / `@txt` 是类型后缀，决定下载文件的扩展名；`@` 后为空属于截断的坐标。
    let (last, suffix) = match last.rsplit_once('@') {
        Some((base, ext)) if !ext.is_empty() => (base, Some(ext)),
        Some(_) => return None,
        None => (last, None),
    };

    let mut parts: Vec<&str> = Vec::with_capacity(5);
    parts.extend(head.split(':'));
    parts.push(last);

    let (group, artifact, version, extension, classifier) = match parts.as_slice() {
        [g, a, v] => (*g, *a, *v, "jar", None),
        // 4 段的尾段就是 classifier，为空说明坐标被截断；5 段形式里空段才是 Forge 表示"无 classifier"的写法。
        [g, a, v, c] if !c.is_empty() => (*g, *a, *v, "jar", Some(*c)),
        [g, a, e, c, v] => (
            *g,
            *a,
            *v,
            if e.is_empty() { "jar" } else { *e },
            if c.is_empty() { None } else { Some(*c) },
        ),
        _ => return None,
    };
    // 类型后缀优先于坐标自带的 extension 段。
    let extension = suffix.unwrap_or(extension);

    if group.is_empty() || artifact.is_empty() || version.is_empty() {
        return None;
    }

    let mut file = format!("{artifact}-{version}");
    if let Some(classifier) = classifier {
        file.push('-');
        file.push_str(classifier);
    }
    file.push('.');
    file.push_str(extension);

    Some(format!(
        "{}/{}/{}/{}",
        group.replace('.', "/"),
        artifact,
        version,
        file
    ))
}

pub(crate) fn runs_on_client(processor: &Value) -> bool {
    let sides = match processor.get("sides").and_then(Value::as_array) {
        Some(sides) if !sides.is_empty() => sides,
        _ => return true,
    };
    sides
        .iter()
        .filter_map(Value::as_str)
        .any(|side| side.to_ascii_lowercase() == "client")
}

fn sha1_of_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// 已完成的 processor 可以直接跳过：任一输出文件存在且 SHA1 与声明一致。
pub(crate) fn outputs_satisfied(processor: &Value, library_dir: &Path) -> bool {
    let outputs = match processor.get("outputs").and_then(Value::as_array) {
        Some(outputs) if !outputs.is_empty() => outputs,
        _ => return false,
    };

    for output in outputs {
        let coords = match output.get("jar").and_then(Value::as_str) {
            Some(coords) => coords,
            None => continue,
        };
        let rel = match maven_path(coords) {
            Some(rel) => rel,
            None => continue,
        };
        let path = library_dir.join(rel);
        if !path.is_file() {
            continue;
        }
        let expected = output
            .get("sha1")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_ascii_lowercase();
        if expected.is_empty() {
            return true;
        }
        match sha1_of_file(&path) {
            Ok(actual) if actual == expected => return true,
            _ => {}
        }
    }

    false
}

pub(crate) fn classpath_for(
    processor: &Value,
    library_dir: &Path,
) -> Result<(String, Vec<String>), String> {
    let jar = processor
        .get("jar")
        .and_then(Value::as_str)
        .and_then(maven_path)
        .ok_or_else(|| "processor 缺少有效的 jar 坐标".to_owned())?;
    let jar = path_str(&library_dir.join(jar));

    let classpath = match processor.get("classpath").and_then(Value::as_array) {
        Some(entries) => entries,
        None => return Ok((jar, Vec::new())),
    };

    let mut paths = Vec::with_capacity(classpath.len());
    for entry in classpath {
        let coords = entry
            .as_str()
            .ok_or_else(|| format!("processor classpath 含非字符串项：{entry}"))?;
        let rel = maven_path(coords)
            .ok_or_else(|| format!("processor classpath 含无效坐标：{coords}"))?;
        paths.push(path_str(&library_dir.join(rel)));
    }

    Ok((jar, paths))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn placeholders() -> Placeholders<'static> {
        Placeholders {
            game_dir: Path::new("C:/mc"),
            library_dir: Path::new("C:/mc/libraries"),
            game_version: "1.20.1",
            main_jar: Path::new("C:/mc/versions/1.20.1/1.20.1.jar"),
            installer: Path::new("C:/dl/installer.jar"),
        }
    }

    #[test]
    fn expand_fixed_placeholders() {
        let ph = placeholders();
        let data = json!({});
        assert_eq!(
            expand_arg("{MINECRAFT_JAR}", &data, &ph).unwrap(),
            vec!["C:/mc/versions/1.20.1/1.20.1.jar".to_owned()]
        );
        assert_eq!(
            expand_arg("{SIDE}", &data, &ph).unwrap(),
            vec!["client".to_owned()]
        );
        assert_eq!(
            expand_arg("{ROOT}", &data, &ph).unwrap(),
            vec![path_str(ph.game_dir)]
        );
        assert_eq!(
            expand_arg("{MINECRAFT_VERSION}", &data, &ph).unwrap(),
            vec!["1.20.1"]
        );
    }

    #[test]
    fn expand_data_placeholder() {
        let ph = placeholders();
        let data = json!({ "BINPATCH": { "client": "C:/some/path/client.lzma" } });
        assert_eq!(
            expand_arg("{BINPATCH}", &data, &ph).unwrap(),
            vec!["C:/some/path/client.lzma".to_owned()]
        );
    }

    #[test]
    fn expand_strips_single_quotes() {
        let ph = placeholders();
        let data = json!({ "PATCHED": { "client": "'C:/out/output.jar'" } });
        assert_eq!(
            expand_arg("{PATCHED}", &data, &ph).unwrap(),
            vec!["C:/out/output.jar".to_owned()]
        );
    }

    #[test]
    fn expand_unknown_placeholder_kept_verbatim() {
        let ph = placeholders();
        let data = json!({});
        assert_eq!(
            expand_arg("{X}", &data, &ph).unwrap(),
            vec!["{X}".to_owned()]
        );
    }

    #[test]
    fn expand_inline_maven_in_middle() {
        let ph = placeholders();
        let data = json!({});
        let arg = "prefix [maven:g:a:1] suffix";
        let out = expand_arg(arg, &data, &ph).unwrap();
        assert_eq!(out.len(), 1);
        let expected = format!(
            "prefix {} suffix",
            path_str(&ph.library_dir.join("g/a/1/a-1.jar"))
        );
        assert_eq!(out[0], expected);
    }

    #[test]
    fn expand_inline_maven_keeps_unresolvable_coordinate() {
        let ph = placeholders();
        let data = json!({});
        let arg = "[maven:g:a:1] [maven:bogus] [maven:g:b:2]";
        let out = expand_arg(arg, &data, &ph).unwrap();
        let expected = format!(
            "{} [maven:bogus] {}",
            path_str(&ph.library_dir.join("g/a/1/a-1.jar")),
            path_str(&ph.library_dir.join("g/b/2/b-2.jar"))
        );
        assert_eq!(out, vec![expected]);
    }

    #[test]
    fn expand_inline_maven_keeps_brackets_without_colon() {
        let ph = placeholders();
        let data = json!({});
        let out = expand_arg("--flag [not a coordinate]", &data, &ph).unwrap();
        assert_eq!(out, vec!["--flag [not a coordinate]".to_owned()]);
    }

    #[test]
    fn expand_inline_maven_rejects_unclosed_tag() {
        let ph = placeholders();
        let data = json!({});
        let err = expand_arg("[g:a:1", &data, &ph).unwrap_err();
        assert!(err.contains("未闭合"), "{err}");
    }

    // 以下用例取自真实 Forge 1.20.1-47.4.0 installer 的 install_profile.json。
    #[test]
    fn expand_data_value_resolves_bare_bracketed_coordinate() {
        let ph = placeholders();
        let data = json!({
            "MAPPINGS": { "client": "[de.oceanlabs.mcp:mcp_config:1.20.1-20230612.114412:mappings@txt]" }
        });
        let out = expand_arg("{MAPPINGS}", &data, &ph).unwrap();
        let expected = path_str(&ph.library_dir.join(
            "de/oceanlabs/mcp/mcp_config/1.20.1-20230612.114412/mcp_config-1.20.1-20230612.114412-mappings.txt"
        ));
        assert_eq!(out, vec![expected]);
    }

    #[test]
    fn expand_whole_arg_resolves_bare_bracketed_coordinate() {
        let ph = placeholders();
        let data = json!({});
        let arg = "[de.oceanlabs.mcp:mcp_config:1.20.1-20230612.114412@zip]";
        let out = expand_arg(arg, &data, &ph).unwrap();
        let expected = path_str(&ph.library_dir.join(
            "de/oceanlabs/mcp/mcp_config/1.20.1-20230612.114412/mcp_config-1.20.1-20230612.114412.zip"
        ));
        assert_eq!(out, vec![expected]);
    }

    #[test]
    fn expand_data_value_keeps_path_and_strips_quotes() {
        let ph = placeholders();
        let data = json!({
            "BINPATCH": { "client": "/data/client.lzma" },
            "PATCHED_SHA": { "client": "'b268fd6fb2c4829a72e8d0d6c75b7fefbec8479c'" }
        });
        assert_eq!(
            expand_arg("{BINPATCH}", &data, &ph).unwrap(),
            vec!["/data/client.lzma".to_owned()]
        );
        assert_eq!(
            expand_arg("{PATCHED_SHA}", &data, &ph).unwrap(),
            vec!["b268fd6fb2c4829a72e8d0d6c75b7fefbec8479c".to_owned()]
        );
    }

    #[test]
    fn maven_path_three_parts() {
        assert_eq!(
            maven_path("net.minecraftforge:binarypatcher:1.0.12").as_deref(),
            Some("net/minecraftforge/binarypatcher/1.0.12/binarypatcher-1.0.12.jar")
        );
    }

    #[test]
    fn maven_path_four_parts() {
        assert_eq!(
            maven_path("net.minecraftforge:ForgeAutoRenamingTool:0.1.22:all").as_deref(),
            Some("net/minecraftforge/ForgeAutoRenamingTool/0.1.22/ForgeAutoRenamingTool-0.1.22-all.jar")
        );
    }

    #[test]
    fn maven_path_five_parts() {
        assert_eq!(
            maven_path("net.minecraftforge:forge:1.20.1-47.4.0:client").as_deref(),
            Some("net/minecraftforge/forge/1.20.1-47.4.0/forge-1.20.1-47.4.0-client.jar")
        );
        assert_eq!(
            maven_path("g:a:jar:shaded:1.0").as_deref(),
            Some("g/a/1.0/a-1.0-shaded.jar")
        );
        assert_eq!(
            maven_path("g:a:zip::1.0").as_deref(),
            Some("g/a/1.0/a-1.0.zip")
        );
        assert_eq!(
            maven_path("g:a::sources:1.0").as_deref(),
            Some("g/a/1.0/a-1.0-sources.jar")
        );
    }

    #[test]
    fn maven_path_strips_type_suffix() {
        assert_eq!(
            maven_path("foo:bar:1.0@jar").as_deref(),
            Some("foo/bar/1.0/bar-1.0.jar")
        );
        assert_eq!(
            maven_path("g:a:1.0:all@jar").as_deref(),
            Some("g/a/1.0/a-1.0-all.jar")
        );
    }

    #[test]
    fn maven_path_rejects_invalid() {
        assert_eq!(maven_path("no-colon"), None);
        assert_eq!(maven_path("g:a"), None);
        // 5 段是 Forge 的合法形式（group:artifact:extension:classifier:version），6 段才越界。
        assert_eq!(maven_path("g:a:1:extra:more:waytoo"), None);
        assert_eq!(maven_path(":a:1"), None);
        assert_eq!(maven_path("g::1"), None);
        assert_eq!(maven_path("g:a:"), None);
        assert_eq!(maven_path("g:a:1:"), None);
        assert_eq!(maven_path("g:a:1.0@"), None);
    }

    #[test]
    fn runs_on_client_rules() {
        assert!(runs_on_client(&json!({})));
        assert!(runs_on_client(&json!({ "sides": [] })));
        assert!(runs_on_client(&json!({ "sides": "client" })));
        assert!(runs_on_client(&json!({ "sides": ["client"] })));
        assert!(runs_on_client(&json!({ "sides": ["CLIENT"] })));
        assert!(runs_on_client(&json!({ "sides": ["server", "Client"] })));
        assert!(!runs_on_client(&json!({ "sides": ["server"] })));
        assert!(!runs_on_client(&json!({ "sides": [1, 2] })));
    }

    #[test]
    fn classpath_for_ok() {
        let lib = Path::new("C:/mc/libraries");
        let processor = json!({
            "jar": "net.minecraftforge:binarypatcher:1.0.12",
            "classpath": ["net.minecraftforge:ForgeAutoRenamingTool:0.1.22:all", "g:a:1"]
        });
        let (jar, cp) = classpath_for(&processor, lib).unwrap();
        assert_eq!(
            jar,
            path_str(&lib.join("net/minecraftforge/binarypatcher/1.0.12/binarypatcher-1.0.12.jar"))
        );
        assert_eq!(cp.len(), 2);
        assert_eq!(cp[1], path_str(&lib.join("g/a/1/a-1.jar")));
    }

    #[test]
    fn classpath_for_without_classpath() {
        let lib = Path::new("C:/mc/libraries");
        let (jar, cp) = classpath_for(&json!({ "jar": "g:a:1" }), lib).unwrap();
        assert_eq!(jar, path_str(&lib.join("g/a/1/a-1.jar")));
        assert!(cp.is_empty());
    }

    #[test]
    fn classpath_for_missing_jar_is_err() {
        let lib = Path::new("C:/mc/libraries");
        assert!(classpath_for(&json!({ "classpath": [] }), lib).is_err());
        assert!(classpath_for(&json!({ "jar": "bogus" }), lib).is_err());
    }

    #[test]
    fn classpath_for_invalid_entry_is_err() {
        let lib = Path::new("C:/mc/libraries");
        let processor = json!({ "jar": "g:a:1", "classpath": ["bogus"] });
        let err = classpath_for(&processor, lib).unwrap_err();
        assert!(err.contains("bogus"), "{err}");
        let processor = json!({ "jar": "g:a:1", "classpath": [42] });
        assert!(classpath_for(&processor, lib).is_err());
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("turf-processors-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_output(dir: &Path, rel: &str, content: &str) -> std::path::PathBuf {
        let path = dir.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path
    }

    fn sha1_text(content: &str) -> String {
        let mut hasher = Sha1::new();
        hasher.update(content.as_bytes());
        format!("{:x}", hasher.finalize())
    }

    #[test]
    fn outputs_satisfied_false_when_missing() {
        let dir = temp_dir("missing");
        let processor = json!({ "outputs": [{ "jar": "g:a:1", "sha1": "x" }] });
        assert!(!outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_true_when_sha1_matches() {
        let dir = temp_dir("match");
        write_output(&dir, "g/a/1/a-1.jar", "hello");
        let processor = json!({ "outputs": [{ "jar": "g:a:1", "sha1": sha1_text("hello") }] });
        assert!(outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_true_when_sha1_uppercase() {
        let dir = temp_dir("upper");
        write_output(&dir, "g/a/1/a-1.jar", "hello");
        let processor =
            json!({ "outputs": [{ "jar": "g:a:1", "sha1": sha1_text("hello").to_uppercase() }] });
        assert!(outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_true_without_sha1() {
        let dir = temp_dir("nosha");
        write_output(&dir, "g/a/1/a-1.jar", "anything");
        let processor = json!({ "outputs": [{ "jar": "g:a:1" }] });
        assert!(outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_false_when_sha1_mismatch() {
        let dir = temp_dir("mismatch");
        write_output(&dir, "g/a/1/a-1.jar", "hello");
        let processor = json!({ "outputs": [{ "jar": "g:a:1", "sha1": sha1_text("other") }] });
        assert!(!outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_false_without_outputs() {
        let dir = temp_dir("nooutputs");
        assert!(!outputs_satisfied(&json!({}), &dir));
        assert!(!outputs_satisfied(&json!({ "outputs": [] }), &dir));
        assert!(!outputs_satisfied(&json!({ "outputs": "x" }), &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_any_output_counts() {
        let dir = temp_dir("any");
        write_output(&dir, "g/b/2/b-2.jar", "hello");
        let processor = json!({
            "outputs": [
                { "jar": "g:a:1", "sha1": "x" },
                { "jar": "g:b:2", "sha1": sha1_text("hello") }
            ]
        });
        assert!(outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn outputs_satisfied_skips_bad_entries() {
        let dir = temp_dir("badentry");
        let processor = json!({ "outputs": [{ "jar": "bogus" }, { "jar": 42 }] });
        assert!(!outputs_satisfied(&processor, &dir));
        fs::remove_dir_all(&dir).unwrap();
    }
}
