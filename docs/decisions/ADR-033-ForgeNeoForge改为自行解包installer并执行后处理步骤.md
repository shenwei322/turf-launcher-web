# ADR-033：Forge/NeoForge 改为自行解包 installer 并执行后处理步骤

状态：接受

## 背景

Forge / NeoForge 安装此前下载官方 installer jar 后以 `--installClient` 运行其进程。进程内部做什么、失败在哪一步对启动器不可见，进度只有"安装器在跑"，且中途失败后无法增量补全。参考项目 Qomicex 的做法是自行解包 installer 并逐个执行 processors。

本项目这几块能力（下载、补全、加载器安装）已有真实实现，所以这是一次对照参考找差距的迁移，不是从零移植。范围定为两批：补全校验，以及 Forge/NeoForge 安装改为自行解包。许可边界沿用 ADR-023：Qomicex 为 GPLv3，只借鉴行为与流程，代码按本项目架构独立重写。

补全侧有一个已核实的缺陷：`job_missing` 开启校验时也只对不超过 4MB 的文件比对 SHA1，而客户端 jar 约 25MB，内容损坏但体积相同时会被当成完好，"检查资源完整性"报绿而启动时崩溃。

## 决策

1. **补全校验**：有 SHA1 就比对，去掉体积阈值。资源索引缺失时当场获取并单轮展开对象，取不到退回原有的入队兜底。体检阶段仍不发网络请求，`verify_files` 开关保留。

2. **安装方式**：`install_installer` 委托新增的 `loader/install_forgelike.rs`，由启动器完成 installer 进程做的事。`loader::install` 的签名与返回值语义不变，两个调用方（下载中心的 `install_loader`、整合包安装的 `ensure_base`）不受影响。

3. **流程**：解包 installer 读 `install_profile.json`、`version.json`、`data/client.lzma` → 版本 JSON 直接写到目标实例目录 → 落盘 `client.lzma` 并回写 `data.BINPATCH` → 把原版 jar 复制一份到实例目录作只读输入 → 下载两组库 → 按顺序执行 processors → 按 `data.PATCHED_SHA` 校验主 jar。

4. **新增前置检查**：原版客户端 jar 必须存在。此前 installer 进程会自己下载它，现在它是 processor 的直接输入。

5. **回滚边界**：只删本次新建的文件；覆盖已有版本 JSON 时恢复旧内容；已存在的实例目录只覆盖版本 JSON，不动 `mods`、`saves`；下载的库不回滚，因为在共享的 `libraries` 下。

6. **两组库都要下载**：`install_profile.libraries` 供 processor 使用，`version.json` 的 `libraries` 供游戏启动使用，互不包含。官方 installer 进程两组都下。

7. **无法解析的坐标原样保留**，这是 Forge 自身的规则。args 里本来就可能含不属于坐标的方括号内容。

## 后果

正面：

- 安装的每一步都由启动器执行，失败时能定位到具体步骤。
- 主 jar 按 installer 自己声明的哈希校验，不留缺主 jar 的实例。
- 版本 JSON 直接写到目标实例目录，不再有"先生成产物目录再复制"的中间步骤。
- 体积相同但内容损坏的大文件不再被当成完好。

负面：

- 兼容性责任从 Forge 官方的 installer 进程转移到本项目。installer 的内部格式随版本变化时，本项目需要跟着改。
- 真实数据形状只有 Forge 1.20.1-47.4.0 一份样本。字段在不同版本间并不一致：`path` 在该版本为 `null`，在源项目的测试夹具里 26.2 版本有值。
- 安装失败时已下载的库留在 `libraries/` 下，约数十 MB。
- 两条既有集成测试的夹具自身有缺陷，被新流程暴露后一并修正。
- Legacy installer（1.12 及更早）没有 processors，走同一条流程但不执行后处理，也没有校验产物的手段。

## 备选方案

- **保留官方 installer 进程**：改动最小，installer 由 Forge 官方维护，新版本兼容性由上游保证；但进度粒度粗、失败原因不透明、无法增量补全。用户选择改为自行解包。
- **运行官方 installer 并解析其输出以获取进度**：改动小，但输出格式无契约、随版本变化，且仍无法增量补全。
- **整仓合并参考项目**：功能最全，但构建、依赖、许可与双内核风险不可控。沿用 ADR-023 的结论，不整仓合并。

## 验证方式

单元测试与格式：

- `cargo fmt --check` 通过。
- `cargo check --lib --tests` 通过，零警告。
- `cargo test --lib` 结果 `150 passed / 2 failed / 11 ignored`。两个失败为 `instance::tests::{isolated_flag_roundtrip, resource_dir_follows_isolation}`，已在干净基线上复现，系迁移前既有的陈旧测试，与本决策无关。

真实安装（在隔离目录，未使用用户真实的游戏目录）：

- `TURF_TEST_GAME_DIR=<隔离目录> cargo test --lib install_forge_into_temp_dir -- --ignored --nocapture` 对 Forge 1.20.1-47.4.0 的真实 installer 通过，耗时 58.7 秒。
- 产物核对：`forge-1.20.1-47.4.0-client.jar` 存在且通过 `PATCHED_SHA`；`client.lzma` 与 universal jar 就位；版本目录含版本 JSON 与原版 jar 副本，副本 SHA1 与原版一致；`version.json` 声明的 29 个运行时库缺失数为 0；无 `turf-installer`、`launcher_profiles.json`、`.part` 残留。
- `launch::args` 的 `forge_arguments_expand_module_path` 对该实例通过，即启动链路能解析这份版本 JSON 并拼出 Forge 的模块参数。
- 回滚：在 processors 阶段制造的失败，事后实验目录里实例目录整个不存在、临时文件已清理。

回归测试的有效性：`expand_processor_args_resolves_placeholders_from_nested_data` 写成后以注入 bug 的方式确认它会失败，失败输出与真机上 Java 的报错一致。

未经真实验证：

- **未实际启动游戏进程**，只验证到启动参数拼装。
- NeoForge 未用真实 installer 验证。
- Legacy installer 未用真实 installer 验证。
