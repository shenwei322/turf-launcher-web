# 文档索引

最后更新：2026-12-04

## 规则

规则不在 `docs/` 维护，入口是仓库根目录：

- [`AGENTS.md`](../AGENTS.md) — AI 代理唯一入口
- [`rules/README.md`](../rules/README.md) — 规则索引与优先级
- [`skills/turf-ui/SKILL.md`](../skills/turf-ui/SKILL.md) — UI 操作手册

## 决策记录

- [ADR-001：治理规则体系（从 Qomicex.Tauri 适配）](decisions/ADR-001-治理规则体系.md) — 建立 `rules/`、`skills/`、`docs/` 三层结构，并裁剪为 turf 实际栈
- [ADR-002：下载与启动接入真实实现](decisions/ADR-002-下载与启动真实实现.md) — Rust 下载引擎、镜像与回退规则、进度事件、Java 扫描与启动参数
- [ADR-003：下载队列改为页内弹层](decisions/ADR-003-下载队列改为页内弹层.md) — 移除独立 `download-queue` 窗口，队列入口收敛到下载页弹层与任务数角标
- [ADR-004：首次启动检测便携目录](decisions/ADR-004-首次启动检测便携目录.md) — 可执行文件同级的 `Turf` 与 `.minecraft` 优先，首次启动自动创建，已有配置不迁移
- [ADR-005：启动器检查更新](decisions/ADR-005-启动器检查更新.md) — 关于页手动检查 GitHub Releases，只提示与跳转，不做自动安装
- [ADR-006：自建更新服务与管理后台](decisions/ADR-006-自建更新服务与管理后台.md) — Node + SQLite 服务端，账号密码登录的后台维护版本 / 公告 / 镜像源 / 统计，客户端改读自建接口
- [ADR-006：内核重构分批落地](decisions/ADR-006-内核重构分批落地.md) — 原地换内核，按七个方向分批，command 与前端协议保持不变
- [ADR-007：下载引擎分块续传与自适应分段](decisions/ADR-007-下载引擎分块续传与自适应分段.md) — 块位图续传、慢段二分、按主机配额、Range 能力缓存与主机降级
- [ADR-008：启动链路阶段化与参数边界去重](decisions/ADR-008-启动链路阶段化与参数边界去重.md) — 四阶段进度事件、JVM 参数分组去重、Java 决策链
- [ADR-009：实例 manifest 与启动补丁分离](decisions/ADR-009-实例-manifest-与启动补丁分离.md) — 存储态与启动态分模块、库按 group:artifact 覆盖、资源分类收口
- [ADR-010：整合包导入与格式边界](decisions/ADR-010-整合包导入与格式边界.md) — `.mrpack` 完整导入、路径与体积防线、CurseForge/FTB 明确不可导入
- [ADR-011：加载器 installer 统一与 CurseForge 导入](decisions/ADR-011-加载器-installer-统一与-CurseForge-导入.md) — `LoaderKind` 枚举分发、CF 清单与文件解析、下载地址回退
- [ADR-012：第三方账户与 authlib-injector 注入](decisions/ADR-012-第三方账户与-authlib-injector-注入.md) — `server` 字段透传、`-javaagent` 注入与 jar 缺失报错
- [ADR-013：启动阶段事件接入首页覆盖层](decisions/ADR-013-启动阶段事件接入首页覆盖层.md) — `watchGameStage` 订阅、阶段标签与进度
- [ADR-014：设置三层模型](decisions/ADR-014-设置三层模型.md) — 全局预设 + 实例覆盖 + 只读 Effective，启动链路只读 Effective
- [ADR-015：实例设置的读写命令](decisions/ADR-015-实例设置的读写命令.md) — `instance_settings` / `set_instance_settings`，空覆盖回到全局
- [ADR-016：信息架构重排的候选方案](decisions/ADR-016-信息架构重排的候选方案.md) — 合并首页与运行页、拆分下载与资源库、设置分层，状态为提议
- [ADR-017：第三方 Yggdrasil 登录](decisions/ADR-017-第三方-Yggdrasil-登录.md) — `authenticate` 登录、同 UUID 覆盖、地址与解析纯函数化
- [ADR-018：启动器自动更新与推送后台](decisions/ADR-018-启动器自动更新与推送后台.md) — 启动检查、强制 / 跳过、进度下载、SHA256 校验与替换重启；服务端迁到 `D:\api\shenv-update`
- [ADR-019：图标形变动画](decisions/ADR-019-图标形变动画.md) — 自实现 SVG path morph 几何层，`MorphIcon` / `ActionIcon` / `CopyActionIcon` 三件套，GSAP 驱动
- [ADR-020：整合包导入流程阶段化](decisions/ADR-020-整合包导入流程阶段化.md) — 导入任务进任务表、phase 扩成四段、终态收尾与失败清理、弹窗重做与取消
- [ADR-021：社区资源安装到实例](decisions/ADR-021-社区资源安装到实例.md) — 资源卡片/详情接入安装弹窗、依赖解析与逐文件入队
- [ADR-022：整合包自动建版本与下载入口收敛](decisions/ADR-022-整合包自动建版本与下载入口收敛.md) — 按清单自动准备原版与加载器、实例名自动去重、只保留「安装」入口
- [ADR-023：与 Qomicex 的融合边界与日志诊断](decisions/ADR-023-Qomicex-融合与日志诊断.md) — 选择性功能移植、日志规则诊断与基础误判修复
- [ADR-024：Java 21 的只读 ZIP 文件系统与 Fabric remap 预热](decisions/ADR-024-Java21只读ZIP与Fabric-remap预热.md) — 用 Java 17 生成 remap 缓存，Java 21 启动
- [ADR-026：图标去描边与方角化](decisions/ADR-026-图标去描边与方角化.md) — 补矢量源 `glimmer-icon.svg`，去掉深色描边、端点改径向平切，侧栏与任务栏统一为同一份绿色 G
- [ADR-027：界面正文字体改为 Noto Sans SC 优先](decisions/ADR-027-界面正文字体改为-Noto-Sans-SC-优先.md) — 系统栈调整而非打包字体，中英统一走 Noto，未装则回退雅黑
- [ADR-028：「设置 · 关于」改为分区信息页](decisions/ADR-028-设置关于改为分区信息页.md) — 新增 `AboutPanel` 与 `system_info` 命令，构建哈希由 build.rs 注入，自动检查更新做成真开关
- [ADR-029：全局字号上调一档](decisions/ADR-029-全局字号上调一档.md) — 316 处绝对 px 字号按映射表整体 +1px，`body` 13→14、页面标题 26→28，控件高度不动
- [ADR-030：下载中心密度与资源安装前置检查](decisions/ADR-030-下载中心密度与资源前置检查.md) — 版本行 92→64px、完成任务折叠、去重复按钮与计数、文件夹选择内联；新增 `disk_space` 命令与四项前置检查（兼容性/依赖/同名/空间）
- [ADR-031：下载入口收敛为「安装到实例」](decisions/ADR-031-下载入口收敛为安装到实例.md) — 资源详情的「下载到文件夹」降为次要文字入口「仅下载文件」，卡片安装按钮语义与图标统一
- [ADR-032：账户管理对齐 Qomicex 列表与详情](decisions/ADR-032-账户管理对齐Qomicex列表与详情.md) — 列表加筛选/搜索/星标，点行进入二级路由详情；引入 skinview3d 做 3D 皮肤，离线账户用内置默认皮肤；皮肤上传与披风明确未接入
- [ADR-033：Forge/NeoForge 改为自行解包 installer 并执行后处理步骤](decisions/ADR-033-ForgeNeoForge改为自行解包installer并执行后处理步骤.md) — 不再运行 installer 进程，由启动器解包、落盘、下载两组库、执行 processors 并按 `PATCHED_SHA` 校验主 jar；补全校验去掉 4MB 体积阈值；已用 Forge 1.20.1-47.4.0 真实 installer 验证，未实际启动游戏
- [ADR-035：外观 token 收敛与主题色全站生效](decisions/ADR-035-外观token收敛与主题色全站生效.md) — `:root` 补强调色/墨色三元组、毛玻璃四档、圆角五档；替换 64 处硬编码绿色与 79 处墨色，换主题色后全站跟随；补统一 `:focus-visible` 焦点环

## 验收

- [桌面手测清单](手测清单.md) — 下载、启动、实例、整合包、账户、前端六组需要真机环境的验收步骤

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
