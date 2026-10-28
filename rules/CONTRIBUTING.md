# 贡献指南（Turf Launcher）

适用于改动代码、样式、文档、窗口配置的一切提交。开发细节见 `AGENTS.md`，前端规则见 `FRONTEND.md`，桌面壳规则见 `TAURI.md`。

## 最关键规则：你必须理解你的代码

如果你讲不清（不借助 AI 时）改动的内容、边界条件，以及它如何影响界面和窗口行为，就不要提交。

可以用 AI 写代码，也可以用 AI 追问代码库来建立理解。  
禁止提交讲不清的 agent 生成内容。  
必须阅读并遵守 `AI_POLICY.md`。

## AI 使用

- 交付说明必须披露 AI 使用情况，模板见 `AI_POLICY.md`。
- AI 生成的样式、动效、窗口代码同样按本文件验证，不因来源降低标准。

## Issue 与改动来源

- 当前仓库没有公开 issue 流程。改动来源可以是任务说明、`docs/decisions/` 中的 ADR、或明确的现场问题。
- 没有来源的"顺手优化"不做；需要做时先补一条 ADR 或 TODO（带引用）。
- 设计讨论不写在代码注释里；结论沉淀到 `docs/decisions/`。

## 提交信息

首次 `git init` 后适用 Conventional Commits：

```text
<type>(<scope>): <summary>

<位置与行为差异>

<根因>

<方案>

<验证>

<风险>

<引用>
```

- type：`feat` `fix` `build` `chore` `ci` `docs` `perf` `refactor` `revert` `style` `test`
- scope 用目录或组件名：`sidebar` `select` `home` `settings` `titlebar` `tauri` `docs` `rules`
- summary：祈使句、小写、无句号、不超过 60 字
- 正文写这次改了什么：涉及文件、行为前后差异、必须同行的改动（样式、capability、文档）
- 验证写实际命令与结果，不写"应该没问题"，不写 AI 自述（"经分析""我检查了"）
- 一个提交一件事；样式重排、文档更新、依赖升级各自独立
- `BREAKING CHANGE:` 放 footer，或 type/scope 后加 `!`（窗口标识、公开配置、数据格式变更属于破坏性变更）

示例（格式演示，不对应实际提交）：

```text
fix(select): 顶部弹出的菜单在窄窗口下超出可视区

Select 只按 placement 计算菜单方向，窗口宽度低于 900px 时
右对齐菜单横向溢出。现按触发器与视口距离回退方向，并保留
transform-origin，避免动画起点跳动。

验证：npm run lint；npm run build；浏览器 900x620 下展开顶部菜单。

Refs: 无（现场修复，无关联 issue）
```

## 注释

默认不写。只有以下情况写：

- 非显然的业务约束（如版本列表为何以 `id:loader` 作为 key）。
- 外部接口或上游数据的坑。
- 兼容性、安全性、性能陷阱（如 DWM 属性编号、GSAP 首帧闪烁、CSP 限制）。
- 为什么不采用更直观的写法。

禁止：

- `// 修法一：...`、`// 方案二：...`
- 变更日志式注释、评审记录、PR 讨论、AI 对话残留
- 解释显而易见的事

TODO 必须带引用：

```ts
// TODO(docs/decisions/ADR-003): 接入真实下载源后移除假数据分支
```

## 验证

提交前必须实际运行：

```bash
npm run lint
npm run build
```

改动 `src-tauri/` 时追加：

```bash
cd src-tauri
cargo fmt --check
cargo check
```

改动窗口行为后，还要在真实窗口里验证：`npm run tauri -- dev`。仅浏览器预览覆盖不到窗口 API、拖拽区、DWM 圆角。

不得声称运行过未运行的命令。工具链缺失时写明"未运行，原因：<缺失项>"。

## 审查清单

- 说明是否像过程叙事或 PR 复盘？是则重写为事实。
- 注释是否在解释显而易见的事？是则删除。
- 是否声称验证通过但没有命令与结果？是则补跑或标注未运行。
- 是否使用 AI 但未披露？是则补充。
- 是否包含无关重构、格式化、重命名、批量 import 改动？是则拆分或撤回。
- 是否新增硬编码色值、非 `var()` 主题色、第二套图标库？是则改回。
- 是否扩大 Tauri capability 或放宽 CSP 而未说明？是则停下。
- 是否把 `src/data.ts` 的假数据描述成已接入能力？是则改文案。

## 结语

本仓库用 AI 提高效率，规则针对的是低质量提交，不是 AI 本身。原型也需要能被人接手：能解释、能复现、能回滚，比"先跑起来"更重要。
