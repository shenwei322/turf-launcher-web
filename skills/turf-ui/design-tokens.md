# 设计 token 与类名

所有事实来自 `src/index.css` 与 `src/styles/pages.css`。改样式前先在这里定位，再回源码确认。

## 1 颜色与阴影变量（`:root`）

| 变量 | 值 | 用途 |
|---|---|---|
| `--bg` | `#f7f8fa` | 应用与标题栏底色 |
| `--surface` | `#ffffff` | 卡片、输入、侧栏、按钮底 |
| `--surface-2` | `#fafbfc` | 次级表面（仅 1 处使用） |
| `--line` | `#eaecef` | 卡片与菜单边框 |
| `--line-strong` | `#dfe3e8` | 输入框、按钮边框 |
| `--text` | `#15181d` | 主文字 |
| `--muted` | `#667085` | 次要文字、非激活图标 |
| `--dim` | `#98a1ae` | 提示、占位、弱化信息 |
| `--accent` | `#3f9d57` | 主强调（启动、选中、开关开启） |
| `--accent-hover` | `#358a4b` | 强调悬停 |
| `--accent-soft` | `#eef7f1` | 强调浅底（选中项、badge） |
| `--warn` | `#b7791f` | 警告文字 |
| `--warn-soft` | `#fdf6e7` | 警告浅底 |
| `--danger` | `#c05555` | 危险文字与链接 |
| `--shadow-sm` | `0 1px 2px rgba(16,24,40,.045)` | 按钮、卡片默认阴影 |
| `--shadow-md` | `0 14px 34px rgba(16,24,40,.09)` | 浮层、启动条、toast |
| `--shadow-side` | 内描边 + 右侧扩散 | 侧栏投影 |

圆角变量三档：`--radius-sm: 8px`、`--radius-md: 10px`、`--radius-lg: 14px`。按钮、输入、下拉触发器、分段控件、导航项用 `--radius-sm`；菜单与浮层内块用 `--radius-md`；卡片、弹层、启动条用 `--radius-lg`。新代码用变量，不要写字面量。

例外只留嵌套递减与专用件：`.segmented button` 与 `.select-option` 比容器小 1px（7px），`.avatar` 按 28px 尺寸取 6px，滚动条滑块 6px，`.running-count` 用 `999px` 胶囊。这些不要改成统一令牌，改了会丢层次。

过渡变量：`--t-fast: 0.16s ease`（按钮、输入、行操作等即时反馈）、`--t-base: 0.2s ease`（开关等状态切换）。

主题目前只有浅色，`color-scheme: light`。`index.html` 的 `<meta name="color-scheme" content="dark">` 与 CSS 不一致，属于待统一项；不要据此添加深色样式。

## 2 尺寸与排版基线

| 项 | 现状 |
|---|---|
| 基准字号 | `14px`（`body`），正文 12–13.5px，微文案 11–12.5px；全部是绝对 px，无 rem 基准 |
| 页面标题 | `28px` / 600 / `letter-spacing: -0.025em` |
| 卡片圆角 | `var(--radius-lg)`（14px），与启动条、弹层一致；按钮/输入/分段 8px；菜单 10px；badge 5px |
| 控件高度 | 按钮 34px、输入 34px、下拉触发器 34px、导航项 42px、标题栏 40px、窗口按钮 46×40 |
| 侧栏宽度 | 收起 76px / 展开 188px |
| 页面容器 | `max-width: 1360px`，水平内边距 38px（窄屏由媒体查询覆盖） |
| 图标 | lucide-react，14–18px，`strokeWidth` 1.6–1.9 |

## 3 通用类（`index.css`）

布局：`.app` `.main-wrap` `.main` `.page` `.page-wrap` `.page-head` `.page-title` `.page-sub` `.head-actions` `.split`

标题栏：`.titlebar` `.titlebar-actions` `.titlebar-btn`（`.close`）

侧栏：`.sidebar`（`.is-collapsed`）`.brand` `.brand-mark` `.brand-text` `.nav` `.nav-item`（`.active`）`.nav-label` `.sidebar-bottom` `.account` `.avatar` `.account-meta` `.collapse-btn`

基础组件：`.btn`（`.primary` `.outline` `.plain` `.icon-only`）`.card` `.input` `.search` `.segmented`（按钮 `.on`）`.switch`（`.is-on`）`.switch-knob` `.badge`（`.accent` `.warn`）`.empty-state`（`.empty-state-icon` `.empty-state-text` `.empty-state-label` `.empty-state-hint`）`.toast`

下拉：`.select` `.select-trigger`（`.hero`）`.select-value` `.select-hint` `.select-menu`（`.up`）`.select-option`（`.on`）`.option-main` `.option-sub` `.select-check`

原生控件：`input[type="range"]` 轨道与滑块已在 `index.css` 定义，页面只调宽度。

## 4 页面类（`pages.css`）

| 页面 | 类名 |
|---|---|
| 首页 | `.launch-bar` `.launch-left` `.launch-version` `.launch-name` `.launch-sub` `.launch-facts` `.launch-btn` `.launch-status` `.launch-track`（`.fill`）`.launch-pct` |
| 实例管理 | `.split` `.filter-bar` `.row-list` `.row`（`.on`）`.row-version` `.row-main` `.row-title` `.row-sub` `.row-date` `.row-actions` `.detail` `.detail-head` `.detail-name` `.detail-sub` `.detail-rows` `.detail-row` `.detail-actions` `.panel-mods` `.panel-mods-head` `.panel-mods-title` `.mini-mod-list` `.mini-mod` `.mini-mark` `.mini-main` `.mini-name` `.mini-sub` `.panel-empty` `.link-danger` `.mod-row` `.mod-mark` `.mod-tag` `.mod-summary` |
| 下载中心 | `.download-row` `.dl-mark`（`.game` `.mod` `.shader` `.modpack`）`.row-meta` `.dl-btn` `.download-note` |
| 账户管理 | `.account-list` `.account-row` `.account-avatar` `.row-date.expired` `.switch-btn` `.account-note` `.add-wrap` `.add-pop` `.add-item` `.add-title` `.add-hint` |
| 设置 | `.settings` `.setting-card` `.setting-row` `.setting-label` `.setting-control`（`.path` `.range-value`）`.about-row` |

共用：`.icon-btn`（行内图标按钮）、`.row-*` 系列在多个页面复用，改它们要检查实例、下载、账户三处。

## 5 新增 token 的流程

1. 先判断能否复用现有变量或局部值；能复用不新增。
2. 新增颜色/阴影/圆角加到 `:root`，命名沿用 `--语义-强度`（如 `--danger-soft`），不用 `--green-2` 这类无语义名。
3. 修改变量值要在说明里列出受影响的页面与类名；变量是全站语义，不是局部调色。
4. 不为单个页面加页面级 `:root` 覆盖；页面差异用类名或局部变量。

## 6 硬约束

- 新代码优先 `var(--*)`；允许复用既有 `#hex`（如 hover 底 `#f3f5f7`），但不新增近似色。
- 不引入 Tailwind 调色板、CSS 变量主题切换框架、暗色模式半成品。
- 不把颜色写进内联 `style`，除非是运行时计算值（见 `SettingsPage` 的 `rangeStyle`）。
- 不在 `pages.css` 里定义与 `index.css` 同名的通用类。
