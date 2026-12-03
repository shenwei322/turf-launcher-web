# 组件手册

现有组件全部在 `src/components/`，具名导出，无 UI 库依赖。改组件前先读源码确认行为。

## 1 组件清单

| 组件 | 文件 | Props | 行为要点 |
|---|---|---|---|
| `TitleBar` | `TitleBar.tsx` | 无 | 仅 Tauri 环境渲染；最小化 / 最大化切换 / 关闭；`data-tauri-drag-region` 拖动区 |
| `Sidebar` | `Sidebar.tsx` | `page` `collapsed` `accountName` `accountType` `accountTone` `onNavigate` `onToggle` | 76↔188 宽度折叠；标签淡出；箭头旋转；账户入口 |
| `Select` | `Select.tsx` | `value` `options` `onChange` `ariaLabel?` `placement?` `triggerClassName?` | 自定义下拉；点击外部 / Esc 关闭；菜单 GSAP 0.18s |
| `Toggle` | `Toggle.tsx` | `checked` `onChange` `label?` | 开关；滑块 `x: 0 / 16`，0.28s |
| `Segmented` | `Segmented.tsx` | `value` `options` `onChange` | 分段切换；选中态 `.on`；禁用项透明度 0.4 |
| `Modal` | `Modal.tsx` | `open` `onClose` `title?` `children` | 遮罩 + 面板；Esc 与点击遮罩关闭；内容交错入场 |
| `ToastHost` | `Toast.tsx` | 无 | 右下角全局提示；portal 到 `body`；3.6s 自动消失，悬停暂停，可点关闭；入口是 `lib/toast` 的 `pushToast` |
| `DownloadQueue` | `DownloadQueue.tsx` | `tasks` `onPause` `onResume` `onCancel` `onClear` `compact?` | 并发队列；按阶段排序；`compact` 用于页内弹层 |
| `LoadingState` | `LoadingState.tsx` | `label` `hint?` | 加载态；图标缩放 + 文案上浮；spinner 循环旋转 |
| `ErrorState` | `ErrorState.tsx` | `message` `onRetry?` | 错误态；图标回弹抖动 + 光环扩散；可带重试 |
| `EmptyState` | `EmptyState.tsx` | `label` `hint?` | 空态；图标缩放淡入 + 文案上浮；列表无结果统一用它 |
| `BackLink` | `BackLink.tsx` | `onBack` | 页头返回；悬浮时箭头左移 2px |
| `GrassBlock` | `GrassBlock.tsx` | `size?` `className?` | 等轴测草方块 SVG，纯内联，`aria-hidden` |
| `MorphIcon` | `MorphIcon.tsx` | `icon` `size?` `strokeWidth?` `className?` `title?` `duration?` | 图标切换时做 SVG path 形变；`icon` 传 lucide 组件，形变几何见 `lib/svg-morph.ts` |
| `ActionIcon` | `ActionIcon.tsx` | `active` `busy` `idle` `done?` `className?` `flashMs?` | 异步按钮图标：静息 → 进行中 → 勾选 → 静息，每次切换都形变 |
| `CopyActionIcon` | `ActionIcon.tsx` | `copied` `className?` `flashMs?` | 复制反馈：Copy → Check（强调色）→ Copy，复位定时器不受 `copied` 回落影响 |
| `PixelAvatar` | `PixelAvatar.tsx` | `tone?` `size?` | 8×8 像素头像，3 套配色按 `tone` 取模 |
| `AboutPanel` | `AboutPanel.tsx` | `onToast` | 设置「关于」整页：英雄区 / 版本信息 / 更新 / 依赖分组 / 参考项目；`system_info` 取 OS 与构建哈希，依赖清单是组件内静态表，需与 `package.json`、`Cargo.toml` 同步 |
| `SkinViewer3D` | `SkinViewer3D.tsx` | `skinUrl` `model?` `capeUrl?` `nameTag` `showNameTag?` `showCape?` `height?` `className?` | 基于 skinview3d 的 3D 皮肤预览；纹理需带 CORS（mc-heads 满足），离线账户用 `public/skins/default.png`；改尺寸必须走 `setSize()`，否则相机 aspect 不更新、模型会被拉长 |

## 2 各组件细节

### TitleBar

```tsx
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
```

- 非 Tauri 环境返回 `null`，浏览器预览没有顶部 40px 条。
- 动态 `import("@tauri-apps/api/window")`，避免浏览器端加载失败。
- 最大化状态由 `onResized` 同步；cleanup 里 `unlisten?.()`，并用 `disposed` 防止异步回调写入已卸载组件。
- 按钮是 46×40，关闭态 hover `#e81123`；新增窗口按钮要同步 `.titlebar-btn` 样式与 capability。

### Sidebar

- 结构：`.brand`（GrassBlock + 文字）、`.nav`（5 个 `.nav-item`）、`.sidebar-bottom`（账户 + 折叠按钮）。
- `NAV` 数组是路由与标签的唯一来源；新增页面必须在这里加条目。
- 首次渲染用 `firstRun` 直接 `gsap.set` 到目标态，之后折叠才播时间线。
- 文字元素带 `data-label`，折叠时透明 + 左移 6px；新增可折叠文字同样加 `data-label`。
- 账户头像用 `PixelAvatar tone={accountTone} size={28}`；头像容器 `.avatar` 固定 28×28、圆角 6px。

### Select

```tsx
<Select
  value={selected}
  options={[{ value: "1.21.4:Fabric", label: "1.21.4", hint: "Fabric", sub: "Fabric 0.16.10" }]}
  onChange={setSelected}
  placement="top"
  triggerClassName="hero"
  ariaLabel="选择版本"
/>
```

- `options` 的 `label` 是主文案，`hint` 跟在主文案后（弱化），`sub` 是菜单里的第二行。
- `placement="top"` 用于底部启动条（菜单向上弹，`.select-menu.up`）。
- `triggerClassName="hero"` 用于首页大号触发器（透明底、17px、无边框）。
- 菜单是绝对定位在 `.select` 内，不是 portal。父容器若 `overflow: hidden` 会被裁切；现有页面未触发，新增紧凑容器时注意。
- 只有 Esc 与点击外部关闭，没有方向键导航；不要声称支持键盘上下选择。

### Toggle

```tsx
<Toggle checked={verify} onChange={setVerify} label="启动前校验文件" />
```

- 视觉宽 38、高 22，滑块 16，位移 16px；`role="switch"` + `aria-checked`。
- 首帧 `gsap.set`，之后 `gsap.to`；没有 `disabled` prop，需要禁用态时在调用处控制并说明。

### Segmented

- 泛型 `<T extends string>`，`value` 必须属于 `options` 的 `value` 联合。
- 禁用项只做透明度与点击拦截，没有 `aria-disabled`；需要无障碍语义时补，不要留在半成品。

### ToastHost

- `pushToast(text, kind?)` 是唯一入口；省略 `kind` 时按措辞归类（失败 / 超时 / 不可用 → `error`，已 / 成功 / 复制 → `success`，其余 `info`）。页面通过 `onToast` 拿到它，不要另建浮层。
- 同文案同类型连点只保留一条并重新计时；列表最多 4 条，超出丢弃最早的。
- 停留 3.6s，底部进度条同步走完；`pointerenter` 暂停整条时间线，`pointerleave` 继续；点关闭按钮走 0.16s 退场。
- 宿主 portal 到 `document.body`，`z-index: 400`，高于弹窗（100）与下拉菜单（300）。

### GrassBlock / PixelAvatar
- 纯 SVG，`aria-hidden`，不加载外部资源；尺寸由 `size` 控制。
- `PixelAvatar` 只有 3 套配色，`tone` 取 `Math.abs(tone) % 3`；新增配色改 `PALETTES`，不要在调用处写颜色。

### MorphIcon / ActionIcon / CopyActionIcon

```tsx
<ActionIcon active={launching} busy={LoaderCircle} idle={Play} />
<CopyActionIcon copied={logsCopied} />
```

- `MorphIcon` 是底层：`icon` 传 lucide **组件**（`Play`，不是 `d` 字符串），切换时把旧图标的 path 形变成新图标。几何算法在 `src/lib/svg-morph.ts`，纯函数、可单独测。
- 可见层只有一条 `<path>`，另有一棵 `display: none` 的原型 svg 挂真实图标组件供读取几何，所以每个实例会多渲染一次 lucide 组件；列表里成百上千个图标不要用。
- `ActionIcon` 三态：`active` 为真显示 `busy`，回落时先显示 `done`（默认 `Check`）再回 `idle`，`flashMs` 默认 900ms。
- `CopyActionIcon` 的复位定时器在组件内部且不随 `copied` 回落清理；父级仍要把 `copied` 置回 false（略晚于 900ms），否则第二次点击没有 false→true 的跳变。
- `prefers-reduced-motion: reduce` 时直接落位，不飞；形变只由 `icon` / `active` 变化触发，不在 render 期间启动。

## 3 页面接口

| 页面 | Props |
|---|---|
| `HomePage` | `onToast` |
| `DownloadPage` | `onToast` |
| `VersionsPage` | `onToast` |
| `AccountPage` | `accounts` `activeId` `onToast` `onActivate` `onAdd` |
| `SettingsPage` | `onToast` |

页面统一从 `App.tsx` 接收 `onToast`；账户相关的读写状态在 `App.tsx`，页面不自行持有账户列表。

## 4 页面骨架模板

```tsx
import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";

interface ExamplePageProps {
  onToast: (message: string) => void;
}

export function ExamplePage({ onToast }: ExamplePageProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      gsap.from(".page-head > *", {
        y: 10,
        opacity: 0,
        duration: 0.4,
        stagger: 0.06,
        ease: "power3.out",
      });
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <div className="page" ref={rootRef}>
      <header className="page-head">
        <div>
          <h1 className="page-title">示例页</h1>
          <p className="page-sub">一句话说明这个页面做什么</p>
        </div>
      </header>

      <section className="card">
        <button type="button" className="btn primary" onClick={() => onToast("示例")}>
          操作
        </button>
      </section>
    </div>
  );
}
```

配套：在 `pages.css` 末尾加页面类；在 `types.ts`、`App.tsx`（`PAGES` + 渲染分支）、`Sidebar.tsx`（`NAV`）注册。

## 5 复用还是新建

| 场景 | 做法 |
|---|---|
| 两个及以上页面需要同一交互块 | 提到 `src/components/`，props 用 `interface` |
| 只在单页出现 | 留在页面文件内，用局部函数组件 |
| 只是视觉容器 | 直接复用 `.card` / `.row` / `.panel-*` 类，不抽组件 |
| 需要新交互原语（如折叠面板、弹窗） | 先说明与现有 `Select` / `Toggle` / `.add-pop` 的关系；必要时写 ADR，避免三套弹层并存 |

## 6 组件硬约束

- 不加 `className` 透传到已有组件（当前设计没有该 prop）；需要变体时用明确的类名 prop（如 `triggerClassName`）或新增变体类。
- 不在组件内部直接调 `App` 的状态；通过 props 回调。
- 组件不读 `window.location`；路由只由 `App` 处理。
- 组件不写 `console` 作为用户反馈；错误走 `onToast`。
- 改公共组件要在说明中列出调用点（`grep` 组件名）。
