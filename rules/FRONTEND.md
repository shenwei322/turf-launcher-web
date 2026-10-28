# 前端规则（React / TypeScript / 样式 / 动效）

适用于 `src/`。栈：React 19.3 + TypeScript 6.0 + Vite 8 + GSAP 3.15 + lucide-react。无路由库、无状态库、无 UI 组件库、无测试框架。

## 1 目录职责

| 路径 | 职责 | 改动方式 |
|---|---|---|
| `src/main.tsx` | 挂载入口 | 一般不动 |
| `src/App.tsx` | hash 路由、页面装配、全局 toast、账户状态 | 改路由或跨页状态时动 |
| `src/pages/*.tsx` | 页面级组合与本地状态 | 页面改动主体 |
| `src/components/*.tsx` | 可复用组件 | 被两个及以上页面使用才抽 |
| `src/data.ts` | 类型 + 假数据 | 只加数据与类型，不写副作用 |
| `src/types.ts` | 跨文件共享类型（目前仅 `PageId`） | 新增共享类型 |
| `src/index.css` | CSS 变量、基础重置、布局、通用组件类 | 通用样式 |
| `src/styles/pages.css` | 页面专属样式与响应式覆盖 | 页面样式 |

不要把页面样式塞进 `index.css`，也不要把通用组件类塞进 `pages.css`。

## 2 路由

路由是 hash + `useState`，没有 React Router。

新增页面必须同步五处，漏一处就是死链或空白页：

1. `src/types.ts` 的 `PageId` union
2. `src/App.tsx` 的 `PAGES` 数组
3. `src/App.tsx` 的渲染分支
4. `src/components/Sidebar.tsx` 的 `NAV` 项（图标取 lucide-react）
5. `src/pages/<Name>Page.tsx` 新文件

导航只经 `navigate(next)`；它同时设置 state 与 `window.location.hash`。不要直接改 `location.hash` 绕过状态，也不要用 `<a href="#...">` 触发整页跳转。

页面内子视图用二级 hash：`#settings/<section>`、`#versions/<tab>`。`App.pageFromHash` 只取第一段，子视图由页面自己读写 hash 并监听 `hashchange`；切视图不重挂载页面，进入动画用 `useLayoutEffect` 依赖当前视图重播。

## 3 导入与类型

- 相对导入**不带扩展名**：`import { Select } from "../components/Select"`。这是现状主流写法；`src/main.tsx` 的 `./App.tsx` 是模板残留，不要跟着扩散，也不要批量改旧文件。
- `verbatimModuleSyntax` 已开：纯类型导入必须写 `import type` 或 `import { type X }`。
- `noUnusedLocals` / `noUnusedParameters` 已开：未使用变量或参数会让 `npm run build` 失败，不要用下划线参数绕过检查来保留死代码。
- `erasableSyntaxOnly` 已开：不用 `enum`、`namespace`、构造函数参数属性。用 union type + `Record`（见 `src/data.ts` 的 `Loader` / `loaderLabel`）。
- tsconfig **没有** `strict`。不要擅自开启；新代码按 strict 语义写：不新增 `any`，外部数据用 `unknown` 收窄，可空值显式判断。确需宽化时在改动说明里写明原因。
- 组件 props 用显式 `interface`，不导出多余类型。

## 4 组件与 hooks

- 函数组件 + 具名导出；`App` 的默认导出是唯一例外。
- hook 只在组件或自定义 hook 顶层调用（oxlint `react/rules-of-hooks` 为 error）。
- 有订阅、定时器、GSAP 补间时必须在 cleanup 里释放：`unlisten?.()`、`clearTimeout`、`tween.kill()`、`ctx.revert()`。
- `useLayoutEffect` 用于首帧布局与 GSAP 初始化；数据订阅用 `useEffect`。
- 列表 key 用业务 id（现有页面用 `version.id`、`mod.id`），不用数组下标。
- 交互元素必须是 `<button type="button">`；图标按钮给 `aria-label`，悬浮说明用 `title`（项目未引入 Tooltip 组件）。
- 不引入 class 组件、不引入第二个图标库（图标统一 lucide-react）。

## 5 状态

- 跨页状态（当前页、侧栏折叠、toast、账户列表、激活账户）留在 `App.tsx`，通过 props 下发。
- 页面内部状态留在页面组件；不要为单个页面引入 Context 或外部 store。
- toast 统一走 `App` 的 `showToast`，页面通过 `onToast` 调用；不要在页面里自建浮层。
- 不在 render 期间做副作用；GSAP 与定时器放 effect 或事件处理器。

## 6 样式

- 颜色、阴影、圆角优先用 `src/index.css` 的变量：`--bg` `--surface` `--surface-2` `--line` `--line-strong` `--text` `--muted` `--dim` `--accent` `--accent-hover` `--accent-soft` `--warn` `--warn-soft` `--danger` `--shadow-sm` `--shadow-md` `--shadow-side` `--radius-lg` `--radius-md`。
- 新增颜色一律先加变量再引用；不得引入第二套色板。既有代码里的 `#hex` 字面量不要求回改，新代码不要扩大。
- 类名 kebab-case，按块加前缀：`page-` `setting-` `nav-` `launch-` `download-` `account-` `version-` `row-` `titlebar-` `select-`。
- 通用组件类：`.btn`（`.primary` / `.plain` / `.icon-only`）、`.card`、`.input`、`.search`、`.segmented`、`.switch`、`.badge`（`.accent` / `.warn`）、`.empty`、`.toast`。
- 内联 `style` 只用于运行时计算值（如 `rangeStyle` 的渐变百分比、`Segmented` 的禁用态透明度）；静态样式写进 CSS。
- 不加 Tailwind、CSS Modules、styled-components。不引入全局样式重置库。
- 响应式沿用 `pages.css` 末尾的媒体查询断点（`1020px` 与 `900px`）；新增页面同样在文件末尾补覆盖。

## 7 动效（GSAP）

- 只动 `opacity`、`transform`（`x` / `y` / `scale` / `rotate`）与颜色；不改 `width`/`height` 做逐帧补间，侧栏宽度动画是既有例外，不要扩散。
- 首帧必须避免闪烁：用 `firstRun` ref + `gsap.set` 直接落到目标态（见 `Sidebar`、`Toggle`）。
- 组件内动画作用域用 `gsap.context(..., rootRef)`，cleanup 调 `ctx.revert()`；单条补间存 ref 并 `kill()`。
- 时长口径：交互反馈 0.14–0.28s，组件进出 0.18–0.36s，页面进入 0.32–0.55s，折叠 0.42s。不要超过 0.6s。
- 缓动统一 `power2.out` / `power3.out` / `power3.inOut`，与现有实现保持一致。
- 同一属性不要同时用 CSS `transition` 与 GSAP 控制，否则会互相覆盖。
- 模拟进度用 `gsap.to(state, { onUpdate })`（见 `HomePage`），不要用 `setInterval` 逐帧 setState。

## 8 数据与能力边界

- `src/data.ts` 是假数据。接入真实逻辑前，不得在 UI、README、注释里声称已支持下载、SHA1 校验、Java 拉起、微软登录。
- 假数据不得包含真实令牌、真实账号凭据、个人隐私。
- 需要真实数据时通过 Tauri command 或本地服务接入；接入前先写 ADR，说明数据来源、失败态、离线行为。

## 9 构建门槛

```bash
npm run lint     # oxlint：新增代码 0 error、0 warning
npm run build    # tsc -b && vite build：0 error
```

- 不新增 eslint / prettier 配置来"顺便统一格式"。格式化必须是一次独立的 `style:` 改动。
- 现有代码没有统一格式化（`main.tsx`、`vite.config.ts` 用单引号无分号，其余双引号带分号）。跟随所在文件现状，不跨文件重排。
- 新增运行时依赖前说明用途、体积与替代方案；改变架构的依赖（路由、状态库、UI 库、CSS 框架）先写 ADR 再装。
