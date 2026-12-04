# ADR-035 外观 token 收敛与主题色全站生效

| 属性 | 内容 |
|---|---|
| 状态 | 接受 |
| 日期 | 2026-12-05 |


## 背景

用户要求「把外观组件统一并进行美化，加强用户体验舒适度，全部范围」。实测发现主题色功能失效：`src/lib/appearance.ts` 的 `applyAppearance` 只写入 `--accent` / `--accent-hover` / `--accent-soft` / `--app-bg` 四个变量，而 `index.css` 与 `pages.css` 里有 64 处硬编码 `rgba(63,157,87,X)` / `rgba(45,118,63,X)`（index.css 9 处 + pages.css 55 处）。用户在「设置 → 启动器外观」换主题色后，只有按钮与开关变色，下载页、实例页、设置页的选中态、描边、焦点环与投影全部停留在绿色。

其余不一致实测：硬编码墨色 `rgba(16,24,40,X)` 79 处（index.css 31 + pages.css 48）；圆角字面量 117 处，档位散乱（9/10/11/12/13/14px 混用，`99px` 与 `999px` 并存）；`backdrop-filter` 硬编码 18 处共 8 种 blur/saturate 组合；键盘焦点环只有 7 个选择器有 `:focus-visible`，`.btn` / `.nav-item` / `.input` / `.select-trigger` / `.segmented` / `.switch` / `.icon-btn` 全部缺失。`skills/turf-ui/design-tokens.md` 已过期：未收录 `--danger-soft` 与全部 `--glass-*`，称 `--surface-2`「仅 1 处使用」（实际 21 处），称 `index.html` 为 `dark`（实际已改 `light`）。

## 决策

采用「token 收敛 + 硬编码全替换」，值原样保留（用户选择「只收敛不改值」）：

1. `:root` 补语义 token：强调色三元组 `--accent-rgb` / `--accent-deep-rgb` / `--accent-on-soft`、墨色 `--ink-rgb` / `--ink`、状态色 `--dot-warn` 与 toast 三态、毛玻璃四档 `--blur-bar` / `--blur-panel` / `--blur-pop` / `--blur-scrim`、圆角新增 `--radius-xl: 12px` 与 `--radius-pill: 999px`。
2. `applyAppearance` 同步覆写三个派生值。默认主题色直接写原值（`45, 118, 63` / `#6fae81`），自定义色才用 `mix` 推导——公式无法精确复现原值（最佳拟合仍差 2–10），默认外观必须逐像素不变。
3. 全部硬编码替换为变量引用：绿色 64→0、墨色 79→0、胶囊 38→0、圆角字面量 117→41（保留的 41 处是嵌套递减与微元素，见 design-tokens.md 1.4）、backdrop 字面量 18→1（`.modal` 的 `blur(30px)` 刻意重于 `--blur-pop`）。
4. `index.css` 末尾新增统一 `:focus-visible` 规则，覆盖 `button` / `a[href]` / `input` / `select` / `textarea` / `[tabindex]` / `[role="button"]`；`.input` 与原生控件（checkbox/radio/range/color/file）有意排除。
5. `DownloadTasks.tsx` 的 SVG 面积填充从 `fill="rgba(63,157,87,0.1)"` 属性改为 `.task-spark-area` class（`var()` 在 presentation attribute 中不生效）。

不动任何 TSX 结构与组件 props。

## 备选方案

### 方案 A. token 收敛 + 硬编码全替换（采纳）
- 优点：换主题色全站生效；单一事实来源；不动任何 TSX 结构，行为零风险
- 缺点：`pages.css` 7900 行批量替换，diff 大；每处 alpha 需按语义核对，不能机械替换
- 为何选：唯一能满足「全部范围」且不改观感基线的方案

### 方案 B. 只补 token 与通用层（index.css + appearance.ts），pages.css 不动
- 优点：diff 小，回归面窄
- 缺点：pages.css 里 55 处硬编码绿色原样保留，换色后下载/实例/设置页仍残留绿色，「统一」不成立
- 为何不选：用户明确要求「全部范围」；只改通用层达不到目标

### 方案 C. 收敛并调整观感（放宽留白、加深阴影层次）
- 优点：真正提升「舒适度」
- 缺点：属于改视觉基线，rules.md:13 规定须单独说明影响面并逐页复核；用户未要求，观感收益无法客观验证
- 为何不选：用户选择「只收敛不改值」，本次不做观感重塑

### 方案 D. 只把字面量换成变量，数值原样保留（含圆角 9~14px 全部保留字面量）
- 优点：绝对零风险
- 缺点：零视觉变化，也不产生任何「舒适度」提升，等于只做技术债清理
- 为何不选：圆角 9~14px 的六档混用是层次模糊的直接来源，收敛到变量档位是本次「统一」的核心价值；9px/11px/13px 这类嵌套递减按 design-tokens.md 既有例外保留字面量

### 方案 E. 统一 .update-modal 到毛玻璃表面
- 优点：弹层表面完全一致
- 缺点：`.update-modal` 的实心背景 + `backdrop-filter: none` 是有意的紧凑信息布局，与毛玻璃 `.modal` 属不同用途；强行统一会改观感
- 为何不选：超出本次范围，留作后续独立决策

## 影响
- src/index.css：:root token 扩充、通用组件层替换、新增统一焦点环
- src/styles/pages.css：7900 行批量替换，圆角 74 处归入变量、accent 55 处、ink 48 处、backdrop 13 处、胶囊 36 处
- src/lib/appearance.ts：applyAppearance 派生 --accent-rgb / --accent-deep-rgb / --accent-on-soft，新增 mix 函数与默认色常量
- src/components/DownloadTasks.tsx：SVG 面积填充改用 .task-spark-area class
- skills/turf-ui/design-tokens.md：1.1–1.6 重写，新增三元组、毛玻璃四档、圆角五档、焦点环章节与 4 条硬约束
- 不改任何组件 props、不新增依赖、不动 Tauri 配置与 capability

## 修订记录
| 日期 | 版本 | 修改内容 | 修改人 |
|---|---|---|---|
| 2026-12-05 | v1.0 | 初版创建 | AI Agent |