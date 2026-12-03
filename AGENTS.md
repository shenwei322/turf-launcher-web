# AGENTS.md

本文件是 AI 代理在 turf-launcher-web 工作的**唯一入口**。所有 AI 工具（Cursor、Claude Code、Copilot、opencode、Codex 等）必须遵守本文件及下列文件：

- [`rules/AI_CONSTITUTION.md`](rules/AI_CONSTITUTION.md) — 硬规则
- [`rules/AI_POLICY.md`](rules/AI_POLICY.md) — AI 使用与披露
- [`rules/CONTRIBUTING.md`](rules/CONTRIBUTING.md) — 提交、注释、验证、审查
- [`rules/FRONTEND.md`](rules/FRONTEND.md) — React / TS / 样式 / 动效
- [`rules/TAURI.md`](rules/TAURI.md) — 窗口、权限、CSP、Rust
- [`rules/DOCS.md`](rules/DOCS.md) — 文档与 ADR
- [`skills/turf-ui/SKILL.md`](skills/turf-ui/SKILL.md) — 做 UI 任务的操作手册

冲突时优先级：`AI_CONSTITUTION.md` > `AI_POLICY.md` > `CONTRIBUTING.md` > `FRONTEND.md` / `TAURI.md` / `DOCS.md` > 本文件 > `skills/*`。

---

## 0 核心规则

1. **你必须理解你的代码。** 讲不清的改动不要提交。
2. **默认最小改动。** 不顺手重构、不格式化无关文件、不批量改 import、不改公共组件 props。
3. **注释默认不写。** 只解释非显然的 why、约束、坑。
4. **提交信息只写工程事实**：位置、根因、方案、验证、风险、引用。
5. **不得声称运行过未运行的命令。** 结果必须来自真实执行。
6. **AI 使用必须披露**（模板见 `rules/AI_POLICY.md`）。
7. 禁止生成 emoji、夸赞、免责声明、AI 对话残留、自我评价。

---

## 1 项目概览

Turf Launcher — Minecraft 启动器的桌面界面原型。白色主题、无边框窗口、侧栏折叠，主要动效由 GSAP 驱动。

| 层 | 技术 | 目录 |
|---|---|---|
| 前端 | React 19.3 + TypeScript 6.0 + Vite 8 | `src/` |
| 动效 | GSAP 3.15 | `src/` |
| 图标 | lucide-react 1.61 | `src/components/` |
| 桌面壳 | Tauri 2.12（Rust，edition 2021） | `src-tauri/` |
| 样式 | 手写 CSS（CSS 变量 + 类名） | `src/index.css`、`src/styles/pages.css` |
| 下载与启动 | Rust（reqwest / tokio / std::process） | `src-tauri/src/download.rs`、`launch.rs`、`java.rs`、`loader.rs`、`account.rs`、`instance.rs` |
| 数据 | 少量原型文案 | `src/data.ts` |

- 没有业务后端、HTTP API、数据库、插件系统、i18n 框架、React Router、状态库、UI 组件库、CI。
- 包管理器是 **npm**（`package-lock.json`）；不要用 pnpm / yarn，不要加 workspace。
- 仓库已初始化 git（`main`），提交规则生效。
- 下载、SHA1 校验、Java 扫描、启动、加载器安装、账户与实例扫描已接入真实实现（见 `docs/decisions/ADR-002-下载与启动真实实现.md`）；`src/data.ts` 只剩首页启动步骤文案与部分设置项是原型值。

---

## 2 必跑命令

### 前端

```bash
npm install
npm run dev          # http://localhost:5173
npm run lint         # oxlint
npm run build        # tsc -b && vite build
npm run preview
```

### 桌面壳

```bash
npm run dev            # 先起前端（另开终端），tauri dev 不会自动拉起 Vite
npm run tauri -- dev
npm run tauri -- build
npm run tauri -- icon <源图>
```

`npm run tauri dev`（不带 `--`）在 npm 11 下不会把 `dev` 传给 tauri CLI，会打印 npm 自身帮助。统一写 `npm run tauri -- dev`。

### Rust

```bash
cd src-tauri
cargo fmt --check
cargo check
```

2026-10-25 实测（本机）：Node 24.17.0、npm 11.13.0、tauri-cli 2.12.4、cargo 1.99.0。`Cargo.toml` 声明 `rust-version = "1.77.2"`，不要改。

---

## 3 提交信息

Conventional Commits，正文只写事实：

```text
<type>(<scope>): <summary>

<位置与行为差异>

<根因>

<方案>

<验证>

<风险>

<引用>
```

- type：`feat` `fix` `build` `chore` `docs` `perf` `refactor` `style` `test`
- scope：`sidebar` `select` `toggle` `home` `download` `versions` `account` `settings` `titlebar` `tauri` `docs` `rules`
- 验证写实际命令与结果；未运行写"未运行"与原因
- 一个提交一件事；样式重排、文档、依赖升级各自独立
- 完整禁止清单与示例见 `rules/CONTRIBUTING.md`

---

## 4 注释

默认不写。只在以下情况写：

- 非显然的业务约束（如版本 key 为什么是 `id:loader`）
- 外部接口 / 上游数据的坑
- 兼容性、安全性、性能陷阱（DWM 属性编号、GSAP 首帧、CSP）
- 为什么不采用更直观的写法

禁止：变更日志式注释、评审记录、PR 讨论、AI 对话残留、解释显而易见的事。

TODO 必须带引用：`// TODO(docs/decisions/ADR-003): ...`

---

## 5 项目关键约定

### 5.1 路由（关键）

hash 路由，无 React Router。新增页面同步五处：

1. `src/types.ts` 的 `PageId`
2. `src/App.tsx` 的 `PAGES`
3. `src/App.tsx` 的渲染分支
4. `src/components/Sidebar.tsx` 的 `NAV`
5. `src/pages/<Name>Page.tsx`

导航经 `navigate(next)`，同时更新 state 与 `location.hash`。不要直接改 hash 绕过 state，也不要用 `<a href="#...">`。

页面内子视图用二级 hash（`#settings/<section>`、`#versions/<tab>`）：`pageFromHash` 只取第一段，子视图由页面自己读写 hash 并监听 `hashchange`；切视图不重挂载页面。

### 5.2 样式

- 颜色/阴影/圆角优先用 `src/index.css` 的 CSS 变量（`--bg` `--surface` `--line` `--text` `--muted` `--accent` `--accent-soft` `--danger` `--shadow-md` `--radius-lg` 等）。
- 通用组件类进 `index.css`（`.btn` `.card` `.input` `.segmented` `.switch` `.badge` `.empty` `.toast`，以及 `.select-*`、`.titlebar-*`）；页面专属类与媒体查询进 `pages.css`。
- 类名 kebab-case 且带块前缀。不引入 Tailwind / CSS Modules / styled-components。
- 内联 `style` 只用于运行时计算值（`rangeStyle` 渐变、`Segmented` 禁用态）。

### 5.3 动效

- GSAP，`useLayoutEffect` 初始化；首帧用 `firstRun` ref + `gsap.set`，避免闪烁。
- 作用域用 `gsap.context(..., rootRef)`，cleanup 调 `ctx.revert()`；单条补间存 ref 并 `kill()`。
- 只动 `opacity` / `transform`；时长 0.14–0.55s，不超过 0.6s；缓动 `power2.out` / `power3.out` / `power3.inOut`。
- 同一属性不要同时被 CSS `transition` 与 GSAP 控制。

### 5.4 TypeScript

- 相对导入**不带扩展名**（`main.tsx` 的 `./App.tsx` 是模板残留，不要扩散）。
- `verbatimModuleSyntax`：纯类型用 `import type`。
- `noUnusedLocals` / `noUnusedParameters` / `erasableSyntaxOnly` 已开：不用 `enum`，不留未使用参数。
- **未启用 `strict`**：不要擅自开启；新代码不新增 `any`，外部数据用 `unknown` 收窄。
- 组件具名导出，`App` 默认导出是唯一例外。

### 5.5 Tauri

- 窗口：`main`、1200×800、最小 900×620、`decorations: false`、拖拽区为顶部 40px。
- 前端用 `"__TAURI_INTERNALS__" in window` 判断环境；浏览器预览时 `TitleBar` 返回 `null`。
- 新增窗口 API 必须在 `src-tauri/capabilities/default.json` 加**精确** permission；不得放宽为 `core:all`。
- `security.csp` 当前为 `null`；引入任何远程资源前先配置 CSP 并验证 dev + build 产物。
- 平台代码用 `#[cfg(target_os = "windows")]`；DWM 圆角仅在 Windows 生效。
- `productName`、`identifier`、`version` 变更属破坏性变更，先写 ADR。

### 5.6 数据边界

`src/data.ts` 只保留原型文案。下载、校验、Java 扫描、启动、加载器安装、账户与实例扫描已是真实实现（见 ADR-002），未实现的能力不得在 UI、README、注释里声称已支持；已实现的部分也不要再写成"尚未接入"。新增数据只加类型与常量，不写副作用。

---

## 6 已知坑

- **npm 参数**：`npm run tauri dev` 不传参，必须 `npm run tauri -- dev`；README 原有写法已按此修正。
- **`src-tauri/target/` 体积巨大**（含 incremental 缓存）：搜索、统计、glob 时必须排除 `src-tauri/target` 与 `src-tauri/gen`，否则输出会被淹没。
- **浏览器预览缺顶栏**：`TitleBar` 在非 Tauri 环境返回 `null`，浏览器里没有 40px 顶栏，布局与桌面窗口不同；不要据浏览器截图判断窗口高度。
- **StrictMode 双执行**：开发环境 effect 会执行两次，GSAP 初始化与定时器必须幂等；`firstRun` ref 就是为此存在，新增动画沿用该模式。
- **切页丢状态**：`App.tsx` 用 `key={page}` 重挂载页面，页面内状态（启动进度、表单输入）切页即丢失；需要保留时提升到 `App`。
- **颜色方案冲突**：`index.html` 声明 `<meta name="color-scheme" content="dark">`，`index.css` 却是 `color-scheme: light`。原生控件（滚动条、range、输入框）观感不一致，统一前不要按单一来源推断主题。
- **无 `strict`**：`npm run build` 的 `tsc -b` 只按现有选项检查，不要以为开了严格模式。
- **import 扩展名不统一**：`main.tsx` 带 `.tsx`，其余不带；改文件时跟随该文件现状，不批量统一。
- **`Sidebar.tsx` 第 3 行**把 lucide-react 与 `./GrassBlock` 两条 import 写在同一行，属既有瑕疵；不要为此整文件重排，改到该行时顺手拆开即可。
- **capability 白名单**：`windows` 为 `main` 与 `download-queue`；权限为 `core:default`、`core:window:allow-start-dragging` / `minimize` / `toggle-maximize` / `close` / `is-maximized`、`dialog:allow-open`。新增 API 未授权时表现为运行时报 "not allowed"，不是代码写错。
- **Tauri dev 不自动起前端**：`tauri.conf.json` 的 `beforeDevCommand` 为空，`npm run tauri -- dev` 不会启动 Vite；需先在另一个终端 `npm run dev`，否则窗口等不到 `devUrl`。`devUrl` 固定 `http://localhost:5173`，被占用时 Vite 自动换端口同样白屏；先释放端口或固定 `server.port`。
- **DWM 圆角**：仅 Windows 11 生效，Win10 无效果属预期，不加降级分支。
- **无 CI**：`package.json` 没有 test 脚本，不要写 `npm test`；验证是 lint、build、`cargo test --lib` 与真实窗口检查。需要网络与真实游戏目录的 Rust 测试标记为 `#[ignore]`，用 `cargo test --lib <name> -- --ignored` 手动跑。
- **中文注释显示**：`pages.css` 等文件是 UTF-8 无 BOM；部分终端按 ANSI 显示为乱码，不要据此转码或改文件编码。
- **PowerShell 批量改源码会毁中文**：`Get-Content` / `Set-Content` 在 PS 5.1 下按系统 ANSI（简体中文为 GBK）读写，UTF-8 无 BOM 的 `.tsx` / `.css` 会被整篇写成乱码并丢字（实测 `DownloadTasks.tsx` 35 处中文与部分引号被吃掉，`tsc` 直接报语法错）。批量替换、批量缩进改用 `[System.IO.File]::ReadAllText` / `WriteAllLines` + `New-Object System.Text.UTF8Encoding($false)`，或直接用编辑工具逐处改。

---

## 7 文档导航

- 规则：`rules/README.md`
- 文档索引：`docs/README.md`
- 决策记录：`docs/decisions/`（编号三位，标题与文件名一致，状态写在标题下）
- UI 操作手册：`skills/turf-ui/`（`design-tokens.md`、`components.md`、`animation.md`、`rules.md`、`debugging.md`）
- 用户文档：`README.md`（改页面、动效、命令、能力说明时同步）

---

## 8 常见任务

### 添加页面

1. `src/types.ts` 加 `PageId` 成员
2. 新建 `src/pages/<Name>Page.tsx`，骨架用 `.page` + `.page-head` + `.page-title`
3. `App.tsx` 的 `PAGES` 与渲染分支各加一处
4. `Sidebar.tsx` 的 `NAV` 加条目（lucide 图标）
5. 页面样式追加到 `pages.css`，媒体查询放文件末尾
6. `npm run lint` + `npm run build`；桌面窗口确认 900×620 不溢出

### 添加组件

1. 先确认两个及以上页面会用；只有一处用时留在页面文件内
2. 放 `src/components/`，具名导出，props 用 `interface`
3. 通用类补进 `index.css`，按块前缀命名
4. 有动画按 `Sidebar` / `Toggle` 的 `firstRun` + cleanup 模式
5. `npm run lint` + `npm run build`

### 改动效

1. 判断是进入、退出还是状态切换；首帧是否需要 `gsap.set`
2. 只动 `opacity` / `transform`；时长落在 0.14–0.55s
3. 作用域用 `gsap.context`，cleanup 释放
4. 在浏览器与桌面窗口各看一次；StrictMode 下确认不重复播放

### 新增 Tauri 窗口能力

1. 在 `src-tauri/capabilities/default.json` 加精确 permission
2. 前端调用点做非 Tauri 环境降级
3. `npm run tauri -- dev` 实测；必要时验证 `npm run tauri -- build`
4. 在交付说明里单列"权限变化"

### 接入真实数据

1. 先写 ADR：数据来源、失败态、离线行为、缓存策略
2. 选通道：Tauri command 或本地服务；不在前端伪造接口
3. 同步 `README.md` 的能力说明，删掉"尚未接入"的对应项
4. 失败的默认表现写进 UI（空态用 `.empty`，错误用 toast）

---

## 9 禁止事项

- 提交讲不清的代码、伪造验证结果、编造接口行为
- 泄露密钥、令牌、用户数据；`data.ts` 不放真实凭据
- 大规模重构、格式化无关文件、批量改 import 扩展名
- 顺手 `pnpm install` 或生成第二种锁文件
- 在 `src/index.css` 加第二套色板，或引入 Tailwind / UI 库
- 用原生 `<select>` 替代 `Select`、用 `<a>` 做内部导航、用 `setInterval` 做逐帧动画
- 扩大 Tauri capability、放宽 CSP 而不说明
- 把假数据描述成已接入能力
- 为通过 `tsc` 而加 `// @ts-ignore` / `any` 掩盖问题
- 在 `src-tauri/target/` 或 `src-tauri/gen/` 里改文件
