---
name: AutoForge
version: alpha
description: >-
  AutoForge 桌面端设计系统 —— 温暖的「熔炉/余烬」主题，深色为默认。
  以 ember 橙为唯一强调色，Archivo + Noto Sans SC + JetBrains Mono 三字族，
  圆角柔和、阴影克制，所有颜色与尺寸均以 CSS 变量为唯一真源（src/index.css）。
  支持 dark/light 双模式 × 多套 palette 主题切换。

colors:
  # 强调色（ember / 主焦点）—— 默认主题「Claude 暖纸」深色为陶土橙，随 6 套经典主题自动切换
  ember: "#d97757"
  emberSoft: "#ea987c"
  emberDeep: "#b85c3e"
  emberText: "#ea987c"        # WCAG AA ≥4.5:1 语义前景文字色（亮色自动加深）
  onEmber: "#1c0f0a"          # 实心 ember 底上的前景文字/图标色（AA ≥4.5:1）
  molten: "var(--ember)"      # 克制纯色主按钮底色（无高饱和渐变）
  emberTint: "color-mix(in srgb, var(--ember) 14%, transparent)"
  emberTintStrong: "color-mix(in srgb, var(--ember) 23%, transparent)"
  emberBorder: "color-mix(in srgb, var(--ember) 40%, transparent)"

  # 语义状态色（仅用于状态表达，不作装饰；每个语义色均配 *-text / *-tint / *-border）
  green: "#52996d"
  greenSoft: "#78c294"
  greenText: "#78c294"
  blue: "#5c94cc"
  blueText: "#85b8eb"
  violet: "#9e86d4"
  violetText: "#baa5ea"
  red: "#d96256"
  redSoft: "#f08b80"
  redText: "#f08b80"
  amber: "#d49f3a"
  amberSoft: "#e8ba5f"
  amberText: "#e8ba5f"
  backdrop: "rgba(0,0,0,.54)" # 模态遮罩色（亮色模式自动减淡）

  # 表面层级（dark 默认，由深到浅：bg → surfaceActive）
  bg: "#191816"
  bg1: "#201e1b"
  bg2: "#262420"
  bg3: "#302d28"
  surfaceHover: "#38342e"
  surfaceActive: "color-mix(in srgb, var(--bg-3) 76%, var(--ember) 14%)"
  codeBg: "#131210"

  # 文本（由强到弱）
  text: "#f0ece4"
  text2: "#c2bab0"
  text3: "#999086"
  textFaint: "#756e65"

  # 描边
  border: "rgba(244,236,224,.09)"
  borderStrong: "rgba(244,236,224,.18)"

typography:
  display:
    fontFamily: '"Archivo", "Noto Sans SC", system-ui, sans-serif'
    usage: "页面标题 / 数字 KPI / 标志性强调，weight 700–800，letterSpacing 收紧"
  sans:
    fontFamily: '"Noto Sans SC", "Archivo", system-ui, -apple-system, sans-serif'
    usage: "正文与所有 UI 文案的默认字族"
  mono:
    fontFamily: '"JetBrains Mono", ui-monospace, "SFMono-Regular", monospace'
    usage: "代码、kicker/eyebrow、表单标签、chip、窗口标题等机械感文本"
  reading:
    fontFamily: '"LXGW WenKai", "Noto Serif SC", "Noto Sans SC", Georgia, serif'
    usage: "长文阅读面（会议室气泡正文 + 审计报告 .report）——温和楷体/衬线提升长文舒适度；标题用 display，代码用 mono"
  scale:
    # 默认桌面工作台密度（data-density="standard"），支持 compact / standard / comfortable 三档密度
    # 及全局字体大小调节（12px–20px，默认 14px，驱动 --font-scale 与 --chrome-scale，支持 Ctrl/⌘ + / - / 0）
    micro: { fontSize: "10px" }      # 徽标、密集 chrome
    caption: { fontSize: "11px" }    # 元数据
    label: { fontSize: "12px" }      # 辅助/次要文本
    control: { fontSize: "13px" }    # 输入框、按钮、tab
    body: { fontSize: "14px", lineHeight: 1.5 }  # 默认正文（compact: 12.5px / comfortable: 15px）
    title: { fontSize: "15px" }      # 行/卡片标题
    section: { fontSize: "16px" }    # 对话/区块标题
    heading: { fontSize: "17px" }    # 弹窗/报告标题
    pageTitle: { fontSize: "22px" }  # 设置/页面头
    metric: { fontSize: "26px" }     # KPI 数字
    display: { fontSize: "27px" }    # Dashboard hero
  leading:
    tight: 1.2
    snug: 1.35
    normal: 1.5
    relaxed: 1.6
    prose: 1.7

rounded:
  sm: "8px"
  md: "12px"     # --radius，默认圆角
  lg: "16px"
  xl: "22px"
  pill: "99px"   # chip / switch / 滚动条

spacing:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "14px"
  "2xl": "16px"
  "3xl": "18px"
  railWidth: "56px"   # 导航 rail (--rail-w，compact 50 / comfortable 68)
  listWidth: "clamp(240px, 18vw, 320px)"  # 列表栏 (--list-w，随视口流式伸缩)
  navWidth: "clamp(186px, 14vw, 236px)"   # 设置侧栏 (--nav-w，随视口流式伸缩)
  pageMax: "min(1800px, 100%)"            # 总览/交付/蓝图容器上限 (--page-max)
  headHeight: "48px"  # 页面顶栏统一高度 (--head-h，compact 44 / comfortable 56)
  titlebar: "38px"    # 自定义标题栏高度 (--titlebar-h，compact 34 / comfortable 44)
  winGutter: "16px"   # 窗口透明留白槽 (--win-gutter-val，compact 12 / comfortable 24，最大化归 0)
  winRadius: "14px"   # 窗口圆角 (--win-radius，最大化时归 0)
  zLayers: "dropdown 60 · sticky 20 · header 80 · popover 140 · modal 240 · reader 300 · toast 360"

elevation:
  shadowSm: "0 1px 2px rgba(0,0,0,.18), 0 1px 1px rgba(0,0,0,.10)"
  shadow: "0 6px 20px rgba(0,0,0,.18)"
  shadowLg: "0 24px 60px rgba(0,0,0,.34)"
  window: "0 0 0 1px rgba(255,255,255,.10), 0 10px 24px -10px rgba(0,0,0,.55), 0 2px 6px -2px rgba(0,0,0,.40)"
  windowGutter: "24px"   # 透明留白槽（--win-gutter），让无边框透明窗的 CSS 阴影有处可画；最大化时归 0

components:
  btn:
    backgroundColor: "{colors.bg3}"
    textColor: "{colors.text}"
    border: "1px solid {colors.borderStrong}"
    rounded: "{rounded.md}"   # 10px
    padding: "8px 14px"
    typography: "{typography.scale.control}"
    fontWeight: 600
  btnHover:
    backgroundColor: "{colors.surfaceHover}"
    border: "1px solid {colors.textFaint}"
  btnPrimary:
    backgroundColor: "{colors.ember}"
    textColor: "{colors.onEmber}"
    border: none
    elevation: "{elevation.shadowSm}"
  btnGhost:
    backgroundColor: transparent
    border: "1px solid transparent"
  btnDanger:
    textColor: "{colors.red}"
    backgroundColor: "rgba(219,90,64,.10)"
  chip:
    typography: "{typography.scale.caption}"
    fontFamily: "{typography.mono.fontFamily}"
    rounded: "{rounded.pill}"
    padding: "3px 9px"
    border: "1px solid {colors.borderStrong}"
    variants: "ember | green | blue | violet | red | amber（语义着色，去边框 + tint 底）"
  card:
    backgroundColor: "{colors.bg2}"
    border: "1px solid {colors.border}"
    rounded: "{rounded.lg}"   # 14–16px
    padding: "13px 14px"
  panel:
    backgroundColor: "{colors.bg2}"
    border: "1px solid {colors.border}"
    rounded: "{rounded.lg}"   # 16px
    headerBorderBottom: "1px solid {colors.border}"
  stat:
    backgroundColor: "{colors.bg2}"
    rounded: "14px"
    valueTypography: "{typography.scale.metric}"
    valueFontFamily: "{typography.display.fontFamily}"
    valueFontWeight: 800
  field:
    backgroundColor: "{colors.bg3}"
    border: "1px solid {colors.borderStrong}"
    rounded: "9px"
    padding: "9px 11px"
    labelTypography: "{typography.scale.label}"
    labelFontFamily: "{typography.mono.fontFamily}"
  fieldFocus:
    border: "1px solid {colors.ember}"
    elevation: "0 0 0 3px {colors.emberTint}"
  switch:
    width: "42px"
    height: "24px"
    rounded: "{rounded.pill}"
    offColor: "{colors.borderStrong}"
    onColor: "{colors.ember}"
  seg:
    backgroundColor: "{colors.bg3}"
    rounded: "{rounded.md}"
    activeBackground: "{colors.bg}"
    activeElevation: "{elevation.shadowSm}"
  railItem:
    size: "46px"
    rounded: "13px"
    color: "{colors.text3}"
    activeBackground: "{colors.emberTintStrong}"
    activeColor: "{colors.emberSoft}"
  mentionPop:
    backgroundColor: "{colors.bg2}"
    rounded: "{rounded.md}"
    rowRounded: "9px"
    rowHoverBackground: "{colors.surfaceHover}"
    note: "项目/Agent 选择与下拉的统一模式，替代原生 <select>"
---

# AutoForge 设计系统（DESIGN.md）

> 本文件是 AutoForge 桌面端 UI 的**设计契约**。所有页面（Dashboard / Conversations /
> Projects / Audit / Settings）必须遵守此处的 token 与组件规范。
> **唯一真源是 `src/index.css` 的 CSS 变量** —— 本文件描述其意图与用法，
> 新增 UI 一律引用变量，禁止硬编码颜色与字号。

## Overview

AutoForge 是一个「Human-Lite-in-the-Loop」自主软件工厂的 Tauri 桌面应用。
设计语言围绕一个隐喻：**熔炉（Forge）与余烬（Ember）** —— AI 在后台「锻造」代码，
界面呈现温暖、专注、克制的工业感，而非冷冰冰的工具或花哨的消费品。

核心气质：

- **温暖深色优先**：默认深色，所有中性色带暖橙倾向（不是纯灰/纯黑），营造炉火旁的环境感。
- **单一强调色**：只有 ember 橙是品牌色。绿/蓝/紫/红/琥珀仅作**语义状态**，不作装饰点缀。
- **类原生桌面壳**：macOS 风格红绿灯按钮 + 自定义标题栏 + 圆角窗口（14px），整窗带强阴影。
- **机械感细节**：等宽字体用于 kicker、标签、窗口标题、chip，带大字距与大写，呼应「工厂/终端」主题。
- **安静而非空洞**：留白充足、动效微妙（仅 rise 入场、typing 等少量），尊重 `prefers-reduced-motion`。

整体布局是经典三栏桌面结构：`titlebar` → (`rail` 68px ｜ `list-col` 300px ｜ `content` 自适应)。

## Colors

**强调色 — ember（主焦点）**：全局唯一强调色。实色用 `--ember`，前景文字用 `--ember-text`（已校验全 6 套经典主题 × 深/浅 ≥ 4.5:1），实心底上前景色用 `--on-ember`，主按钮统一走克制纯色 `--molten`（映射到 `var(--ember)`），背景着色用 `--ember-tint` / `--ember-tint-strong`，描边用 `--ember-border`。亮色模式下主色自动加深以保对比。

```
--ember #d97757   --ember-soft #ea987c   --ember-deep #b85c3e   --ember-text #ea987c
--molten var(--ember)   --on-ember #1c0f0a
--ember-tint color-mix(in srgb, var(--ember) 14%, transparent)
```

**语义状态色**：只在表达状态/类别时使用（成功、进行中、错误、信息……），不得当装饰色铺设。所有文字/图标前景统一走 `*-text`（而非裸 `--green/--amber/--red`），底色与描边统一走由 `color-mix()` 自动派生的 `*-tint` / `*-border`。

```
--green / --green-text 成功/已合并   --amber / --amber-text 进行中/待处理
--red / --red-text 失败/危险         --blue / --blue-text 信息
--violet / --violet-text 次级分类    （均配 *-tint 与 *-border 派生 token）
```

**表面层级（dark 默认 · Claude 暖纸）**：用层级而非边框堆叠来区分容器。由深到浅：

```
--bg #191816 → --bg-1 #201e1b → --bg-2 #262420 → --bg-3 #302d28
--surface-hover #38342e   --code-bg #131210
```
- `--bg` 内容区底；`--bg-1` 列表栏；`--bg-2` 卡片/面板；`--bg-3` 输入框/分段控件/按钮底。

**文本**：四级明度阶梯。`--text` 主文 / `--text-2` 次要 / `--text-3` 辅助、标签 / `--text-faint` 最弱、占位。

**描边**：`--border`（极淡，默认分隔）与 `--border-strong`（输入框、可交互边界）。

**主题机制**：`[data-theme="dark|light"]` × `[data-palette="claude|github|linear|catppuccin|nord|tokyo"]`（6 套经典流行主题 × 深/浅共 12 组，默认 `claude-dark`）。
每套 palette 完整重定义表面、文字、主强调色与语义状态色。**编写组件时只引用变量名，主题切换将自动生效**——
绝不在组件里写死十六进制色。

## Typography

三字族，各司其职：

| 字族 | 变量 | 用途 |
|------|------|------|
| Display | `--font-display`（Archivo） | 页面标题、KPI 数字、eyebrow、标志强调，weight 700–800 |
| Sans | `--font-sans`（Noto Sans SC） | **默认**：正文与一切 UI 文案，中英文混排 |
| Mono | `--font-mono`（JetBrains Mono） | 代码、kicker、表单 label、窗口标题、chip —— 带大字距 + 大写 |

字号阶梯（变量 → px）：`micro 10 · caption 11 · label 12 · control 13 · body 14 · title 15 · section 16 · heading 18 · page-title 24 · metric 28 · display 30`。
行高用 `--leading-*`（tight 1.2 → prose 1.7），正文默认 `--leading-normal 1.5`，气泡/长文用 relaxed/prose。

惯用搭配：
- **页面头/Hero**：`--font-display` + `--text-display/page-title` + 收紧字距（`-.01em`）。
- **KPI 数字**：`--font-display` weight 800 + `--text-metric` + `line-height: 1`。
- **kicker / 标签**：`--font-mono` + `--text-caption/label` + `letter-spacing .14–.18em` + `text-transform: uppercase`。
- **正文**：`--font-sans` + `--text-body`。

## Layout

应用壳为固定三栏 + 顶栏：

```
┌─ os-titlebar (44px, 毛玻璃, 红绿灯 + 居中 mono 标题) ─────────────┐
│ rail │ list-col │            content                              │
│ 68px │  280px   │           flex: 1                               │
└──────┴──────────┴────────────────────────────────────────────────┘
```

- **rail**（`--rail-w 68px`）：图标导航，48px 触达项，激活态用 `--ember-tint-strong` 底 + `--ember-text` 字 + 左侧 ember 指示条。弹出面板（如 OperatorPanel）打开时通过 `data-rail-paused="true"` 暂停悬浮展开。
- **list-col**（`--list-w: clamp(240px, 18vw, 320px)`，≤1040px 自动收窄为 `224px`）：会话/项目/需求/追踪列表，底为 `--bg-1`，含搜索框与 `list-title`（display 16px）。
- **页头统一高度**（`--head-h: 48px`）：`.chat-head` 与 `.audit-top` 统一高度；承载多行元数据的详情页头附加 `.audit-detail-head`（`min-height: var(--head-h); height: auto`）。
- **content**：主工作区，底为 `--bg`，承载页面内容。全宽/全屏下通过 `clamp()` 流式 token（`--page-max`、`--page-px`、`--thread-max`、`--measure`、`--doc-wide`、`.set-inner` 居中流式展开）与宽屏断点（`≥1600px` / `≥2100px`）自动适配 FHD / 2K / 4K 屏，避免写死窄宽度造成大面积留白；窄屏断点覆盖 `1180px` / `1040px` / `920px`。

间距尺度以 2/4 为基：常用 `gap` 6/8/12/14px，卡片 `padding` 13–18px，面板头 15×18px。
栅格：KPI 用 `repeat(4, 1fr)` + 12px gap；表单字段用 `1fr 1fr` + 12px gap（`.field.full` 跨整行）。

## Elevation & Depth

阴影克制、暖调、用于"浮起"而非装饰。四级：

```
--shadow-sm  细微浮起（分段控件 on 态、小卡）
--shadow     下拉/弹层/悬浮卡
--shadow-lg  模态/大弹层
窗口         hairline 描边环 + 柔和 drop + 贴地 contact（让窗口浮起、边界清晰）
```

> **窗口阴影机制**：窗口是无边框透明窗，CSS `box-shadow` 必须有 `.os-window` 四周
> 24px 的透明留白槽（`--win-gutter`）才能画出来，否则被窗口边缘裁掉、看起来扁平。
> 留白槽与圆角（`--win-radius`）在最大化时均归 0。**因此任何全屏 `position:fixed` 遮罩都要
> `inset: var(--win-gutter,0)` 并 `border-radius: var(--win-radius, 14px)`**（直接使用 `<Modal>` 组件即自动满足），
> 否则会盖住留白槽、让圆角窗口在弹窗打开时变成方角黑矩形。
> Linux WebKitGTK 对无边框透明窗无原生阴影，故统一走此 CSS 方案以保证三端一致。

深度优先用**表面层级**（bg → bg-3）表达，其次才用阴影。focus 态用 ember 光环
（`box-shadow: 0 0 0 3px var(--ember-tint)`）而非粗边框。毛玻璃仅用于 titlebar
（`backdrop-filter: blur(20px) saturate(1.4)`）。

## Shapes

圆角统一柔和：

```
--radius-sm 8   --radius 12（默认）   --radius-lg 16   --radius-xl 22   pill 99
```

- 窗口与 `#root`：14px。卡片/面板：14–16px。按钮：10px。输入框：9px。rail 项：13px。
- 全圆（pill）：chip、switch、状态 dot、滚动条 thumb。
- 头像 `.av`：13px 圆角方形（非圆形），右下角状态点带 2.5px 描边。

## Components

> 组件类已在 `src/index.css` 定义；新页面**复用类名**，不要另起炉灶写平行样式。

- **Button `.btn`**：bg-3 底 + border-strong 边 + 10px 圆角，control 字号 600。
  - `.btn-primary` 纯色 `--ember` 底 + `--on-ember` 高对比文字 + 轻量 `--shadow-sm`（页面主操作，每屏≤1个主按钮）。
  - `.btn-accent` 次级强调按钮（ember-tint 底 + ember-text 字，用于卡片内「保存」/行内操作，不抢占 `.btn-primary`）。
  - `.btn-ghost` 透明；`.btn-danger` 红色危险操作；`.btn-sm` 紧凑；`.icon-btn` 32px 方形图标按钮。
  - 全局键盘焦点环：`:focus-visible` 统一 `2px solid var(--ember)` + `outline-offset: 2px`。
- **Chip `.chip`**：mono 字 + pill 形 + caption 字号，语义变体 `.ember/.green/.blue/.violet/.red/.amber`（去边框 + tint 底 + `*-text` 字）。仅作行内短标签，**禁止拉伸为块级横幅**。
- **Callout `<Callout>` / `.callout`**：块级提示/警告/错误横幅（`info | success | warn | error | ember`），取代拉伸 `.chip` 与手写 `rgba()` 提示框。
- **Dot `.dot`**：状态小圆点，`.green/.amber/.red` 带光环，`.gray` 用于离线/禁用。
- **Card / Panel**：`.panel` = bg-2 + border + 16px 圆角 + `.panel-head`（带底分隔）。统计卡 `.stat` 用 icon|main|delta 网格（无图标时加 `.stat-no-icon`）。
- **Data Table `.data-table`**：高密度数据表，sticky 表头、等宽数字对齐（`.num` + `tabular-nums`）、行 hover 高亮。
- **Drawer `.conv-ctx-drawer`**：会议室右侧固定可折叠上下文抽屉，替代易误触关闭的超大下拉菜单。
- **Segmented `.seg`**：分段切换，bg-3 容器，激活段 `.on` 着 `--ember-tint-strong` 底 + `--ember-text` 字 + shadow-sm + ember 内描边（呼应 rail 激活态，保证各主题下选中清晰可辨）。**用它替代 tab 切换**。
- **Field `.field`**：纵向 label + 控件，label 为 mono 大写小字；输入 bg-3 + border-strong + 9px 圆角，focus 转 ember 边 + 光环。
- **Switch `.switch`**：42×24 pill 开关，开态 ember 底。
- **下拉 / 提及 `<Select>` / `.proj-select` + `.mention-pop` + `.mention-row`**：**唯一允许的下拉模式**，统一表单选择、项目选择、@提及、菜单。
- **Avatar `.av`** / **Window shell `.os-window/.os-titlebar/.traffic`** / **导航 `.rail/.rail-item`** / **空态 `.empty`**：见 `src/index.css`。
- **消息块**（会议室）：`md / code / file / image / artifact / quote_ref / file_written`，渲染于 `src/components/Block.tsx`，气泡用 `--bubble-me`（熔岩）/ `--bubble-them`。气泡底叠加极淡「报纸波点」网点纹理（`--paper-dot` radial-gradient，7–8px 网格，随主题自适应），正文用 `--font-reading` 阅读体，宽度上限 `max-width: 90%`。
- **长文档流**（`.bubble.doc`）与 **审核报告**（`.report`）：中性 `--bg-2` / 纸张波点纹理 + `--font-reading` + 正常字重 400 + `--text` 主正文色（标题与 `strong` 为 700，代码/日志 400）。
- **弹窗 / 模态 `<Modal>` & `<ConfirmDialog>`**（`src/components/Modal.tsx`）：统一 Portal 到 `.os-window`，使用 `.modal-mask`（`inset: var(--win-gutter,0)` + `border-radius: var(--win-radius,14px)` + `background: var(--backdrop)`）与 `.modal-card`。**禁止点击遮罩关闭弹窗**——关闭只走显式入口（右上角 `.icon-btn` ✕ 按钮 + 栈式 `Esc` 键，自动让位给已展开的 `.csel-pop`）。禁止使用浏览器原生 `alert()` / `window.confirm()`。

## 静态设计门禁（`npm run lint:design`）

每次前端 UI 改动后运行 `npm run lint:design`（`scripts/lint-design.mjs`），自动校验：
1. `src/index.css` 与 `src/**/*.tsx` 零未定义 CSS 变量；
2. 所有 `<Icon name="..." />` 均在 `src/components/Icon.tsx` 中注册；
3. 零原生 `<select>`、零 `alert()` / `window.confirm()`、零越界硬编码 `#hex`；
4. 全部 6 套经典主题 × dark/light 的文本、语义前景、主按钮与气泡对比度均满足 WCAG AA（≥ 4.5:1，faint ≥ 3.0:1）。

动效：入场 `.rise`（translateY 9px，.34s）、`typing` 三点、carousel 滚入。全部尊重
`prefers-reduced-motion` 与 `[data-motion="off"]`。交互过渡统一 .08–.18s。

## Do's and Don'ts

**✅ Do**

- 一切颜色、字号、圆角、阴影、间距都用 `src/index.css` 的 CSS 变量。
- 用表面层级（bg→bg-3）表达深度，强调只用 ember。
- 图标统一走 `<Icon name="..." />`（`src/components/Icon.tsx`）。
- 下拉/选择统一用 `proj-select + mention-pop + mention-row` 模式（参考 `Audit.tsx`）。
- kicker/标签/窗口标题用 mono + 大字距 + 大写，呼应工厂主题。
- 每屏至多一个 `.btn-primary` 主操作；语义色仅表达状态。
- 新增 block 类型时三处同步：`mock.ts` 类型、`Block.tsx` 渲染、Rust 侧 JSON。

**❌ Don't**

- ❌ 硬编码十六进制颜色或 px 字号（会破坏主题切换与一致性）。
- ❌ 使用原生 `<select>` 控件。
- ❌ 让弹窗/模态点击遮罩就关闭（遮罩层挂 `onClose`）；关闭只走 ✕ 按钮与 `Esc`。
- ❌ 引入第二个品牌强调色，或把语义色（绿/蓝/紫）当装饰铺设。
- ❌ 引入 MUI/Antd 等第三方 UI 框架（仅 React + 自有 CSS）。
- ❌ 用纯灰/纯黑中性色（本系统中性色一律带暖橙倾向）。
- ❌ 滥用阴影与动效；深度优先用层级，动效保持微妙且可关闭。
- ❌ 在页面组件里写死与 `src/index.css` 平行的新样式体系。

### 项目孵化

项目孵化复用 `.seg` 步骤、`.data-table` 清单、`.panel` 详情和 Modal。使用 `.inc-split` 随容器宽度切换双栏与单栏，`.inc-metrics` 分列显示需求、场景、存量与发布数据。选中行使用 ember 浅底，待核原因用琥珀语义色。间距由现有 row、card 和 btn 密度变量控制。

### 功能清单与项目学习

两种阅读模式共用项目孵化台的分段导航、筛选器和详情面板。`.reading-split` 在宽屏按 2∶3 显示目录和正文，窄屏将目录收至正文上方。`.reading-row` 用 ember 浅底与内侧标记表示当前项。已读、需复核和验收状态分别显示，阅读记录不代替审核决定。

### 生命周期工作区

主导航按工作台、需求、项目、会议室分区。分区导航复用 `.seg`。`.lc-split` 在宽屏并排显示任务与常用入口，窄屏按顺序堆叠。`.lc-directory` 汇总项目与环境，`.lc-row` 作为可聚焦的列表操作，`.lc-pre` 用于核对文件与部署脚本。间距与字号随工作台密度变化。部署尝试和成功版本分开显示，未知状态不使用成功色。
