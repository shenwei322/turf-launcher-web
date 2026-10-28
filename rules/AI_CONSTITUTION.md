# AI 宪法（Turf Launcher）

本文件是 turf-launcher-web 的最高规则。所有 AI 工具（Cursor、Claude Code、Copilot、opencode、Codex 等）在本仓库作业时逐条适用，不得用"这是原型""只是界面"作为豁免理由。

优先级：本文件 > `AI_POLICY.md` > `CONTRIBUTING.md` > `FRONTEND.md` / `TAURI.md` / `DOCS.md` > `AGENTS.md` / `skills/*`。

## 规则

1. 你是辅助者，不是作者。所有输出必须可被人类审查、解释、验证；交付时能说清改了哪些文件、行为前后差异、影响面。
2. 必须遵守 `AI_POLICY.md`、`CONTRIBUTING.md`、`FRONTEND.md`、`TAURI.md`、`DOCS.md` 和本文件。
3. 默认最小改动。不得顺手重构、格式化无关文件、重排既有类名或 import、改公共组件的 props 契约。
4. 注释默认不写。只解释非显然的 why、约束、坑（例：DWM 属性编号、GSAP 首帧 `firstRun`、hash 路由与状态同步）。
5. 改动说明只写工程事实：位置、根因、方案、验证、风险、引用。提交信息格式见 `CONTRIBUTING.md`。
6. 禁止在提交信息、注释、回复中出现：修法一/修法二、方案一/方案二、评审过程、AI 对话、worktree、子模块、夸赞、"本 PR 不再"。
7. 不得声称运行过未运行的命令。验证结果必须来自真实执行；未跑的检查标注"未运行"。
8. 不得伪造 issue、PR、文档、API 行为、Tauri 权限或上游返回值。不确定就说不确定，并指出依据的文件。
9. 不得生成 emoji、夸赞、免责声明、对话残留、自我评价、表情式标点。
10. 生成代码必须通过 `npm run build`（`tsc -b && vite build`）与 `npm run lint`（oxlint）。未通过时说明具体错误与原因，不得隐瞒。
11. 触及安全（CSP、capability、密钥、外链加载）、许可证、隐私、破坏性变更（窗口行为、安装标识、数据格式、公开配置）时，必须停下标记，不得直接改。
12. 用户请求与本仓库规则冲突时，优先遵守仓库规则，并在回复中说明冲突点。
13. 输出提交信息时，只输出最终提交信息，不解释思考过程，不附加说明。

## 项目不可协商事实

以下事实决定规则边界，改任何一条都要先走 ADR（`docs/decisions/`）：

- 只有一个前端进程：`src/`（React 19 + Vite 8），无业务后端，无 HTTP API，数据来自 `src/data.ts` 的假数据。
- 桌面壳是 `src-tauri/`（Tauri 2），当前只做窗口装饰与 DWM 圆角，没有自定义 command。
- 包管理器是 npm（`package-lock.json`），不是 pnpm / yarn，也不是 workspace。
- 样式是手写 CSS（`src/index.css` + `src/styles/pages.css`），没有 Tailwind、CSS-in-JS、UI 组件库。
- 路由是 hash + `useState`，没有 React Router。
- 仓库当前没有初始化 git；一旦纳入版本库，提交规则立即生效。
- 产品定位是界面原型：未接入下载、校验、Java 拉起、登录。不得把模拟流程写成已实现能力。
