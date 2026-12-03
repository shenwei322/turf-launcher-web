# CHECKPOINT_BATCH_1

状态：已提交

范围：迁移范围 (b) 的第一批 —— 为"自行解包 installer 跑 processors"建立解包层与纯函数层，并修正补全校验。**本批不改变加载器安装的运行时行为**，编排层在 Batch 2 接入。

## 原子包与结果

| 包 | 文件 | 性质 | 测试 | 结果 |
|---|---|---|---|---|
| P4 补全校验 | `src-tauri/src/download.rs` | 修改 | 5 个新增 | 通过 |
| P2 解包层 | `src-tauri/src/loader/profile.rs` | 新增 | 14 个 | 通过 |
| P1 processor 纯函数层 | `src-tauri/src/loader/processors.rs` | 新增 | 29 个 | 通过 |
| 挂载 | `src-tauri/src/loader.rs`（+2 行） | 修改 | — | — |

三个包文件互不交集，并行派发给 Translator 子代理，各自落盘后由主控统一编译与测试。

## 行为变化（本批已生效）

### 补全校验（P4）

- `job_missing`：有 `sha1` 即按 SHA1 比对，**去掉原 4MB 体积阈值**。
  - 修正的缺陷：客户端 jar 约 25MB，超过旧阈值，内容损坏但体积相同时被当成完好，"检查资源完整性"报绿而启动时崩溃。
- `plan_from_local_with`：接受同步取索引钩子。资源索引缺失时**当场获取并单轮展开对象**；取不到则退回原有的"入队索引下载任务"兜底。
- 展开逻辑提取为 `expand_asset_index`，两条路径共用，避免逻辑分叉。
- `preflight.rs` 仍调用无钩子的 `plan_from_local`，体检阶段不发网络请求，行为不变。
- `Settings.verify_files` 开关保留：校验全部文件会显著拖慢启动前体检，交给用户取舍。

### 新增但尚无调用方的层（P1 / P2）

`profile.rs` 与 `processors.rs` 的全部函数在本批结束时**没有任何调用方**，因此不改变任何运行时行为。Batch 2 接入。

## 验证（真实执行输出）

```
cargo fmt --check        exit 0
cargo test --lib         test result: FAILED. 130 passed; 2 failed; 11 ignored
```

- 编译错误：无。编译警告：无。
- 本批新增测试 48 个，全部通过。
- 与基线对比：基线 `129 passed / 2 failed` → 本批 `130 passed / 2 failed`。通过数 +1（P1 的一条真实缺陷在基线上被"未编译"掩盖），失败集合不变，**未引入新失败**。

回归用例（改动前会失败，现在通过）：

- `download::tests::job_missing_large_file_verifies_sha1` —— 大文件开启校验时按 SHA1 判定
- `download::tests::plan_from_local_with_hook_expands_objects_in_single_round` —— 索引单轮展开

## 既有的 2 个失败（与本批无关，未处理）

`instance::tests::isolated_flag_roundtrip`（`instance.rs:1046`）与 `instance::tests::resource_dir_follows_isolation`（`instance.rs:1085`）。

- 取证方法：`git stash -u -- src-tauri/src` 收起全部迁移改动，在干净基线上运行 `cargo test --lib instance::tests`，同样 2 个失败、同样行号，随后 `git stash pop` 恢复。
- 根因：产品行为已改为"所有实例一律按 `versions/<id>` 运行"（`game_root` 无条件返回实例目录），这两个测试仍断言已废弃的"未隔离"语义。
- 不在迁移分支上修，避免本批 diff 混入无关改动。已记入 `MAPPING_TABLE.yaml` 的 `preexisting_failures`。
- 说明：基线验证当时只跑了 `cargo check`，没跑全量测试，因此未能提前发现。

## 过程中纠正的问题

Translator 子代理无法编译，交付报告不等于验证。本批每包落盘后均由主控实际编译与运行，据此纠正：

1. **P2**：`InstallerBundle` 缺 `Debug`，测试里 `expect_err` 无法编译。加 `#[derive(Debug)]`。
2. **P1，规格歧义（主控的责任）**：
   - 主控给的规格写"把 `@` 及其后内容剥掉再解析"，字面上使 `g:a:1.0@` 成为合法坐标；P1 的函数忠实执行，但其测试断言为非法，两者矛盾。裁决：`@` 是类型后缀分隔符，写了却没有类型属于截断的损坏坐标，**判非法**，改函数。主控已在发回时说明是规格没写清楚。
   - 规格对"5 段坐标是否合法"表述清楚（合法，Forge 的 `jar` 字段会用到），但 P1 的一条测试随手用 5 段字符串当"非法"样例，断言与规格矛盾。裁决：函数对，改测试为 6 段。
3. **P1，越界但正确的决定（已接受）**：主控驳回"非法 maven 坐标原样保留"后，P1 顺带把"未闭合的 `[maven:` 标签"也改为报错，并如实报告了越界。理由相同（坏数据不应静默漏给 Java 进程），且有独立测试锁定。
4. **流程问题（主控的责任）**：P1 两次调用 `save-progress`，把全局进度文件覆盖成它的局部任务记录。原因是派发指令未写明禁令。已恢复全局进度；**后续派发 Translator 一律写明禁止调用 memory 工具**。

## 对后续批次的约束（供 Batch 2 遵循）

- `loader::install` 的签名与返回值语义**不可变**：它有两个调用方 —— `commands.rs` 的 `install_loader`，以及 `modpack.rs` 的 `ensure_base`（整合包安装，依赖返回值是真实磁盘目录名）。
- `processors::expand_arg` 的签名是 `Result<Vec<String>, String>`，编排层须处理其 `Err`。
- `MAPPING_TABLE.yaml` 固化了流程顺序、占位符、quoting 规则、库去重与主 jar 落盘位置，编排层实现前须查阅。
- 中断恢复靠**重跑安装**：已完成的 processor 因输出 SHA1 匹配被 `outputs_satisfied` 跳过。补全不负责跑 processors（与参考项目一致）。

## 未验证

- **`install_profile.json` 的真实数据形状未经真实文件验证**。本机没有现成的 Forge / NeoForge installer（`.tmp-verify` 目录不存在），P1 / P2 的规格来自文档与源码阅读。阶段五做真实安装时会直接暴露出入，届时按证据修。
- 未运行 `npm run lint` / `npm run build`：本批不涉及前端。
