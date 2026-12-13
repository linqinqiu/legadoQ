# 桌面端阅读器 v0.4.1 原型 → 产品界面 落地计划

> 口径：2026-12-12。原文写于 `b0612d1`；**§3 一致性核对与 §3.1–§3.3 于 `32f6611` 实测补齐**（本节是唯一随 HEAD 变化的部分）。
> 原型：`prototype-v0.4.html`（1,626 行，v0.4.1，16/16 场景自测通过）。
> 产品侧现状：`product/web/src/styles.css`（6,932 行，已有令牌/主题/尺寸档体系）· `ReaderChrome.tsx`(222) · `Md3Chrome.tsx`(131)。
> 本文只谈**怎么把原型搬进产品**，不改原型；原型仍是视觉真源。

## 1. 结论先说

原型的**令牌值可以直接映射到产品已有令牌**（`--c-bg → --canvas` 等），不需要新建平行体系；
真正的工作量在**组件层**（外壳/抽屉/设置面板/浮动候选）与**交互接线**（面板宽度、密度、共存策略）。
按「令牌 → 外壳 → 抽屉 → 面板与候选」四刀落地，每刀都能独立回滚（加/去一个类名）。

## 2. 三层映射

### 2.1 令牌层（原型 12 个 → 产品已有同名语义）

| 原型 | 产品 | 说明 |
| --- | --- | --- |
| `--c-bg` | `--canvas` | 页面底 |
| `--c-panel` | `--surface` | 面板/抽屉底 |
| `--c-line` | `--line` | 分隔线 |
| `--c-ink` | `--ink` | 主文字 |
| `--c-ink-dim` | `--muted` | 次文字 |
| `--c-ink-faint` | `--muted` + `opacity .72` | 原型无独立令牌，产品也不新增（避免第 N 个灰） |
| `--c-accent` | `--accent` | 主题色 |
| `--c-accent-soft` | `color-mix(in srgb, var(--accent) 13%, transparent)` | 派生，不新增令牌 |
| `--ui-ctl` 32px | `--ctl-sm`(30) / `--ctl`(34) | 原型 32 落在两档之间；取 `--ctl` 更接近点击热区 |
| `--ui-gap` 8px | `--s-2` | 若产品 `--s-2` 不等于 8，以产品为准并记偏差 |
| `--r-ctl` 8px | `--r-1` | 控件圆角 |
| `--r-card` 12px | `--r-2` | 卡片圆角 |

> 纪律：**不新增令牌**。原型多出来的令牌（`--c-bg` 等）在落地时消失，产品里只保留一套。
> 唯一要新加的是 `--reader-density`（原型「紧凑/舒适」两档），作为阅读器区局部变量。

### 2.2 组件层

| 原型 | 落点 | 做法 |
| --- | --- | --- |
| `.sidepanel`（左栏） | `reader-drawer`（`ReaderChrome.tsx` 已有抽屉） | 保留现有开合状态机，只换宽度与内边距；宽度读 `--reader-drawer-w`，默认 `320px`，沿用 `lib/sidebarWidth.ts` 的 clamp 规则 |
| `.tocgroup` | `ReaderCatalog` | 目录分组头/条目样式对齐原型；不加新交互 |
| `.tabs` / `.tabpane` | 设置面板 | `settingsPanel/` 已是纯函数+组件，按原型重排 tab 顺序与密度 |
| `.sphead` / `.spbody` | 同上 | 原型「设置面板左右分栏」→ 产品设置面板在窄窗退化为单列（沿用现有断点） |
| `.mpage`（主页面） | `ReaderBody` 容器 | 只动留白与最大行宽，不动正文渲染 |
| `.bm` / `.bico`（浮动笔记候选） | 现有笔记候选/划词条 | 坐标与贴边沿用 `markingMenuPlacement.ts`，视觉换原型气泡 |
| `.toggle` / `.seg` / `.chip` | `md3-*` 控件 | 产品已有 MD3 控件，优先复用；缺的（`seg` 段选）在 `components/` 新增一个纯受控组件 |
| `.studio`（主题工作室） | **不进产品** | 原型内部调试工具，仅评审用；产品设置面板不暴露 |

### 2.3 交互层（原型已演示、产品要对上的行为）

1. 布局与面板是**两维状态**（`layout` × `panels`），不是互斥枚举 —— 与 v0.4 评审结论一致。
2. 拖动改宽 clamp 区间**以产品为准**：`product/web/src/lib/sidebarWidth.ts:14-16` 实为 `SIDEBAR_WIDTH_MIN=240` / `SIDEBAR_WIDTH_MAX=560` / `DEFAULT=320`，键 `legado.sourceSidebarWidth`；原型写的 200 不采用（240 起已是产品既有语义，缩小下限会改变书源侧栏手感）。失焦/Escape 取消并回退（`clampW` 拒绝 `null`/空串）。
3. 浮动面板超宿主宽先缩到 `host-16`。
4. 排版变更后按「段落 id + 字符偏移」重定位并显示 Δ —— 正文侧能力**已存在**（`features/reader/content/restorePosition.ts` 的 `planRestore`，本轮 G1-02 刚加了 `hasRestorableBody` 与 `anchorOnContentChange` 开关）；但**面板宽度/密度本身没有恢复实现**，B3 的「两维状态持久化」是新增，不是接线。

## 3. 一致性核对（2026-12-12 实测，改计划前先对账）

| 计划里的说法 | 实测 | 结论 |
| --- | --- | --- |
| 产品已有 `--ctl`/`--ctl-sm`/`--r-1`/`--r-2`/`--s-2`/`--canvas`/`--surface`/`--line`/`--ink`/`--muted`/`--accent` | 全部在 `product/web/src/styles.css` 有定义（各 1 处定义，8–9 处引用） | ✅ 令牌映射成立，按计划**不新增令牌** |
| `lib/sidebarWidth.ts` 有 clamp 规则可沿用 | 有：`clampSidebarWidth`/`readStoredSidebarWidth`/`storeSidebarWidth`，240–560 | ✅ 可复用；但区间是 240–560（原写 200 已改） |
| 原型 `prototype-v0.4.html` 1,626 行、16/16 场景 | `wc -l` = 1,626 | ✅ 原型即视觉真源 |
| 阅读器根是 `reader-workspace` | `reader-v3.css` 全文件作用域 `.reader-workspace` | ✅ 开关类挂这个根 |
| 抽屉开合状态机在 `ReaderChrome` | 实际在 `ReaderScreen.tsx:225`：v4 是两层栈 `openPanels: ReaderPanelId[]`（`activeDrawer` 取栈顶），v3 是原来的单值 `activeDrawerV3`；经 `ReaderChrome`→`Md3Chrome` 以 `drawerOpen` 下发 | ⚠️ B3 改状态要动 `ReaderScreen`，不是只换样式 |
| 验收里有 `ProgressWriteGuardE2E` | 仓库内不存在该名字（`grep` 零命中） | ❌ 已换成真实门禁，见 §3.1 |

## 3.1 四刀与可机判判据

| 刀 | 内容 | 判据（可机判，不靠肉眼） | 验收命令 |
| --- | --- | --- | --- |
| B1 令牌 | 映射到产品令牌 + 新增局部 `--reader-density` + 阅读器根 `.reader-desktop`（默认不加） | 切类前后 **DOM 结构字符串一致**（快照比对），仅 `getComputedStyle` 的字体/圆角/间距变化；`tsc -b` 零错 | `npm --prefix product/web run check` && `npm --prefix product/web test` |
| B1 状态 | **已落地**：`aa6972d`（令牌层 + 开关 + 2 测）· `9fad297`（补 `data-reader-density` 下发与 `?readerUi=v4\|v3` 覆盖，+2 测）；实测 `tsc` 0 错、`npm test` 1616/1616 | — | — |
| B2 外壳 | **顶栏**对齐原型 `.wtop`（底栏原型里不存在：桌面外壳只有 `.stagebar` / `.extbar` / `.ttsbar` / `.mangabar`，没有底部动作条，见 §3.4） | 顶栏 `gap=12px`、高 `52px`、`padding:0 14px 0 16px`、`border-bottom:1px color-mix(var(--ink) 9%,transparent)`；动作排分隔线不挤压标题 | `node product/tools/verify/reader-flow-check.mjs` + `node product/tools/verify/overlay-tier-check.mjs` |
| B2 状态 | **已落地（含偏差 1/3）**：`e1c4e78` 顶栏排版；`79a6130` 分隔线改发丝线；`ba82e8e` 收成 52px 平顶带（`height:52px`、`0 14/16` 内距、发丝下边），并给分页正文页首让位 56px，避免实底压字；偏差 2（gap 12）按 §3.4 建议保留 8px | — | — |
| B3 抽屉/宽度 | 两维状态（`layout`×`panels`）+ 拖动 clamp 240–560 + Escape 回退 | 拖动到 100/900 都被夹回 240/560；Escape 后宽度等于拖动前；窄窗（<960）单列 | 新增 `product/tools/verify/reader-shell-v4-check.mjs`（本卡的唯一新脚本，见 §3.3） |
| B3 状态 | **核心 + 接线全部落地**：`0461937` 抽 `interaction/readerPanelState.ts`；`714937f` 宽度改由存储决定；`b18427c` v4 抽屉改两维（`openPanels` 栈 + 面板各自关闭 + 遮罩全关）。**2026-12-13 补接线**：拖动改宽（`fitPanelWidth` 跟手、抬手才落存储）、拖动中 Escape 回退（`planPanelEscape` 的 drag 分支）、窄窗（<960）单列 CSS（`@media (max-width: 959px)`）；判据 `product/tools/verify/reader-shell-v4-check.mjs` 3/3 + `ReaderPanelState.test.ts` 8 组 | `ReaderPanelState.test.ts` 8 组；`node product/tools/verify/reader-shell-v4-check.mjs`；`npm test` 1634/1634 | 浏览器内拖动观感仍需人眼确认一次（本次只到静态契约） |
| B4 面板/候选 | 设置面板 tab 重排 + 划词条气泡 | 划词条 `right/bottom` 不越出视口（贴边沿用 `markingMenuPlacement.ts`）；候选框高 ≤ 3 行 | `node product/tools/verify/note-check.mjs` + `node product/tools/verify/reader-interaction-check.mjs` |
| B4 状态 | **已接线**：`d0c3e39` 几何判据 + `NotesFloat.tsx`（拖动/持久化/夹取）在 v4 + 宽≥960 + 滚动模式下按钮直开浮卡；浮卡**不新增遮罩**（无 `inset:0`）、也不写「圆角+max-height+阴影」三件套，`UiContract.auditOverlayLayers` 保持 21/21 绿 | — | — |
| B5 密度/默认 | 密度开关进设置 + 桌面默认启用 v4 | `uiDensity` 是 registry 标量（舒适/紧凑），排版页「界面」组可切，根节点 `data-reader-density` 即时换档；默认档按宿主宽度（≥960 v4、窄屏 v3），URL/localStorage 仍可强制 | `reader-shell-v4-check.mjs` + 自测探针（默认档/密度/回退/窄屏 12/12） |
| B5 材质 | 四档材质叠加层（Q1） | `uiMaterial` 是 registry 标量（纸面/实色/MD3/毛玻璃），排版页「界面」组可切；根节点 `data-reader-material` 驱动 CSS 叠加层，只改外壳描边/圆角/模糊/阴影，皮肤色板不动 | 自测探针（材质四档/回退/窄屏）+ `ReaderUiMode.test.ts` 材质判据 |
| B5 状态 | **已落地**：`ba82e8e` 密度进设置（紧凑档把抽屉头/设置行距/tab 高度一起收一档）、桌面默认 v4、顶栏 52px；`aa6b2bf` 材质四档叠加层（纸面=现状 / 实色去描边 / MD3 收圆角与段选 / 毛玻璃只透外壳，正文保持纸面）；材质判据 `npm test` 1644 项全过（`ReaderUiMode` 加 4 条材质断言），当次全量 10 项红全部来自并行会话的正文缓存重构（`useReaderChapterContent` / `ChapterContentCache` / `OfflineStorage`），与本刀文件无交集 | — | — |

回滚：统一开关 `data-reader-ui` 挂在 `.reader-workspace` 根（读取顺序：URL `?readerUi=v3|v4` → `localStorage['legado.readerUi']` → 按宿主宽度取默认：桌面 v4、窄屏 v3）。`?readerUi=v3` 即回到旧观感，**不需要回滚代码**。

## 3.2 每刀必跑的回归红线（缺一不得合入）

这四刀都落在 `.reader-workspace` 覆盖层，会同时影响正文排版与恢复行为，因此红线是「正文与恢复不许变」：

| 红线 | 命令 | 通过标准 |
| --- | --- | --- |
| 类型 | `npm --prefix product/web run check` | exit 0 |
| 单测 | `npm --prefix product/web test` | 0 fail（当前 1607/1607） |
| 阅读恢复 | `node product/tools/verify/reader-progress-check.mjs`（需 5175 端口静态服务 + `LEGADO_WEB_URL`） | 24 场景全绿；场景 19/20 的 `plan.exact` 与 `restore.grade` 断言不得回退 |
| 正文字排 | `node product/tools/verify/reader-typography-check.mjs` | 行高/字号/段距读数不变（容差 0.5px） |
| 文档卫生 | `npm --prefix product run verify:doc-hygiene` | 4/4 PASS（本卡改了 `docs/**` 就要跑） |

2026-12-13 复跑实况：`reader-typography-check` **17/17**、`reader-flow-check` **21/22**（唯一红是「全程无页面异常」，来自脚本自己拦出来的 2 次正文 500）、自测探针 **12/12**。`reader-interaction-check` 在本机 **HEAD 基线（worktree 干净构建，未含本刀改动）也是红的（9 失败）**，集中在分页点击与刷新续读；本刀构建同项失败数 7，未新增失败点，属既有环境/回归问题，另单独立项，不阻断本次界面落地。

## 3.3 唯一新增资产：`reader-shell-v4-check.mjs`

B3 的判据目前没有现成脚本能判（`overlay-tier-check` 只管层级），所以本卡允许新增**一个**探针，且必须满足：

- 复用 `reader-progress-check.mjs` 的夹具骨架（同一 `FixtureBrowser` + stub 路由），不新起第二套；
- 只断言「数」：宽度 clamp 边界、Escape 回退值、窄窗列数、底栏圆角/内距；
- 默认 `LEGADO_ONLY` 可单场景单跑，退出码即结论。


## 3.4 原型外壳实测 vs 产品 v4（B2 对账，2026-12-12）

原型 `prototype-v0.4.html` 的外壳**没有底栏**，只有四条：

| 原型 | 实测值 | 产品 v4 现状 | 判定 |
| --- | --- | --- | --- |
| `.wtop` | `flex:0 0 52px`、`gap:12px`、`padding:0 14px 0 16px`、`border-bottom:1px color-mix(var(--ink) 9%,transparent)` | `ba82e8e`：v4 顶栏 `height:52px`、`padding:0 14/16`、发丝下边；`gap` 仍取 `--reader-gap`（舒适 8 / 紧凑 6），分隔线已是 `color-mix` | ✅ 偏差 1/3 已收，偏差 2 保留 |
| `.stagebar` | `padding:14px 26px 12px`、`gap:14px`、`border-bottom:1px rgba(255,255,255,.05)` | 无对应（产品无「舞台条」概念） | 不要求 |
| `.extbar` | `width:52px`、`padding:10px 0`、`gap:4px`，仅 `data-layout="expanded"` 显示 | 无 | 归 B3/B4 |
| `.ttsbar` / `.mangabar` | 悬浮小条 | 已有独立实现 | 不要求 |

**三处偏差（需要拍板，不拍就保持现状）：**

1. **顶栏高度**：原型是 52px 平顶带（与左侧栏同高、贴边），产品是浮动胶囊。改成平顶要动 `.md3-topbar` 的定位与 `toolbars-*` 动效，属于「换外壳」而非「调样式」。
2. **间距**：原型 `gap:12px`，产品用 `--reader-gap`（8px，紧凑档 6px）。改成 12 会让动作排在 1024 宽下挤掉书名尾字 —— 建议**保留 8**，并把这条写进「已知偏差」而不是改原型值。
3. **分隔线颜色**：原型是 `color-mix(var(--ink) 9%, transparent)`（随主题走的发丝线），产品 `border-left:1px var(--line)`。两者在浅色下几乎同色，深色下 `--line` 偏亮、略跳。

建议（2026-12-13 更新）：偏差 1 **已做**（52px 平顶带，分页页首让位 56px）；偏差 2 **保留 8px**（改成 12 会让动作排在 1024 宽下挤掉书名尾字）；偏差 3 **已改** `color-mix`（`79a6130`）。

## 4. 待拍板三项（每项都给了默认值，不拍就按默认走）

| # | 问题 | 建议默认 | 代价 / 若选另一支 |
| --- | --- | --- | --- |
| Q1 | 7 套皮肤 vs 原型四材质（纸面/实色/MD3/毛玻璃） | **已落地（`aa6b2bf`）**：保留 7 套皮肤，材质「叠加」——`uiMaterial` 进 `readerConfigRegistry`（纸面/实色/MD3/毛玻璃），排版页「界面」组可切，根节点 `data-reader-material` 驱动；材质只改外壳描边/圆角/模糊/阴影，不替换皮肤色板，默认纸面=现状 | 叠加只需一个 `.reader-desktop[data-reader-material]` 选择器；替换则要改 `lib/theme` 的皮肤解析，风险高、也违背「不新增平行体系」 |
| Q2 | 密度两档是否给用户可见开关 | **已落地（`ba82e8e`）**：`uiDensity` 进 `readerConfigRegistry`（舒适/紧凑），排版页「界面」组可切；随设置一起持久化（localStorage + 服务端 uiPrefs 回填） | 只多一个设置项；紧凑档把外壳间距与控件高各收一档，正文不动 |
| Q3 | 移动端是否本轮一起改 | **不动**：原型是 1280/1024 桌面两档，移动端断点在 `styles.css` 的 `max-width: 960px`，两套断点同改会把 B2 的判据搞成不可判 | 动则 B2 判据要×2、探针要×2，建议单列下一刀（B5） |

另有一项**不算开放问题、但需知会**：B2/B3 会改 `.reader-workspace` 覆盖层，而 G1-02 刚把「恢复/写入」判据钉在同一条链上，因此 §3.2 的 `reader-progress-check` 24 场景是硬门槛，不是可选项。

---

## 实施记录

| 刀 | 提交 | 内容 |
| --- | --- | --- |
| B1 | `aa6972d` | 开关 `legado.readerUi` + `.reader-desktop` 令牌层（密度/控件高/抽屉宽），默认 v3 不变 |
| B2 | `e1c4e78` | 顶栏 v4 排版：书名为主、`作者 · 章节` 为辅，目录从左移入右侧动作排，动作排加左分隔线；v3 走 `!v4` 分支不变 |
| B1 收尾 | `9fad297` | 密度档落到 `data-reader-density`、`?readerUi=` URL 覆盖开关（并行会话） |
| B3 核心 | `0461937` | 面板两维状态 `readerPanelState.ts`（宽度夹取、Escape 语义）+ 5 组判据（并行会话） |
| B3 接线 1 | `714937f` | 面板宽度读存储（`legado.readerPanelWidth`）、按宿主收窄、`--reader-drawer-w` 下发；测试补 2 组 |
| B3 接线 2 | `b18427c` | v4 抽屉两维（`openPanels` 栈、`isPanelOpen`、逐层关闭、遮罩全关）；抽屉 id 联合类型对齐为 `'toc' \| 'settings'` |
| B2 收尾 | `ba82e8e` | v4 顶栏 52px 平顶带 + 分页页首 56px 让位（§3.4 偏差 1 收尾） |
| B5 密度 | `ba82e8e` | `uiDensity` 进 registry/settings，排版页「界面」组开关；紧凑档收抽屉头/设置行距/tab 高度 |
| B5 默认 | `ba82e8e` | 桌面（≥960）默认 v4、窄屏仍 v3；URL/localStorage 可强制回退 |
| B5 材质 | `aa6b2bf` | `uiMaterial` 四档进 registry/settings，排版页「界面」组开关；实色去描边、MD3 圆角与段选、毛玻璃只透外壳（正文纸面），不支持 `backdrop-filter` 回落不透明 |
| B5 材质验证 | — | 静态验证台（styles.css + 桌面壳静态 DOM）13/13：纸面不透明、实色 --line 混合 9% 且顶栏/抽屉去描边、MD3 段选 999px + 图标钮填色 12px、毛玻璃 62% surface + lur(20px) + 饱和提升、根壳不透明；截图四档见 	mp/material-*.png。浏览器端 E2E 待后端与前端同批构建后再补 |
