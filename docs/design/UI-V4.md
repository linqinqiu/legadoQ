# UI v4 —— 外壳统一层（2026-12-10）

这一层只做一件事：把「同一件事在不同页面长得不一样」收成一套。它不改配色（配色是 7 套皮肤的事），
不改阅读器（阅读器有自己的 `reader-v3.css`），只统一**页头、控件、卡片、空状态**这四样骨架。

## 1. 设计来源（都在 GitHub 上，逐个核过许可证）

| 来源 | 许可证 | 取了什么 | 没取什么 |
| --- | --- | --- | --- |
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | MIT | `--radius: 0.625rem` 的 0.6 / 0.8 / 1 / 1.4 阶梯；`background / foreground / muted / border` 四层令牌的分法 | 组件代码（本仓不用 Tailwind/Radix） |
| [radix-ui/colors](https://github.com/radix-ui/colors) | MIT | 灰要分「底 / 边 / 字」三档，不要一个灰走天下 | 12 阶色板本身（本仓已有 7 套皮肤） |
| [readest/readest](https://github.com/readest/readest) | **AGPL-3.0** | **只看界面截图**：书架用封面网格、阅读器 chrome 收成细条、设置按组分行 | 任何代码与 CSS —— AGPL 与本仓 GPL-3.0 不兼容 |
| [koodo-reader/koodo-reader](https://github.com/koodo-reader/koodo-reader) | **AGPL-3.0** | 同上，只作视觉参照 | 同上 |

许可证结论先写在前面：**AGPL 的两个阅读器只能看、不能抄**。能落进代码的只有 MIT 那两份的尺度与命名。

## 2. 尺度（写进 `--ui4-*`）

| 令牌 | 值 | 用在哪 |
| --- | --- | --- |
| `--ui4-ctl` | 32px | 所有按钮、输入框、选择器的行高 |
| `--ui4-r-ctl` | 8px | 控件圆角 |
| `--ui4-r-card` | 12px | 卡片、弹层、分组列表容器 |
| `--ui4-gap` | 8px | 同一行控件之间 |
| `--ui4-ring` | 2px accent 45% | 键盘焦点环 |

字号：页面标题 `clamp(24, 2.1vw, 30)` 衬线；书库首页那种 hero 单独一档 `clamp(28, 2.6vw, 34)`；
页面副标题 13px；分组标题 12px 灰字 + 0.06em 字距；正文控件 13px。

## 3. 八条规则

1. **一个页头**：标题（衬线）+ 计数/副标题（13px 灰）+ 右侧动作。不再有 23 / 28 / 34 / 40 四种标题。
2. **一个控件高度**：32px。原来主按钮 34、书架按钮 36、分栏 30、选择器 28 —— 一行里四种高度就是"乱"的来源。
3. **一个圆角**：控件 8px、卡片 12px。原来 5 / 6 / 8 / 9 / 10 混用。
4. **卡片静止不投影**：`--line` 描边 + `--surface` 就够；投影只在 hover / 真正浮起的层上出现。
5. **工具条分组**：主操作实底、次操作描边、纯图标动作进分段控件；不同组之间用 1px 竖线隔开。
6. **空状态不是卡片**：居中、宽度上限 560px、无边框无底色 —— 一个大白框里写两行字只会显得没做完。
7. **搜索框吃满一行**：设置页两栏时搜索框原来只有左栏宽，看起来像某一栏的内容。
8. **焦点环统一**：`:where(...)` 兜底，不覆盖组件自己更具体的 focus 样式。

## 4. 落地方式

`product/web/src/styles/ui-v4.css`，在 `main.tsx` 里排在 `styles.css` 之后加载（同特异度时后加载者赢），
全部是覆盖式规则，不改 class 名、不改 DOM 结构（书架「导入本地」只加了一个 `is-primary` 类）。

## 5. 第二轮：按 computed style 收口（2026-12-10）

第一轮截图只看得出"哪里别扭"，说不出差在哪。第二轮改成先在真浏览器里量 `getComputedStyle`，
只修量出来的偏差 —— 下面四条都是量出来的，不是看出来的。

| 现象 | 实测 | 修法 |
| --- | --- | --- |
| 升降序按钮比同排控件高 2px | `32×34`，`min-height` 被 `styles.css:4496` 的全局 `button { min-height: 34px }` 顶住 | 补 `min-height: var(--ui4-ctl)` |
| 书架布局分段控件高 2px | `28 + 2×2(padding) + 2×1(border) = 34` | `padding` 2px → 1px |
| 书源侧栏排序提示贴左边缘 | 容器 `x=0`，同栏其他元素 `x=16`（侧栏没有统一内边距，每个子块自己带 padding） | `.source-order-bar` 补 `padding-inline: 16px` |
| 发现页加载态是一块 1152×607 的淡色板 | `.explore-loading` 被 `flex: 1 1 auto` 拉满剩余高度 | 取消拉伸与底色，只留 `padding-block: 72px` 的居中转圈 |
| 「继续阅读」进度只剩一段悬空蓝线 | 轨道用 `--surface-muted`，与白卡几乎同色 | 轨道改 `color-mix(in srgb, var(--ink) 10%, transparent)`，深浅主题都成立 |
| 书源编辑器同一行左高右矮 | 选择器 53px、登录地址/链接验证/并发率 51px，同排其余 38px | `.source-field` 加 `align-content: start`（格子内三行不再按比例分掉多余高度）+ 控件钉死 38 |

反例记一笔，免得下次又去"修"：`.shelf-bar h1 small`（书架标题旁那个「4 本」）看着像上标，
量出来是 `align-items: baseline` + `gap: 9px`，位置本来就对；`.shelf-card-cover` 看着偏方，
量出来 153×203 ≈ 3:4。**先量再改。**
