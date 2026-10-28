# 动效手册（GSAP）

项目所有动画由 GSAP 驱动，没有动画库抽象层，也没有全局动画开关。改动画前先读目标组件的 effect 与 cleanup。

## 1 现有动画清单

| 位置 | 触发 | 效果 | 时长 / 缓动 |
|---|---|---|---|
| `App.tsx` 页面容器 | `page` 变化 | 内容淡入 | 0.32s `power2.out` |
| `App.tsx` toast | 新 toast | 上浮淡入，停留 1.9s 后淡出 | 0.28s / 0.26s |
| `Sidebar.tsx` | `collapsed` 变化 | 宽度 76↔188、导航内边距、标签淡出位移、箭头旋转 | 0.42s `power3.inOut`；箭头 0.36s `power2.out` |
| `Select.tsx` | 菜单打开 | 菜单缩放 + 位移 + 淡入（上下 ±6px） | 0.18s `power2.out` |
| `Toggle.tsx` | `checked` 变化 | 滑块位移 16px | 0.28s `power3.out` |
| `HomePage.tsx` | 挂载 | 标题区上浮交错、启动条上浮 | 0.4s stagger 0.06；启动条 0.55s delay 0.14 |
| `HomePage.tsx` | 点击启动 | 进度 0→100 模拟，阶段文案切换 | 2.4s `power1.inOut`；完成后 1.8s 重置 |
| `DownloadPage.tsx` | 挂载 / 切分类 | 筛选条与列表行交错入场 | 0.4s / 0.38s，stagger 0.04–0.05 |
| `VersionsPage.tsx` | 挂载 | 筛选条、列表行、详情面板入场 | 0.4s / 0.4s / 0.52s |
| `AccountPage.tsx` | 挂载 | 标题、账户行、说明、添加浮层 | 0.4s / 0.42s / 0.5s / 0.18s |
| `SettingsPage.tsx` | 挂载 | 设置卡片交错上浮 | 0.5s stagger 0.06 |

`App.tsx` 的页面淡入与页面自身入场动画会同时发生；页面组件用 `key={page}` 重挂载，每次进入都播一次。

## 2 三种标准写法

### 2.1 首帧直接落位（无闪烁）

```tsx
const firstRun = useRef(true);

useLayoutEffect(() => {
  const knob = knobRef.current;
  if (!knob) return;

  if (firstRun.current) {
    firstRun.current = false;
    gsap.set(knob, { x: checked ? 16 : 0 });
    return;
  }

  gsap.to(knob, { x: checked ? 16 : 0, duration: 0.28, ease: "power3.out" });
}, [checked]);
```

StrictMode 下 effect 会执行两次：第二次 `firstRun` 已是 `false`，会多走一次补间，但目标值与当前值相同，无可见变化。新增动画要保证这种重复执行不产生叠加位移或重复计时。

### 2.2 局部上下文（页面入场、列表交错）

```tsx
useLayoutEffect(() => {
  const root = rootRef.current;
  if (!root) return;

  const ctx = gsap.context(() => {
    gsap.from(".row", { y: 12, opacity: 0, duration: 0.4, stagger: 0.03, ease: "power3.out" });
  }, root);

  return () => ctx.revert();
}, []);
```

- 选择器只在 `rootRef` 作用域内匹配，避免影响其它页面。
- `ctx.revert()` 会还原样式并杀掉补间；不要只写 `ctx.kill()`。

### 2.3 单条补间存 ref（可中断、可取消）

```tsx
const tweenRef = useRef<gsap.core.Tween | null>(null);

useLayoutEffect(
  () => () => {
    tweenRef.current?.kill();
    if (resetTimer.current) window.clearTimeout(resetTimer.current);
  },
  []
);
```

启动进度、倒计时、一次性反馈走这种模式。

## 3 时长与缓动口径

| 类型 | 时长 | 缓动 |
|---|---|---|
| 交互反馈（开关、菜单、悬浮态） | 0.14–0.28s | `power2.out` |
| 组件进入 / 浮层 | 0.18–0.36s | `power2.out` / `power3.out` |
| 页面 / 面板进入 | 0.32–0.55s | `power3.out` |
| 折叠、布局过渡 | 0.36–0.42s | `power3.inOut` |
| 模拟进度 | 1.5–2.5s | `power1.inOut` |

不要超过 0.6s；不要用 `linear` 做 UI 过渡（进度条模拟除外，用 `power1.inOut`）。缓动名只从上述集合选，新增前先看同类场景。

## 4 硬规则

- 只动 `opacity`、`transform`（`x` / `y` / `scale` / `rotate`）。例外：`Sidebar` 的宽度折叠是既有实现，不要扩散到其它布局动画。
- 不动 `box-shadow`、`filter`、`backdrop-filter`；这些属性逐帧重绘代价高。
- 同一属性不同时用 CSS `transition` 与 GSAP 控制。按钮 hover 用 CSS transition（`.btn` 已有），JS 只控制状态型动画。
- 不用 `setInterval` / `requestAnimationFrame` 手写补间；用 `gsap.to(state, { onUpdate })`。
- 动画只由挂载、状态变化、用户事件触发；不在 render 期间触发。
- 每个 effect 必须有 cleanup 或明确的"只播一次且组件随页面卸载"的理由。
- 新增动画要在浏览器与 `npm run tauri -- dev` 各看一次；StrictMode 下确认不重复播放、不叠加位移。

## 5 列表规模

当前假数据最多 24 条，stagger 无性能压力。接真实数据后若单次渲染超过约 35 条：

- 只对首屏条目播放入场，其余直接落最终态。
- 滚动容器内暂停列表时间线，停止滚动 200ms 后恢复。
- 不要对带 `backdrop-filter` 的元素批量做 stagger。

这三条来自大规模列表的已知踩坑，接入真实资源列表时再实现，不要提前写进原型。

## 6 反模式

| 反模式 | 后果 |
|---|---|
| `useEffect` 里做首帧 GSAP | 首帧闪烁（DOM 已绘制） |
| cleanup 缺失 | 切页后补间仍在跑，报已卸载组件 setState |
| `gsap.from` 作用于会被 React 重渲染的节点且无 context | 重渲染后样式残留 |
| 用 CSS 动画与 GSAP 同时改同一属性 | 抖动、覆盖、难以排查 |
| 在 `map` 回调里创建时间线 | 每条一个时间线，难以统一暂停或销毁 |
| 用 `setInterval` 推进进度 | 与 React 批处理叠加，帧率不稳，卸载后继续跑 |
