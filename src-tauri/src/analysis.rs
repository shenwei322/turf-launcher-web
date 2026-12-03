//! 日志诊断：把常见崩溃特征映射成可执行的排查建议。
//!
//! 只做本地规则匹配，不依赖外部服务；读取顺序为实例日志，再回退到最新的崩溃报告。

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogIssue {
    pub severity: String,
    pub title: String,
    pub detail: String,
    pub suggestion: String,
    pub line: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogAnalysis {
    pub source: String,
    pub scanned: usize,
    pub issues: Vec<LogIssue>,
}

struct Rule {
    pattern: &'static str,
    severity: &'static str,
    title: &'static str,
    suggestion: &'static str,
}

const RULES: &[Rule] = &[
    Rule {
        pattern: "client-intermediary.jar.tmp can't be written",
        severity: "error",
        title: "Fabric 重映射缓存无法写入",
        suggestion: "Java 21 的 ZIP 文件系统以只读方式打开临时 jar。用 Java 17 启动一次该实例完成 remap，生成 .fabric/remappedJars/*/client-intermediary.jar 后再切回 Java 21 启动。",
    },
    Rule {
        pattern: "error remapping game jars",
        severity: "error",
        title: "Fabric 重映射失败",
        suggestion: "先用 Java 17 启动一次该实例预热 remap 缓存；缓存生成后 Java 21 会跳过重映射。也可删除 .fabric 后重试。",
    },
    Rule {
        pattern: "accessdeniedexception",
        severity: "error",
        title: "文件写入被拒绝",
        suggestion: "检查目标目录权限与安全软件拦截；必要时把游戏目录与启动器加入信任区。",
    },
    Rule {
        pattern: "unsupportedclassversionerror",
        severity: "error",
        title: "Java 版本过低",
        suggestion: "在实例设置中换用满足要求的 Java：1.20.5 及以上用 Java 21，1.18–1.20.4 用 Java 17。",
    },
    Rule {
        pattern: "outofmemoryerror",
        severity: "error",
        title: "内存不足",
        suggestion: "在实例设置里调高内存上限，并关闭其他占用内存的程序。",
    },
    Rule {
        pattern: "java heap space",
        severity: "error",
        title: "内存不足",
        suggestion: "在实例设置里调高内存上限，并关闭其他占用内存的程序。",
    },
    Rule {
        pattern: "mixin apply failed",
        severity: "error",
        title: "Mixin 注入失败",
        suggestion: "常见于 mod 冲突或版本不匹配；用二分法禁用 mod，确认前置版本与游戏版本一致。",
    },
    Rule {
        pattern: "mixintransformererror",
        severity: "error",
        title: "Mixin 注入失败",
        suggestion: "常见于 mod 冲突或版本不匹配；用二分法禁用 mod，确认前置版本与游戏版本一致。",
    },
    Rule {
        pattern: "duplicatemodsfoundexception",
        severity: "error",
        title: "重复安装 Mod",
        suggestion: "在 mods 目录删除重复文件，只保留一个版本。",
    },
    Rule {
        pattern: "missing or unsupported mandatory dependencies",
        severity: "error",
        title: "缺少前置 Mod",
        suggestion: "按提示补齐前置（如 Fabric API），并确认前置支持当前游戏版本。",
    },
    Rule {
        pattern: "noclassdeffounderror",
        severity: "error",
        title: "类或依赖缺失",
        suggestion: "检查 mod 是否完整、是否缺少前置；删除损坏的 jar 后重试。",
    },
    Rule {
        pattern: "classnotfoundexception",
        severity: "error",
        title: "类或依赖缺失",
        suggestion: "检查 mod 是否完整、是否缺少前置；删除损坏的 jar 后重试。",
    },
    Rule {
        pattern: "could not find or load main class",
        severity: "error",
        title: "启动主类缺失",
        suggestion: "版本文件或依赖库不完整；回到实例管理执行「检查资源完整性」。",
    },
    Rule {
        pattern: "glfw error",
        severity: "warn",
        title: "图形初始化失败",
        suggestion: "更新显卡驱动，确认系统与驱动支持 OpenGL。",
    },
    Rule {
        pattern: "failed to create window",
        severity: "warn",
        title: "窗口创建失败",
        suggestion: "更新显卡驱动；远程桌面或虚拟机环境可能缺少 OpenGL 支持。",
    },
    Rule {
        pattern: "unknownhostexception",
        severity: "warn",
        title: "网络连接失败",
        suggestion: "检查网络或代理设置，确认域名可访问后重试。",
    },
    Rule {
        pattern: "connectexception",
        severity: "warn",
        title: "网络连接失败",
        suggestion: "检查网络或代理设置，确认目标服务可访问后重试。",
    },
    Rule {
        pattern: "sslexception",
        severity: "warn",
        title: "TLS 握手失败",
        suggestion: "检查系统时间与代理证书；关闭会拦截 HTTPS 的代理后重试。",
    },
    Rule {
        pattern: "http 403",
        severity: "warn",
        title: "下载请求被拒绝",
        suggestion: "换一个下载源，或确认资源没有限制第三方分发。",
    },
    Rule {
        pattern: "http 404",
        severity: "warn",
        title: "资源不存在",
        suggestion: "确认版本文件没有下架；换一个版本或下载源重试。",
    },
];

pub fn analyze(game_dir: &Path, version_id: &str) -> Result<LogAnalysis, String> {
    let root =
        crate::instance::game_root(game_dir, version_id).unwrap_or_else(|| game_dir.to_path_buf());
    let Some((path, source)) = pick_log(&root) else {
        return Err("没有找到可分析的日志".to_owned());
    };
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("读取日志失败（{}）：{error}", path.display()))?;
    let lines: Vec<&str> = text.lines().collect();
    // 只扫描最近 5000 行，避免超长日志拖慢分析。
    let start = lines.len().saturating_sub(5000);
    let mut seen = HashSet::new();
    let mut issues = Vec::new();
    for (offset, line) in lines[start..].iter().enumerate() {
        let lower = line.to_lowercase();
        for rule in RULES {
            if !lower.contains(rule.pattern) {
                continue;
            }
            if !seen.insert(rule.title) {
                break;
            }
            issues.push(LogIssue {
                severity: rule.severity.to_owned(),
                title: rule.title.to_owned(),
                detail: truncate(line.trim(), 300),
                suggestion: rule.suggestion.to_owned(),
                line: start + offset + 1,
            });
            break;
        }
        if issues.len() >= 20 {
            break;
        }
    }
    Ok(LogAnalysis {
        source,
        scanned: lines.len() - start,
        issues,
    })
}

fn pick_log(root: &Path) -> Option<(PathBuf, String)> {
    let logs = root.join("logs");
    let mut candidates: Vec<PathBuf> = ["turf-launcher.log", "latest.log"]
        .iter()
        .map(|name| logs.join(name))
        .filter(|path| path.is_file())
        .collect();
    if let Ok(entries) = fs::read_dir(root.join("crash-reports")) {
        candidates.extend(entries.flatten().map(|entry| entry.path()).filter(|path| {
            path.extension()
                .map(|value| value.eq_ignore_ascii_case("txt"))
                .unwrap_or(false)
        }));
    }
    candidates
        .into_iter()
        .max_by_key(|path| {
            fs::metadata(path)
                .ok()
                .and_then(|meta| meta.modified().ok())
        })
        .map(|path| {
            let source = path
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_else(|| "日志".to_owned());
            (path, source)
        })
}

fn truncate(text: &str, limit: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= limit {
        return text.to_owned();
    }
    chars[..limit].iter().collect()
}
