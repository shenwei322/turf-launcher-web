# 规则索引

本目录是 turf-launcher-web 的规则集，`AGENTS.md` 是入口，`skills/` 是操作手册。

## 优先级

从高到低：

1. `AI_CONSTITUTION.md` — 硬规则，不可协商
2. `AI_POLICY.md` — 披露、责任、禁止项
3. `CONTRIBUTING.md` — 提交、注释、验证、审查
4. `FRONTEND.md` / `TAURI.md` / `DOCS.md` — 分层约束
5. `AGENTS.md` — 项目事实与命令
6. `skills/*` — 具体任务的操作步骤

冲突时高优先级覆盖低优先级；同层冲突以更具体、更接近代码事实的文件为准。

## 文件

| 文件 | 管什么 | 什么时候读 |
|---|---|---|
| `AI_CONSTITUTION.md` | 13 条硬规则 + 项目不可协商事实 | 每次作业开始 |
| `AI_POLICY.md` | AI 使用、披露、后果 | 交付前 |
| `CONTRIBUTING.md` | 提交信息、注释、验证命令、审查清单 | 提交与自检 |
| `FRONTEND.md` | React / TS / 样式 / GSAP / 数据边界 | 改 `src/` |
| `TAURI.md` | 窗口、capability、CSP、Rust、发布标识 | 改 `src-tauri/` |
| `DOCS.md` | docs 结构、ADR、README 同步 | 写文档或改行为 |
| `../AGENTS.md` | 目录、命令、已知坑、禁止事项 | 上手与排障 |
| `../skills/turf-ui/` | 加页面、加组件、调样式与动效的步骤 | 做 UI 任务 |

## 新增或修改规则

1. 先判断是不是硬规则：能被机器或人稳定检查的才写进 `AI_CONSTITUTION.md`；流程性内容放分层文件。
2. 规则必须写明适用路径与验证方式；没有验证方式的规则不写。
3. 改规则属于治理变更：在 `docs/decisions/` 补一条 ADR，说明动机、影响面、旧规则如何处理。
4. 不同时改规则和业务代码；两件事分开提交。
5. 规则里的事实（路径、命令、版本、端口）必须与仓库一致；改代码导致事实变化时，同批更新规则。

## 不写什么

- 口号、价值宣言、不可执行的"要重视质量"。
- 与仓库无关的通用编程建议。
- 复制自其它项目的工具链假设（pnpm、workspace、后端服务、CI 矩阵等本项目不存在的部分）。
