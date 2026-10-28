# 文档索引

最后更新：2026-10-27

## 规则

规则不在 `docs/` 维护，入口是仓库根目录：

- [`AGENTS.md`](../AGENTS.md) — AI 代理唯一入口
- [`rules/README.md`](../rules/README.md) — 规则索引与优先级
- [`skills/turf-ui/SKILL.md`](../skills/turf-ui/SKILL.md) — UI 操作手册

## 决策记录

- [ADR-001：治理规则体系（从 Qomicex.Tauri 适配）](decisions/ADR-001-治理规则体系.md) — 建立 `rules/`、`skills/`、`docs/` 三层结构，并裁剪为 turf 实际栈
- [ADR-002：下载与启动接入真实实现](decisions/ADR-002-下载与启动真实实现.md) — Rust 下载引擎、镜像与回退规则、进度事件、Java 扫描与启动参数

## 结构与约定

```text
docs/
  README.md              本索引
  decisions/
    ADR-NNN-<slug>.md    架构与规则决策，编号三位，不复用
```

- 新增文档先在本文件登记，再建文件；不建空目录。
- ADR 必备章节：背景、决策、后果（含负面影响）、备选方案、验证方式；状态写在标题下一行。
- 文档与代码同批更新；不描述未实现的能力。
- 引用代码用路径，不整段复制。

## 待办

- [ ] 统一 `index.html` 的 `color-scheme: dark` 与 `index.css` 的 `light`
- [ ] 决定 `tauri.conf.json` 的 `beforeDevCommand` 是否改为 `npm run dev`，避免手动双终端
- [ ] `Sidebar.tsx` 第 3 行的 import 合并行拆开（改到该文件时顺带处理）
- [ ] 支持 `inheritsFrom` 版本（Forge / Fabric 元数据合并）
- [ ] 下载页按已安装游戏版本过滤 Modrinth 资源
