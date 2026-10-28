# Turf Launcher · 界面原型

Minecraft 启动器的桌面界面原型。白色主题、无边框窗口、侧边栏可折叠，关键动效由 GSAP 驱动。

## 技术栈

- React 19 + TypeScript
- Vite 8
- Tauri 2（无边框窗口、DWM 圆角、自定义窗口按钮）
- Rust 下载引擎（reqwest + tokio，镜像、SHA1、断点续传、并发队列）
- Rust 启动器（Java 扫描、启动参数拼装、进程管理）
- GSAP（侧栏折叠、页面转场、下拉展开、启动进度）
- lucide-react（统一线性图标）
- 无 UI 组件库，样式为手写 CSS

## 运行

```bash
npm install

# 只调前端，浏览器打开
npm run dev

# 桌面窗口（无边框）：另开终端保持 npm run dev 运行
npm run tauri -- dev

npm run build            # 前端产物
npm run tauri -- build   # 桌面安装包
```

## 窗口

- `decorations: false`，没有系统标题栏
- 右上角只有三个自绘按钮：最小化、最大化/还原、关闭
- 顶部 40px 为拖拽区域
- Windows 11 上通过 DWM 开启圆角，并关闭窗口边框线

## 页面

| 路由 | 说明 |
| --- | --- |
| `#home` | 启动游戏：本地已安装版本列表 + 真实启动（Java 自动匹配） |
| `#running` | 运行游戏：真实进程 PID、运行时长、日志入口与结束进程 |
| `#download` | 下载中心：左侧分类（原版游戏 / Mod / 整合包 / 数据包 / 资源包 / 光影包）、最新版本卡片、正式版 / 预览版 / 远古版 / 愚人节版折叠列表、并发队列、暂停 / 继续 / 取消、独立下载窗口；版本列表整行点击进入详情页，可自定义实例名、选择 Fabric / Quilt 加载器并重复创建同版本的多个实例；资源类走 Modrinth |
| `#versions` | 实例管理：真实扫描本地版本、游戏目录、实例大小与修改时间；子页 `#versions/<tab>` = 概览 / Mod / 资源包 / 光影 / 世界 / 日志 / 设置，读取真实文件与日志 |
| `#account` | 账户管理：离线账户与微软账户（设备码授权）、切换、删除、真实 UUID |
| `#settings` | 设置：子页 `#settings/<section>` = 游戏与 Java / 下载与网络 / 启动器 / 日志与诊断 / 关于 |

## 动效

| 位置 | 效果 |
| --- | --- |
| 侧边栏 | 76 ↔ 188，标签淡出/位移，箭头旋转，图标内边距同步过渡 |
| 页面切换 | 内容淡入 |
| 首页 | 标题上浮、启动条从底部进入 |
| 版本下拉 | 菜单缩放 + 淡入，向上弹出 |
| 开关 | 滑块位移 |
| 启动 | 进度条与阶段文案，失败回落到待机 |
| 下载队列 | 首次出现时下移淡入，完成后可清除 |

## 下载

- 版本清单、版本 JSON、客户端 jar、库文件、资源对象来自 Mojang 与 BMCLAPI，逐文件 SHA1 校验后落盘到游戏目录。
- 断点续传：每个文件写 `.part`，中断后续传；已存在且大小匹配的文件直接跳过。
- 暂停保留临时文件，继续时补齐缺失；取消移除任务；单文件失败重试 3 次，不阻断其余文件。
- 下载源可切换：BMCLAPI（默认）/ 官方 / 自定义（需兼容 BMCLAPI 路径）。
- `download-queue` 独立窗口与页面共用同一队列，进度通过 `download://progress` 事件同步。
- 资源类（Mod / 资源包 / 光影 / 整合包）使用 Modrinth 公开 API，落盘到对应子目录。

限制：整合包只下载 `.mrpack`；进程退出后队列不保留；离线不可用。

## 加载器

- Fabric / Quilt：读取 Fabric 与 Quilt Meta 的 profile JSON，写入 `versions/<id>/<id>.json` 并下载全部依赖库，`inheritsFrom` 指向已安装的原版。
- 前置条件：目标原版版本必须已安装，否则提示先安装原版。
- 实例名：安装时写入详情页填写的实例名（默认取版本号，重名自动加 `-2`、`-3`），同一原版版本可创建多个不同实例。
- 加载器识别：按 `mainClass` 与 `libraries` 的包名判断，实例名可自由命名而不影响识别。
- Forge / NeoForge：需要运行官方安装器，当前不做自动安装。

## 启动

- 版本来源：扫描游戏目录 `versions/*/*.json`，与下载中心共用同一目录设置；游戏目录在实例页概览中显示。
- Java：按 `JAVA_HOME`、`PATH`、常见 JDK 安装目录、官方启动器 `runtime` 顺序扫描，读取 `javaVersion.majorVersion` 选满足要求的最低版本；也可在设置中手动指定。
- 启动参数按版本 JSON 的 `arguments.jvm` / `arguments.game` 拼装（旧版走 `minecraftArguments`），替换账户、资源、classpath、natives 占位符；Windows 下用 `javaw.exe`。
- `inheritsFrom` 会递归合并父版本：库按 `name` 去重覆盖，`arguments` 追加，其余字段子版本优先；classpath 使用父版本的客户端 jar。
- 账户来自本机账户配置：离线账户 UUID 由用户名按 Java OfflinePlayer 规则派生；微软账户走设备码授权，令牌到期前 5 分钟自动刷新。
- 游戏输出写入 `<游戏目录>/logs/turf-launcher.log`，Minecraft 自身日志仍在 `logs/latest.log`。
- 首页与实例页的启动按钮调用同一命令；运行页展示真实 PID、运行时长与工作集内存，结束进程会终止该 Java 进程。

限制：不做登录校验，进服会被服务端拒绝；微软登录使用公开客户端 ID，尚未用真实账户端到端验证。

## 说明

`src/data.ts` 仍保留少量原型数据：首页启动步骤文案与部分设置项。账户、实例资源、世界、日志与运行内存均来自 Rust 后端。
