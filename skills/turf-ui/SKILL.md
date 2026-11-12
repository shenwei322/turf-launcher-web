# Turf UI 开发技能包（turf-ui）

面向 AI agent（Cursor / Claude Code / opencode / Codex 等）的 Turf Launcher 界面开发技能包。把"在这个仓库里加页面、加组件、调样式、改动效"所需的事实收敛到一个目录，避免臆造类名、变量、组件参数和动画模式。

## 何时使用

用户要求**新增 / 修改 / 修复** Turf Launcher 界面时加载本技能。触发关键词：页面、路由、侧栏、标题栏、下拉、开关、卡片、列表、动效、动画、GSAP、样式、CSS 变量、间距、圆角、颜色、窗口按钮、无边框窗口外观。

不适用：改 Tauri 权限、CSP、Rust 代码（去读 `rules/TAURI.md`）；改提交规则（去读 `rules/CONTRIBUTING.md`）。

## 文件导航（建议全读，勿跳）

| 文件 | 内容 |
|---|---|
| `design-tokens.md` | `:root` 变量表、字号/间距/圆角口径、类名清单与归属 |
| `components.md` | 现有 7 个组件的 props、行为、样式类、复用决策 |
| `animation.md` | GSAP 模式（firstRun / context / cleanup）、时长缓动表、现有动画清单 |
| `rules.md` | 生成 UI 代码的硬性规则（逐条遵守） |
| `debugging.md` | 白屏、动效不播、拖拽失效、原生控件颜色异常的排查路径 |

## 完整流程（locate → edit → verify）

```bash
# 0. 读规则与事实
#    rules/AI_CONSTITUTION.md、rules/FRONTEND.md
#    src/index.css（类名与变量）、相关组件、src/data.ts

# 1. 改代码（页面 / 组件 / CSS）

# 2. 静态验证
npm run lint
npm run build

# 3. 界面验证
npm run dev              # 浏览器布局、交互、StrictMode 下的动画
npm run tauri -- dev     # 真实窗口：拖拽区、窗口按钮、圆角、900×620

# 4. 交付说明
#    改动文件、行为差异、验证命令与结果、未验证项
```

## 版本号纪律（硬规则）

- **只有用户明确说「下一个版本」「发新版本」「提升版本号」时，才修改版本号**：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.lock` 及对应安装包。
- 单次修复、UI 调整、接口改动、文档更新只保留修复/新增内容；**不要自行 bump 版本、不生成新版本安装包、不推送新的更新版本**。
- 已经误升的版本要回退到用户当前版本，保留改动内容，等用户指定「下一个版本」后再统一升版本。

## 常见错误与规避

| 错误 | 规避 |
|---|---|
| 新增页面只加了页面文件 | 同步 `PageId`、`PAGES`、渲染分支、`Sidebar.NAV` 四处 |
| 用 `<a href="#home">` 导航 | 用 `onNavigate` / `navigate()`，`<a>` 会重载并丢状态 |
| 引入 Tailwind 类名或 UI 库 | 本仓库只有手写 CSS；用 `.btn` `.card` `.input` 等既有类或新增 kebab-case 类 |
| 直接写 `#3f9d57` 当强调色 | 用 `var(--accent)` / `var(--accent-hover)` / `var(--accent-soft)` |
| 新增通用类写进 `pages.css` | 通用类进 `index.css`，页面类进 `pages.css` |
| 用 `useEffect` 做 GSAP 首帧 | 用 `useLayoutEffect` + `firstRun` ref，否则首帧闪烁 |
| 动画没有 cleanup | `ctx.revert()` 或 `tween.kill()`；StrictMode 下会双跑 |
| 用 `setInterval` 做进度 | 用 `gsap.to(state, { onUpdate })`，见 `HomePage` |
| 用原生 `<select>` | 用 `Select` 组件；原生控件样式不可控 |
| 加窗口 API 不改 capability | 在 `capabilities/default.json` 加精确 permission，否则运行时报 not allowed |
| 用 `npm run tauri dev` | npm 11 不传参，必须 `npm run tauri -- dev` |
| 把 `data.ts` 的假数据当接口 | 接真实数据前先写 ADR，并同步 README 能力说明 |

## 事实一致红线

- 类名、变量以 `src/index.css` 与 `src/styles/pages.css` 为准；组件 props 以组件源码为准；窗口配置以 `src-tauri/tauri.conf.json` 与 `capabilities/default.json` 为准。
- 有疑问时**以代码为准**，不确定就标注"未验证"，不要虚构类名、变量、props、permission。
- 改样式前先确认目标类名是否已被其它页面复用；改公共类要在说明里列出影响面。
- 不把"看起来像 Tailwind"的类名写进代码，本仓库没有 Tailwind。

## 起步提示词（给 AI 用）

> 你是 Turf Launcher 的界面工程师。先读 `skills/turf-ui/` 下的 `SKILL.md` 与分册（尤其 `rules.md`），再读 `src/index.css`、目标页面/组件和 `src/data.ts`。只做用户要求的最小改动：不引入新依赖、不改无关文件、不批量重排。完成后跑 `npm run lint` 与 `npm run build`，说明改了哪些文件、行为差异、验证结果与未验证项。类名、变量、props 一律以仓库源码为准，不臆造。
