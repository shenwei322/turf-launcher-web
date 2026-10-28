# 排障手册

## 1 本机基线（实测）

| 项 | 值 |
|---|---|
| Node | 24.17.0 |
| npm | 11.13.0 |
| tauri-cli | 2.12.4（`npm run tauri -- --version`） |
| cargo | 1.99.0（`Cargo.toml` 最低 1.77.2） |
| Vite 端口 | 5173（`tauri.conf.json` 的 `devUrl` 固定此值） |

## 2 排查顺序

```bash
npm run lint         # 语法与 hooks 问题
npm run build        # tsc -b 类型检查 + vite 产物
npm run dev          # 浏览器：布局、交互、控制台
npm run tauri -- dev # 真实窗口：窗口 API、拖拽区、圆角
```

先看终端第一条错误，不要从最后一条开始修。类型错误会连带多条，修第一条后重跑。

## 3 症状与处理

### 3.1 点击导航没反应 / 页面空白

- 检查 `PageId`、`App.tsx` 的 `PAGES`、渲染分支、`Sidebar.NAV` 是否同步；漏一处时 hash 合法但无对应渲染，或导航项不在列表。
- `pageFromHash` 对未知 hash 回退 `home`，所以"地址栏有值但回到首页"通常是 `PAGES` 没加。
- 控制台若有 React 报错，先修报错；错误边界不存在，任一渲染异常会白屏。

### 3.2 Tauri 窗口白屏

1. `tauri.conf.json` 的 `beforeDevCommand` 为空，`npm run tauri -- dev` **不会自动启动 Vite**。先在另一个终端跑 `npm run dev`，再开窗口。
2. 确认 5173 正在监听：Windows `netstat -ano | findstr :5173`，macOS / Linux `lsof -i :5173`。被占用时 Vite 会自动换端口，而 `devUrl` 仍是 5173。
3. 端口冲突时二选一：释放 5173，或同时在 `vite.config.ts` 固定 `server.port` 并改 `devUrl`。
4. 首次 `cargo` 编译较慢，窗口未出现前先看终端是否在编译。

### 3.3 窗口按钮无反应

- `capabilities/default.json` 是否包含对应 `allow-*`；缺权限时 Promise 会失败，控制台报 "not allowed"。
- 是否在浏览器里点：`TitleBar` 在非 Tauri 环境返回 `null`，浏览器根本没有按钮。
- 动态 `import("@tauri-apps/api/window")` 是否报错；打包后路径问题会在窗口控制台暴露。

### 3.4 顶部拖拽失效

- `.titlebar` 是否仍有 `data-tauri-drag-region`；React 重渲染不会丢，但重构 DOM 时容易漏。
- 拖动区是否被按钮或透明层覆盖；按钮区域不应带 `data-tauri-drag-region`，否则点击与拖拽冲突。
- 不要用 `-webkit-app-region: drag`（那是 Electron 的方案），Tauri 只认 `data-tauri-drag-region` 或 `startDragging` API。
- 确认窗口 `decorations: false` 未被改回 `true`；有系统标题栏时会重复。

### 3.5 动效不播 / 闪烁 / 重复

| 现象 | 原因 | 处理 |
|---|---|---|
| 完全不播 | `rootRef` 为空；选择器不在 `gsap.context` 作用域内；目标元素条件渲染未挂载 | 在 effect 里打印节点数量确认；把动画移到挂载后的依赖变化 |
| 首帧闪一下 | 用了 `useEffect`；或进入动画从 `opacity: 1` 开始 | 改 `useLayoutEffect` + `firstRun` + `gsap.set` |
| 切页后报 setState on unmounted | cleanup 缺失 | `ctx.revert()` / `tween.kill()` / `unlisten?.()` |
| 动画叠加、位移翻倍 | StrictMode 下 effect 双跑且动画非幂等 | 目标值相同则无害；有累加逻辑时在 cleanup 重置 |
| 同一元素抖动 | CSS transition 与 GSAP 同时改同一属性 | 二选一 |

### 3.6 样式不生效

- 类名拼写与 CSS 选择器逐字比对（kebab-case，块前缀）。
- 页面类要定义在 `pages.css`，该文件只在 `App.tsx` 引入；新页面不需要再次 import。
- CSS 变量名拼错不会报错，只会回退到继承值；用 DevTools 的 Computed 面板确认。
- 选择器优先级：`.row.on` 高于 `.row`；不要在页面里用 `!important` 压，先看清层叠。
- 新样式被文件末尾的媒体查询覆盖时，把新规则放在对应断点之后或明确作用范围。

### 3.7 原生控件颜色异常

`index.html` 声明 `color-scheme: dark`，`index.css` 声明 `color-scheme: light`。滚动条、`input[type=range]`、原生下拉的观感会不一致。统一前不要按单一来源判断主题；改主题是一次独立改动。

### 3.8 类型检查失败

- `noUnusedLocals` / `noUnusedParameters`：删除未使用变量或参数，不要用 `_` 前缀绕过保留死代码。
- `verbatimModuleSyntax`：只导入类型时写 `import type`。
- `erasableSyntaxOnly`：`enum`、`namespace`、构造函数参数属性不可用，改 union type + `Record`。
- 未启用 `strict`：不要用"开了 strict 就好了"解释错误；按现有选项修。

### 3.9 搜索/统计被 target 淹没

`src-tauri/target/` 包含大量 incremental 缓存。用 glob / grep / find 时排除：

```text
src-tauri/target/**
src-tauri/gen/**
node_modules/**
dist/**
```

### 3.10 Rust 构建失败

- 缺 MSVC 链接器时 `cargo check` 会报 linker 错误，需要安装 Visual Studio Build Tools 的 C++ 组件；不要改 `Cargo.toml` 绕过。
- `rust-version = "1.77.2"` 是下限，不是锁定版本；不要为了新语法提升它。
- 只改窗口代码时也要 `cargo fmt --check`，避免格式漂移。

## 4 验证清单

- [ ] `npm run lint` 无新增 error / warning
- [ ] `npm run build` 通过
- [ ] 浏览器：首页、新页面、空态、窄窗口（拖到 900px 宽）
- [ ] 浏览器控制台无报错
- [ ] `npm run tauri -- dev`：拖动区、最小化、最大化/还原、关闭
- [ ] 900×620 下无横向溢出、无按钮被裁切
- [ ] StrictMode 下动画不重复、不叠加
- [ ] 没有未释放的定时器或监听（切页多次后控制台无警告）
