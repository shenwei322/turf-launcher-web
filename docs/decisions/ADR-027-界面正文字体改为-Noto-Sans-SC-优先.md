# ADR-027 界面正文字体改为 Noto Sans SC 优先

状态：接受

## 背景

`body` 的字号是 13px，字体栈原本是 `"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", ...`。中文走微软雅黑 UI：字面偏窄、笔画细，13px 下整体发灰，标题与正文的字重对比也不明显。用户要求「换成好看的字体」。

约束：仓库禁止新增运行时依赖；`tauri.conf.json` 的 `security.csp` 仍是 `null`，远程字体要先配 CSP 且离线不可用，而启动器有离线场景。

## 决策

1. **把 `Noto Sans SC` 提到栈首，中英统一走它**，其余保留为回退：

   ```css
   font-family: "Noto Sans SC", "Segoe UI Variable Text", "Segoe UI",
     "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB",
     system-ui, -apple-system, sans-serif;
   ```

2. **不打包字体文件**：不加 `public/fonts`、不加 `@font-face`、不新增依赖。改的是系统栈优先级，体积代价为 0。
3. **保留 `font-synthesis: none`**：Noto Sans SC 提供了 Medium / Bold 等真实字重（实测 400/500/600 的墨量与宽度都不同），关闭合成后缺字重时只会回退到最近的真实字重，不会出现发虚的假粗体。原注释「中文字体没有可变字重」已不成立，同步改掉。
4. 等宽场景（`Cascadia Mono` / `Cascadia Code`）不动，它们是各自独立声明的 `font-family`。

## 后果

正面：

- 中文笔画更均匀、字面更饱满，13px 下的观感明显比雅黑扎实；字重层级（400 / 500 / 600）真正生效。
- 中文比雅黑略窄（同一串「设置 Glimmer 4096 MB」实测 135.25px vs 142.19px @13px），长标签更不容易挤压。
- 零体积、零依赖、零网络请求，离线行为不变。

负面：

- **效果依赖本机是否装了 Noto Sans SC**：没装的机器会直接回退到雅黑，观感与改动前一致；换机器字体不一致是这个方案的固有代价。
- 拉丁字符也由 Noto 承担，`Glimmer`、`Java`、版本号这类标识不再是 Segoe 的窄字形，比原来略宽略圆。
- 只改了字体族，没有为 Noto 的 x-height 重新调字号与行高；13px 下个别行看起来比之前更「满」，需要时再微调。
- 中文回退链里 `PingFang SC` / `Hiragino Sans GB` 只对 macOS 有意义，Windows 上不会命中。

## 备选方案

- **只换中文（西文仍 Segoe）**：`"Segoe UI Variable Text", "Segoe UI", "Noto Sans SC", "Microsoft YaHei UI"`。拉丁更锐利，但中西文字面混排时字重观感不齐，且用户已选统一方案。
- **打包 woff2 字体文件**：任何机器一致，但中文全量每个字重 4–6MB，安装包显著变大，还要处理字体授权与子集化；只打包拉丁子集又解决不了主要问题（中文）。
- **远程 `@font-face`（Google Fonts / 字体 CDN）**：需要先配 CSP，且离线时字体不可用，启动器场景不可接受。
- **不换字体，只调字重 / 行高 / 字距**：改动最小，但 13px 雅黑的笔画细是字体本身的问题，调参提升有限。

## 验证方式

- 浏览器实测 `getComputedStyle(document.body).fontFamily` 已是 `"Noto Sans SC", ...`，且 `.page-title` 继承了同一栈。
- 宽度探针：继承栈下的 `设置 Glimmer 4096 MB` 宽 135.25px，与纯 `"Noto Sans SC"` 完全一致、与纯 `"Microsoft YaHei UI"`（142.19px）不同，说明命中 Noto 而非回退。
- 字重实测（canvas，13px）：400 / 500 / 600 的墨量 83060 / 104316 / 129913、宽度 113.23 / 115.41 / 118.25，三段互不相同，600 与 700 相同 —— Medium 与 Bold 是真实字体。
- `npm run lint`：`Found 21 warnings and 0 errors`；`npm run build`：通过。
- 目视：浏览器 929×861（设置→启动器外观、首页）与桌面窗口 1080×720（设置→关于）两处，标题、行标签、按钮、徽标均无挤压、截断或错行。
- 未验证：未装 Noto Sans SC 的机器上的回退观感（本机已安装，无法直接复现）。
