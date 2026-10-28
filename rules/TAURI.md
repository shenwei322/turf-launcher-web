# 桌面壳规则（Tauri 2 / Rust）

适用于 `src-tauri/`。当前桌面壳只负责窗口外观与窗口按钮，没有自定义 command、没有 HTTP 客户端、没有插件。

## 1 职责边界

- `src-tauri/src/main.rs` 只调用 `turf_launcher_lib::run()`，不放逻辑。
- `src-tauri/src/lib.rs` 放窗口初始化与平台适配；业务逻辑不写在这里。
- 需要前端调用 Rust 时，用 `#[tauri::command]` + `invoke_handler`，参数与返回用 serde 类型；命令按领域拆模块，不堆进 `lib.rs`。
- 桌面壳不承担下载、校验、启动 Java 的职责。接入这些能力前先写 ADR，明确放前端、放 Rust 还是独立进程。

## 2 权限（capability）

- `src-tauri/capabilities/default.json` 是唯一授权入口，`windows` 限定为 `["main"]`。
- 现有权限：`core:default`、`core:window:allow-start-dragging`、`allow-minimize`、`allow-toggle-maximize`、`allow-close`、`allow-is-maximized`。
- 新增窗口 API 或插件时，必须加**精确到方法**的 permission，并说明哪个前端调用点需要它。
- 禁止改成 `core:all`、`core:window:default` 之类的宽泛集合；禁止为了省事把 `windows` 改成通配。
- capability 变更属于需要审查的改动：在交付说明里单列"权限变化"。

## 3 CSP

`tauri.conf.json` 的 `security.csp` 目前是 `null`。这是原型的临时状态，不是默认允许：

- 引入远程图片、字体、iframe、外链脚本或任何网络请求前，先配置 CSP，并在 `npm run tauri dev` 与 `npm run tauri build` 产物中分别验证。
- 不得以"先让功能跑起来"为由长期留空，也不得在代码里用 `dangerousDisableAssetCspModification` 一类配置绕过。
- 新增 `connect-src` / `img-src` 时写最小域名集合，不用 `*`。

## 4 窗口

- 主窗口：`label: main`、1200×800、最小 900×620、居中、可缩放、`decorations: false`、`shadow: true`、`backgroundColor: #f7f8fa`。改动尺寸或装饰前确认页面在 900×620 下不溢出。
- 无边框窗口的拖拽区是顶部 40px（`.titlebar` 的 `data-tauri-drag-region`）。新增可拖拽区域必须同时确认不吞掉按钮点击。
- 窗口按钮只调 `@tauri-apps/api/window`：`minimize`、`toggleMaximize`、`close`、`isMaximized`、`onResized`。不要自造 IPC 通道。
- 前端用 `"__TAURI_INTERNALS__" in window` 判断运行环境；浏览器预览时 `TitleBar` 返回 `null`。新增仅桌面可用的 UI 必须做同样的降级，避免 `npm run dev` 白屏。
- 窗口监听必须成对释放：`const unlisten = await win.onResized(...)` → cleanup `unlisten?.()`，并用 `disposed` 标记防止异步回来时 setState 到已卸载组件。

## 5 平台与 unsafe

- DWM 圆角与边框色只对 Windows 生效，包在 `#[cfg(target_os = "windows")]` 内；macOS / Linux 不假设圆角存在。
- Win32 调用集中在 `apply_rounded_corners`；`unsafe` 块只包 `DwmSetWindowAttribute` 调用，注释写清属性编号与取值来源（`DWMWA_WINDOW_CORNER_PREFERENCE = 33`、`DWMWCP_ROUND = 2`、`DWMWA_BORDER_COLOR = 34`、`DWMWA_COLOR_NONE = 0xFFFFFFFE`）。
- 不新增无注释的 `unsafe`；不把文件 IO 或网络调用塞进 `unsafe` 块来"省错误处理"。
- 路径用 `std::path::PathBuf` / `Path::join`；平台判断用 `#[cfg(...)]` / `cfg!(...)`，不用 `cfg!(not(windows))` 代表 Unix。
- 写文件设权限（Unix `0o755`）只在确实需要可执行产物时做，并在说明里写出原因。

## 6 Rust 依赖与工具链

- `edition = "2021"`、`rust-version = "1.77.2"`。不要擅自升 edition、改 `rust-version`、或把 `tauri` 升到下一个大版本。
- 当前依赖只有 `tauri`（`features = []`）、`serde`、`serde_json`、`tauri-build`。新增 crate 前说明用途、许可证、体积与替代方案。
- 不引入第二个异步运行时，不在壳层引入数据库或下载库；这些属于后续架构决策。
- 改完运行：

```bash
cd src-tauri
cargo fmt --check
cargo check
```

工具链缺失时在说明里写"未运行"及原因，不得省略。

## 7 构建与产物

```bash
npm run tauri dev
npm run tauri build
```

- `beforeDevCommand` 为空、`devUrl` 固定 `http://localhost:5173`；改端口要同时改 `vite.config.ts`（或加 `server.port`）与 `tauri.conf.json`，否则窗口白屏。
- 因为 `beforeDevCommand` 为空，`npm run tauri -- dev` **不会**自动启动 Vite；先另开终端跑 `npm run dev`，再开窗口。
- `beforeBuildCommand` 是 `npm run build`，`frontendDist` 指向 `../dist`；不要改成 `pnpm` 或其它目录。
- `src-tauri/target`、`src-tauri/gen` 已被 `.gitignore` 排除，不要提交，也不要把其中的 schema 当源码改。
- 图标用 `npm run tauri icon <源图>` 生成到 `src-tauri/icons/`，不手改 PNG / ICO / ICNS。

## 8 标识与发布

- `productName: Turf Launcher`、`identifier: com.turf.launcher`、`version: 0.1.0` 属于发布标识。
- 改 `identifier` 或 `productName` 会导致安装目录、升级路径、用户数据位置变化，属于破坏性变更：先写 ADR，再改，并在说明中给出迁移影响。
- 当前没有接入 updater、签名、公证、自动更新。不得在文档或 UI 中声称支持。

## 9 验证

- 窗口相关改动必须在真实窗口验证：拖动区、最小化、最大化/还原、关闭、圆角、阴影、900×620 布局。
- 仅浏览器预览覆盖不到窗口 API；只跑 `npm run dev` 不算验证通过。
- 改动 capability 或 CSP 后，额外验证一次 `npm run tauri build` 产物，避免只在 dev 生效。
