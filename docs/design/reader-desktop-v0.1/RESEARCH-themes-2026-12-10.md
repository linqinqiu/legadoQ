# 主题机制研究：MD3 / 毛玻璃 / 自定义主题

- 日期：2026-12-10
- 范围：只读研究 + 原型内验证；**不改产品代码**，不接 API/数据库。
- 用途：给「LegadoQ Web 重构 · D1 设计系统 / R1 阅读器原型」提供可选主题形态与可实施约束。

## 0. 口径与证据等级

| 等级 | 含义 |
| --- | --- |
| E1 | 上游源码原文（已下载到 `evidence/`，文件名为证） |
| E1′ | 本仓源码原文（`file:line`） |
| E2 | 官方规范/浏览器文档原文（URL） |
| E3 | 本原型实测（`capture.cjs` 断言输出，可复跑） |
| E4 | 二手描述（本文不使用 E4 下结论） |

数字口径：对比度一律 WCAG 相对亮度比（4.5:1 = AA 正文）；颜色取 `getComputedStyle`，不取设计稿标注。

## 1. 四家对照

| 维度 | readest（E1） | koodo-reader（E1） | LegadoQ 现状（E1′） | 材料规范（E2/E1） |
| --- | --- | --- | --- | --- |
| 主题组织 | `Themes{name,label,colors:{light,dark},isCustomizable}`，`${name}-${mode}` 矩阵（`readest-themes.ts:145-152`） | 预设「背景色 × 文字色」对，4×4（`koodo-themeList.tsx`） | 7 套皮肤，一套一组完整令牌，明暗写死在皮肤里（`styles.css:87-93`） | 角色令牌 + tone 阶（`mcu-scheme.ts:183-232`） |
| 预设数 | 11 预设 + default 可自定义（`:152-240`） | 4 背景 × 4 文字 + 取色器 | 7（浅色/纸黄/青竹/木兰/玫瑰/深色/石墨） | — |
| 令牌命名 | daisyUI：`--color-base-100/200/300|-content|primary|secondary|accent|neutral|info|success|warning|error`（`readest-daisyui-themes.ts`） | 组件内类名驱动，无全局令牌表 | `--canvas/--surface/--ink/--line/--accent/--page-bg…` + UI v4 圆角/间距令牌（`ui-v4.css:16-20`） | `primary/onPrimary/primaryContainer/onPrimaryContainer/surface/onSurface/surfaceVariant/outline/outlineVariant…` |
| 明暗 | 主题矩阵自带 light/dark 两套色 | 由预设背景色决定 | 皮肤即明暗（浅色皮肤无深色对应） | light：primary=tone40、container=90、surface=n1-99、onSurface=10；dark：80/30/10/90（`mcu-scheme.ts:183-232`） |
| 自定义 | 三角色 `BaseColor{bg,fg,primary}` × 明暗，运行时注入与构建期共用 `themeVariables()` | 取色器改背景/文字 | 无 | 由 tone 生成，禁止手填派生色 |
| 作用域 | `ThemeScope: 'library' \| 'reader'`，库与阅读器可各带主题 | 全局 | 全局 `.win[data-skin]`；阅读纸面另有一组 `--page-*` | 组件级 |

结论（可引用）：成熟阅读器的主题都在做「**色相预设 × 明暗**」矩阵，自定义收敛到 **2–3 个输入色**、其余派生；没有一家让用户逐项手填 15 个令牌。LegadoQ 现在是「7 套成品皮肤 + 阅读背景独立」，缺明暗维度和自定义入口。

## 2. MD3：机制与落地边界

- **角色映射**（E1，`mcu-scheme.ts:183-232`）：light `primary=tone40 / onPrimary=100 / primaryContainer=90 / onPrimaryContainer=10 / surface=n1-99 / onSurface=10 / surfaceVariant=n2-90 / outline=50 / outlineVariant=80`；dark `primary=80 / onPrimary=20 / primaryContainer=30 / onPrimaryContainer=90 / surface=10 / onSurface=90 / surfaceVariant=30 / outline=60 / outlineVariant=30`。该库版本**没有** `surfaceContainer*`/`surfaceDim/Bright`（新 MD3 角色），要用就得自己补 tone 映射，文档里必须标注「近似」。
- **形状标度**：MD3 形状阶 4/8/12/16/28（控件 12、卡片 16、全圆 999）。原型把「控件 12px、段选 999px、纸面 16px」做成可断言事实（见 §4）。
- **落地边界**：
  1. MD3 只作用于**壳层**（按钮、段选、标签、卡片、导航选中态、设置面板）；正文纸面仍是「纸+墨」，不套 MD3 表面色——否则阅读对比度会被材料色拖垮。
  2. 状态层（hover/press 叠加 8%/12%）用 `color-mix` 即可，别引整包 material-color-utilities；只有需要精确 tone 时才引。
  3. `--md-r` 这类几何令牌进 v4 令牌层，不要散落在组件。

## 3. 毛玻璃：机制与硬约束

- **机制**（E2，MDN `backdrop-filter`）：对元素**背后**像素做 blur/饱和等，元素自身背景必须透明或半透明；Baseline 2024（2024-09 起跨最新浏览器）。`backdrop root` 由根元素、`filter`、`opacity<1`、`mask` 等建立，模糊只到最近的 backdrop root 为止。
- **可读性硬约束**（E2，WCAG 1.4.3）：正文 ≥ 4.5:1。玻璃面板上的文字对比度取决于「面板色 × 背后内容」，是变量，不能靠设计稿一次性确认 → 必须**在实现里把正文层做成不透明**，玻璃只包外壳。
- **LegadoQ 落地方案**（E3 已验证）：
  - 外壳面板：`background: color-mix(in srgb, var(--surface) 62%, transparent)` + `backdrop-filter: blur(20px) saturate(150%)`；导航/目录/顶栏/工具条四处生效。
  - 正文：`.paper{background: var(--page-bg)}` 保持 **alpha=1**；`@supports not (backdrop-filter…)` 回落实色。
  - 氛围底：单靠 `rgba` 看不出模糊，需要一层封面/渐变底（原型用 `.artwall` 三个模糊光斑，纯 CSS，不引图片）。
  - 滚动性能未在本轮测（无长列表滚动场景）→ 实施前需在真实章节上测 FPS。

## 4. 自定义主题：2–3 输入色派生全令牌

派生规则（原型 `deriveTheme()`，与 readest 的 `contentColorFor` 同思路：内容色向黑/白混 80%）：

| 令牌 | 规则（浅 / 深） |
| --- | --- |
| `--surface` | bg 向白混 55% / 6% |
| `--surface-muted` | bg 向 ink 混 4% / 6% |
| `--line` | bg 向 ink 混 14% / 22% |
| `--muted` | ink 向 bg 混 36% / 30% |
| `--accent-soft` | accent 向 bg 混 86% / 78% |
| `--accent-ink` | accent 向黑混 18% / 向白混 28% |
| `--on-accent` | accent 对白 ≥3.2:1 取白，否则取 `#101613` |
| `--page-*` | 直接取 bg/ink/muted |

- 输入只有 **纸面底色 / 正文颜色 / 强调色 + 明暗**；其余全部派生，用户不可能调出「低对比度正文」。
- 持久化：`localStorage` 存 `{bg,ink,accent,mode}`（原型里是 `CT_KEY`，`capture.cjs` 与 `prototype.html` 用同一常量；产品侧应落在阅读设置项，随 profile 导出）。
- 导出：一键生成 `:root[data-theme="custom-*"]{…}` 的 CSS 变量块，方便实施时直接贴进令牌层。

## 5. 原型实测（E3，可复跑）

命令：`NODE_PATH=product/web/node_modules node docs/design/reader-desktop-v0.1/capture.cjs`

| 判据 | 阈值 | 实测 |
| --- | --- | --- |
| 15 个场景状态 | 全部匹配 | **15/15 ok** |
| 皮肤矩阵（11 套 × 正文/界面） | 均 ≥4.5:1 | **11/11 ok，0 失败** |
| 主题专项 | 0 失败 | **0（MD3/玻璃/自定义/持久化/导出）** |
| MD3 形状 | 按钮 12px、段选 999px、纸面 16px | **12px / 999px / 16px** |
| 玻璃 | 导航与目录 `blur(20px)`，alpha<0.95 | **blur(20px) saturate(1.5)，alpha 0.62** |
| 正文层 | alpha=1（任何材质） | **rgb(251,249,242)** |
| 自定义 | 纸面 `#eef6f0`、正文 `#24322b` | **生效；正文 12.18:1、界面 12.18:1** |
| 持久化 | reload 后仍生效 | **`--page-bg #eef6f0`、data-custom=1** |
| 导出 | 含 `--page-bg` | **通过** |
| 控制台/页面错误 | 0 | **0** |

## 6. 决策与未决

**已定**
- D1：主题 = 色相预设（可扩到 11）× 明暗，皮肤不再是「一皮一明暗」。
- D2：材质是**独立轴**（纸面/实色/MD3/毛玻璃），不塞进皮肤。
- D3：正文永远不透明；玻璃/材料只作用于外壳。
- D4：自定义只有三个色输入 + 明暗，派生全令牌，实时显示对比度并阻断 <4.5 的组合。
- D5：MD3 只用于壳层形状与状态层，不接管纸张。

**未决（需在实施前定）**
- U1：是否跟随系统深色（`prefers-color-scheme`）自动切明暗，还是只手动。
- U2：MD3 新角色（`surfaceContainer*`）不引库时如何近似；引 `material-color-utilities` 会不会超出前端预算。
- U3：玻璃在真实长章节滚动时的帧率；不达标则降级为「磨砂实色」（无 blur）。
- U4：自定义主题的存放位置（阅读设置 vs 全局外观）与多 profile 同步策略。
- U5：11 套预设是否太多；建议按「中性 3 + 彩色 3 + 高对比 2」收敛，由评审定。

## 7. 证据文件

| 文件 | 内容 |
| --- | --- |
| `evidence/readest-themes.ts` | readest 主题类型、11 预设、`themeVariables()`、`applyCustomTheme` |
| `evidence/readest-daisyui-themes.ts` | daisyUI 主题令牌生成入口 |
| `evidence/mcu-scheme.ts` | MD3 light/dark 角色 tone 映射（无 surfaceContainer） |
| `evidence/koodo-themeList.tsx` | 背景 4 色 × 文字 4 色 |
| `evidence/koodo-themeList-component.tsx` | 预设对 + 自定义取色器（441 行） |

上游来源：github.com/readest/readest（AGPL-3.0，`apps/readest-app/src/styles/themes.ts` 等）、github.com/troyeguo/koodo-reader、github.com/material-foundation/material-color-utilities；规范：developer.mozilla.org `backdrop-filter`、w3.org WCAG 1.4.3。**只借鉴机制与令牌形状，不复制代码与样式资产。**
