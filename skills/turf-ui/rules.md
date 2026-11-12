# AI 生成 UI 代码的硬性规则

生成或修改 Turf Launcher 界面时逐条遵守。违反任何一条都会导致构建失败、视觉不一致或窗口行为异常。

## 事实来源

1. **类名先查再用**：新增类名前在 `src/index.css` 与 `src/styles/pages.css` 检索同名或近似类，避免重复定义与层叠冲突。
2. **颜色只用既有变量或新加变量**：允许 `var(--accent)` 等；新增色值先加到 `:root`。不得引入第二套色板或 Tailwind 调色板。
3. **组件 props 以源码为准**：`Select` 是 `value / options / onChange / ariaLabel? / placement? / triggerClassName?`；`Toggle` 是 `checked / onChange / label?`；`Segmented` 是 `value / options / onChange`。不要臆造 `className`、`size`、`disabled` 等不存在的 prop。
4. **不虚构 Tauri 能力**：新增窗口 API 前，确认 `capabilities/default.json` 是否已授权；未授权先加 permission，再写调用。

## 结构

5. **页面骨架固定**：外层 `<div className="page" ref={rootRef}>`，头部 `<header className="page-head">` 内放 `.page-title` 与 `.page-sub`。
6. **路由五处同步**：`types.ts` 的 `PageId`、`App.tsx` 的 `PAGES`、`App.tsx` 渲染分支、`Sidebar.tsx` 的 `NAV`、新页面文件。漏一处即死链或空白。
7. **组件提升有门槛**：只有两个及以上页面会用才放 `src/components/`；单页专用留在页面文件内。
8. **具名导出**：组件用 `export function Xxx`；只有 `App` 用默认导出。props 用 `interface`，不导出多余类型。

## 样式

9. **文件归属**：通用组件类进 `index.css`；页面专属类、页面响应式覆盖进 `pages.css` 末尾。
10. **类名前缀**：kebab-case，按块前缀（`page-` `launch-` `download-` `version-` `account-` `setting-` `nav-` `select-` `titlebar-` `row-`）。
11. **内联 style 仅限动态值**：禁用态透明度、动态尺寸；静态间距/颜色写 CSS；不用渐变。
12. **不引入样式方案**：不加 Tailwind、CSS Modules、styled-components、Sass、全局 reset 库。
13. **不改既有视觉基线**：字号基准 13px、页面标题 26px、按钮高 34px、卡片圆角 `var(--radius-lg)`、侧栏 76/188。需要改基线时单独说明影响面。

## 交互与状态

14. **按钮必须带 `type="button"`**：避免未来包进 form 时意外提交。
15. **图标按钮带 `aria-label`**：悬浮说明用 `title`；开关用 `role="switch"` + `aria-checked`。
16. **跨页状态放 `App.tsx`**：页面内状态留页面；不加 Context、不加 store。
17. **toast 走 `onToast`**：不新建浮层、不 alert、不 console 提示代替用户反馈。
18. **空态用 `EmptyState`**：列表无结果时给一句具体文案，`hint` 补下一步提示；不用空白或"暂无数据"占位图。`.empty` 仅保留给浮层内极窄场景。

## 动效

19. **首帧不闪**：首次挂载用 `gsap.set` 落到目标态（`firstRun` ref），不从默认态播进入动画。
20. **必须 cleanup**：`gsap.context` → `ctx.revert()`；单条 tween → `tween.kill()`；窗口监听 → `unlisten?.()`。
21. **只动 `opacity` / `transform`**：例外是侧栏宽度（既有实现）；不要新增 width/height/top/left 补间。
22. **时长与缓动统一**：0.14–0.55s，`power2.out` / `power3.out` / `power3.inOut`；不超过 0.6s。
23. **不用 `setInterval` 做逐帧动画**：用 `gsap.to(state, { onUpdate })` 或 CSS `transition`，二选一。
24. **同一属性不被两套机制控制**：CSS transition 与 GSAP 不要同时写同一个属性。

## 类型与构建

25. **不引入 `any` / `@ts-ignore` 过关**：先修类型；确实难以表达时用 `unknown` + 收窄，并在说明里写出原因。
26. **相对导入不带扩展名**：跟随现有主流写法；不要批量改旧文件。
27. **提交前必须通过**：`npm run lint` 0 error / 0 warning（新增代码），`npm run build` 0 error。
28. **不顺手格式化**：不重排整个文件、不改引号风格、不动无关 import。
29. **不引入新依赖**：图标只用 lucide-react；动画只用 gsap；确需新增先说明用途与体积，改变架构的依赖先写 ADR。
30. **不提交 `src-tauri/target`、`src-tauri/gen`、`dist`、`node_modules`**。

## 版本与发布

31. **版本号只由用户开口**：只有用户明确说「下一个版本 / 发新版本 / 提升版本号」时才修改 `Cargo.toml`、`tauri.conf.json`、`Cargo.lock` 的版本号并构建新安装包。
32. **一次修改不等于一个版本**：修复、UI 调整、接口改动、文档更新只保留改动内容，不自行 bump、不生成新版本包、不推送更新。
33. **误升版本要回退**：如果已经自行升版本，回退到用户当前版本，保留修复/新增内容，等用户指定下一个版本再统一发。
