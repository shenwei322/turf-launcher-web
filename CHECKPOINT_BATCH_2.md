# CHECKPOINT_BATCH_2

状态：已提交

范围：迁移范围 (b) 的第二批，也是**唯一改变运行时行为**的一批 —— 把 Forge / NeoForge 安装从"运行官方 installer 进程"换成"自行解包 installer、落盘、下载缺失库、逐个执行 processors"。

## 原子包与结果

| 包 | 文件 | 性质 | 测试 | 结果 |
|---|---|---|---|---|
| P3 编排层 | `src-tauri/src/loader/install_forgelike.rs` | 新增（约 800 行） | 15 个 | 通过 |
| 接入与清理 | `src-tauri/src/loader.rs` | 修改（+16 −154） | — | — |
| 死代码清理 | `loader/processors.rs`、`loader/profile.rs` | 修改 | 各删 1 个测试 | — |

P3 依赖 Batch 1 的 P1 / P2 产出，是唯一剩余的包，无可并行的同级包，单包派发。

## 行为变化（本批已生效）

| | 改动前 | 改动后 |
|---|---|---|
| 安装方式 | 下载 installer → `java -jar --installClient` | 启动器自行解包并执行 processors |
| 版本目录 | 先生成 `<mc>-forge-<forge>`，指定实例名时再**复制**目录、改写 `id`、删源目录 | **直接**写到目标实例目录，无中间产物 |
| 前置检查 | 只查原版版本 JSON | 版本 JSON **和客户端 jar** 都必须存在 |
| 失败处理 | installer 进程退出码非 0 即报错，留下产物 | 回滚本次新建的文件；覆盖已有文件时恢复旧内容 |
| 中断恢复 | 无 | 重跑安装即可，已完成的 processor 按输出 SHA1 跳过 |
| `launcher_profiles.json` | 安装前补写空档案（installer 进程要校验它） | 不再需要 |

### 两个不可变的约束（均已保持）

- `loader::install` 的**签名与返回值语义不变**。两个调用方：`commands.rs` 的 `install_loader`、`modpack.rs` 的 `ensure_base`（整合包安装，依赖返回值是真实磁盘目录名）。
- `instance_name = None` 时返回的目录名与旧流程 installer 会生成的那个一致，`ensure_base` 的语义不变。

### 新增的前置检查及其原因

原版客户端 jar 必须存在（`versions/<mc>/<mc>.jar`）。

旧流程里 installer 进程会自己下载原版 jar，所以只查 JSON 就够。现在 `{MINECRAFT_JAR}` 是 processor 的**直接输入**（binarypatcher 读它来打补丁），jar 缺失时 processor 必然失败，且报出来的是 Java 侧难懂的错误。所以必须提前拦下并说清楚。

### 回滚的边界

| 情况 | 处理 | 原因 |
|---|---|---|
| 本次新建的文件 | 删除，并清理因此变空的父目录 | 不留半成品 |
| 覆盖已有版本 JSON | 恢复旧内容，**不删除** | 那本来就有，删了用户原有实例就坏了 |
| 已存在的实例目录 | 只覆盖版本 JSON，`mods` / `saves` 等一律不动 | 目录名就是实例名，用户的存档在里面 |
| 下载的库 | **不回滚** | 在共享的 `libraries/` 下，别的实例可能正在用 |
| 取消（Aborted） | 不回滚 | 返回 `Ok`，重跑可续上 |

## 验证（真实执行输出）

```
cargo fmt --check           exit 0
cargo check --lib --tests   exit 0, errors: none, warnings: none
cargo test --lib            test result: FAILED. 143 passed; 2 failed; 11 ignored
```

- 编译错误：无。**编译警告：无**（见"死代码清理"）。
- 本批新增 15 个测试全部通过，关键几条：
  - `rollback_restores_overwritten_file` —— 覆盖已有文件后能恢复
  - `rollback_does_not_remove_shared_libraries_dir` —— 不误删共享的 `libraries/`
  - `rollback_keeps_non_empty_dirs` —— 非空目录保留
  - `manifest_main_class_joins_continuation_lines` —— MANIFEST 续行拼接
  - `set_binpatch_writes_unquoted_path` —— BINPATCH 回写不带引号
- 与上一批对比：Batch 1 `130 passed / 2 failed` → 本批 `143 passed / 2 failed`。净增 13 个通过的测试（新增 15、删除 2，见下），**失败集合不变，未引入新失败**。
- `Send` 约束：`install_loader` 是 Tauri command，要求 future 为 `Send`。P3 无法编译、只能靠推理判断这一项，是它交付时最担心的点。实际编译**没有任何 `Send` 相关报错**。

### 既有的 2 个失败（与本批无关，未处理）

`instance::tests::isolated_flag_roundtrip` 与 `instance::tests::resource_dir_follows_isolation`。

断言内容与 Batch 1 记录的完全相同，只是**行号从 1046 / 1085 变成 1129 / 1168**。原因是 `instance.rs` 在工作区里被一份来源不明的改动插入了 83 行（见下一节），偏移量正好是 83。根因与取证方法见 `CHECKPOINT_BATCH_1.md`，已记入 `MAPPING_TABLE.yaml` 的 `preexisting_failures`。

## 过程中纠正的问题

### 1. 首次编译：8 个错误，3 类根因

P3 无法编译，交付报告里的"能编译"只是逐行人工核对。实际编译结果：

| 位置 | 错误 | 根因 | 性质 |
|---|---|---|---|
| `install_forgelike.rs:482` | E0382 borrow of moved value `rel` | 第 479 行 `join(rel)` 把 `rel` 移走，482 行又借用 | **产品代码，真 bug** |
| `install_forgelike.rs:652–667`（6 处） | cannot concatenate a byte string literal | `concat!` 对带转义的字节字面量做不了常量求值 | 测试 |
| `install_forgelike.rs:738` | E0599 no method `and` for `bool` | `bool` 没有 `.and()` | 测试 |

修法：`join(&rel)`；去掉 `concat!` 改用单个 `b"..."` 字面量；`.and(...)` 改 `&&`。均由主控发回 P3 修改，重新编译通过。那个产品 bug 被编译器拦下，**从未进入运行时**。

### 2. 主控的一处归因错误（P3 纠正）

主控向 P3 解释 `concat!` 报错时说"因为 `\r\n` 转义被当成表达式"。这是错的：同文件里其他同样带 `\r\n` 的 `b"..."` 字面量没有报错。带转义的字节字面量本身合法，真正的原因是 `concat!` 对它做不了常量求值。修法方向是对的，解释是错的。P3 拿证据指出了这一点，而不是顺着错误说法圆下去。

### 3. 规格给出的路径不可用（主控的责任）

主控给 P3 的规格里写了 `crate::download::transfer::Limits`，但 `mod transfer` 是 `download` 的**私有模块**，从 `loader` 写这个路径会 E0603。P3 实际用的是 `download.rs` 的再导出 `pub use transfer::Limits as DownloadLimits`。主控写规格时没有核实模块可见性。

### 4. 死代码清理

首次编译通过后剩 2 个 dead-code 警告，都是主控的规格造成的：

- `processors::quote_if_needed` —— 主控让 P1 实现它时写的理由是"保留给需要合成单个 argv 的调用方"，但那个调用方**并不存在**，编排层逐参传给 `Command::arg`。为假想需求写的代码。
- `profile::write_json` —— 主控让 P2 实现，但 P3 需要在写之前登记旧内容做回滚，原函数做不到，改用了 `Rollback::write`。

两个函数都只有"定义 + 自己的测试"，没有产品代码调用。**连同各自的测试一并删除**。项目规范要求不得提交讲不清的代码，留着会让人误以为存在两条路径。清理后通过数从 145 降到 143，正好是删掉的 2 个测试。

### 5. 其他清理

- `profile.rs` 的 `use serde_json::{json, Value}`：`json` 只在测试模块用得到，产品代码里是未使用导入。挪进 `#[cfg(test)] mod tests`。
- `loader.rs` 的 `required_java` 文档注释仍写"安装器是 java 程序"，现在跑的是 Forge 自带的 processor 程序，已不精确。P3 发现了这处但它在 P3 的允许改动范围之外，由主控改。

## P3 与规格的出入及主控裁决

| P3 的出入 | 裁决 |
|---|---|
| `transfer::Limits` 路径不可用，改用 `DownloadLimits` | 接受，是规格写错了 |
| 版本 JSON 没用 `write_json`，改走 `Rollback::write` | 接受，回滚需要在写前登记旧内容 |
| `install_installer` 内自造一个 `Mirror` | 接受。它的签名不能变、不接收 `mirror`，而 `download_job` 要求传。库条目全是 `Source::Url`，`Mirror::resolve` 对它原样返回，镜像设置不会被读到，行为等价 |
| `verify_outputs` 对畸形 `outputs` 条目跳过而非报错 | 接受。与 `outputs_satisfied` 一致。风险可接受：退出码校验仍在，且畸形 `outputs` 意味着 installer 数据已损坏，第 6 步解析 `data.BINPATCH` 时多半已拦下 |
| Legacy installer 不校验 Java | 接受。Legacy（1.12 及更早）没有 processors，不跑任何 Java 程序 |

## 工作区里来源不明的改动（未处置，需用户确认）

`commands.rs`、`instance.rs`、`lib.rs` 被改动了，内容是新增**实例重命名与复制**功能：

- `commands.rs`：新增 `rename_instance`、`duplicate_instance` 两个 command
- `instance.rs`：新增 `rename_instance`、`duplicate_instance`、`copy_dir_filtered`（+83 行）
- `lib.rs`：注册这两个 command

这不是本次迁移做的，也不是任何 Translator 子代理做的 —— 迁移任务里从来没有这个功能，P3 明确声明没碰这三个文件，主控核对过它的改动范围，说法可信。而 Batch 1 提交后主控核对过，`src-tauri/src` 当时是**干净的**。

结论：是**本会话之外**有人或别的会话在同一工作区写了它们。

处理：**未处置**。不是本迁移的改动，主控不提交也不丢弃，原样留在工作区。本批提交时按路径只添加了迁移的 4 个文件，已核对确认这三个文件未被带入。

## 未验证

- **未用真实的 Forge / NeoForge installer 跑过整条流程**。`install_profile.json` 的字段形状（`profileName`、`path`、`data.BINPATCH`、`processors[].jar` / `classpath` / `args` / `outputs`）仅来自文档与源码阅读。这是整个迁移最大的未知，需在阶段五用真实安装确认。若形状有出入，会在 `install_files` 里直接报错。
- 未运行 `npm run lint` / `npm run build`：本批不涉及前端。
- 真实安装时 processor 子进程的行为（退出码、输出文件）未经端到端观察。
