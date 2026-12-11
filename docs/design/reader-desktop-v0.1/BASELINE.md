# 桌面端重构现状基线（阶段 0）

> 口径：2026-12-10，仓库 `E:\legado`，`git rev-parse --short HEAD` = **142598a**（"feat(ui): 书架与书库的可见改动 —— 纸封面、去重书名、入口卡"）。
> 所有行数用 `wc -l` 实跑，锚点用 `grep -n` 实取；本文只描述**现有实现**，不描述设想。

## 1. 工作区状态（重要）

`git status --porcelain` 显示工作区有并行任务未提交的改动，**不属于本次设计交付**，不得覆盖：

```
.cursorrules AGENTS.md CLAUDE.md GEMINI.md scripts/protocol-template.md
docs/{README,STATUS,STRUCTURE}.md product/CHANGELOG.md product/docs/restructure/facts.md
product/app/src/main/kotlin/io/legado/content/ContentProcessor.kt
product/app/src/main/kotlin/io/legado/data/BookshelfRepository.kt
product/app/src/main/kotlin/io/legado/http/ShelfRoutes.kt
product/app/src/test/kotlin/io/legado/{ArchitectureBoundaryTest,ReplaceRuleTest}.kt
product/tools/verify/{local-image-check,reader-flow-check,reader-progress-check}.mjs
product/web/src/styles.css
product/web/src/features/reader/{ReaderScreen.tsx,useReaderNotes.ts}
product/web/src/features/reader/content/{restorePosition.ts,selectionDraft.ts}
product/web/test/{Citation.test.ts,ReaderChapterEntry.test.ts}
product/docs/restructure/r1-reader-position-architecture.md
docs/engineering/audit/PROJECT_STATUS_AUDIT_2026-12-09.md（未跟踪）
```

本交付只新增 `docs/design/reader-desktop-v0.1/`（prototype.html / capture.cjs / shots / README / 本文），不碰上述任何文件。

## 2. 技术栈与构建（以脚本实际引用为准）

| 项 | 事实 | 证据 |
| --- | --- | --- |
| 前端 | React + Vite + TypeScript，node:test 自研 runner | `product/web/package.json`、`AGENTS.md §2` |
| 启动 | `npm start` → `product/start.mjs`，端口 1234 | 未改动 |
| 类型门禁 | `npm --prefix product/web run check`（tsc -b） | 同上 |
| 后端 | Kotlin/Ktor，`product/app` | 本次设计不涉及 |

## 3. 现有前端资产（原型继承对象）

### 3.1 全局外壳
- `product/web/src/main.tsx`（846 行）：入口、路由壳、主题/皮肤挂载。
- **阅读器是整屏态**：`app/pages.tsx:66-68` 的 `case 'reader'` 直接 `return null`，注释「由宿主在进入外壳之前单独渲染」——即阅读器**没有**全局 rail/页头；桌面工作区的左侧导航属于提案。
- `product/web/src/styles.css`（**6913 行**）：全站基础样式与 7 套主题令牌，`@media (min-width: 960px)` 在 **1558** 行；宽屏隐藏底部导航的注释在 6428 行。
- `product/web/src/styles/ui-v4.css`（**385 行**）：2026-12-10「外壳统一层」，只统一页头/控件/卡片/空状态。
- `docs/design/UI-V4.md`（94 行）：UI v4 八条规则与取值来源（shadcn/radix MIT 取值；readest、koodo 为 AGPL，**只看不抄**）。

### 3.2 阅读器（视觉重构的主战场）
- `features/reader/ReaderScreen.tsx`（**2331 行**）：状态中枢（正文渲染/分页/TTS/漫画/导航），是本轮最需要**先定边界**的文件。
- `features/reader/reader-v3.css`（**296 行**，头注释 2026-12-09）：阅读器 v3 外观层，只覆盖 `.reader-workspace` 之下；颜色全走主题令牌，发丝线用 `color-mix` 现算。
- 展示组件：`ReaderChrome` / `ReaderBody` / `ReaderOverlays` / `ReaderCatalog` / `ReaderHeader` / `ReaderSheet` / `VirtualChapterList` / `ReaderContentSkeleton` / `ReaderImageLightbox` / `ReaderStatsDialog` / `Md3Chrome`。
- 状态与纯函数：`useReaderChapterContent` / `useReaderPositionJump` / `useReaderNotes` / `useReaderBookmark` / `useReaderPageTurn` / `useReaderProgress` / `usePaginationMeasurement` / `useReaderCacheStatus` / `useReadingLog` / `useReaderAutoTurn`；纯函数目录 `interaction/` `content/` `core/` `notes/` `tts/` `settingsPanel/`。
- 设置面板（真实标签页）：`settingsPanel/TypographyTab`、`ColorTab`、`BackgroundLibrary`、`BehaviorTab`、`SkinModal`、`ReaderSettingsSheet`。
- **没有独立「沉浸布局」开关**：只有 `toolbarsVisible` + `.toolbars-open/.toolbars-hidden`（`ReaderScreen.tsx:2144`、`styles.css:6422-6423`）；standard/expanded/focus/immersive 四态是原型新增抽象。
- **底栏**：`.md3-bottombar` 容器常驻，961px+ 只隐藏 `.md3-actions-row`（`styles.css:6428-6433`，与注释「整条不渲染」不一致）。

## 4. 设计令牌（原型逐条照抄，不另立一套）

- 主题令牌：`styles.css:87–93` 的 7 套 —— `.theme-light` / `.theme-paper` / `.theme-dark` / `.theme-qingzhu` / `.theme-mulan` / `.theme-meigui` / `.theme-shimo`，变量族 `--canvas/--surface/--surface-muted/--ink/--muted/--line/--accent*/--danger/--shadow`。
- 尺寸令牌：`ui-v4.css:16–20` —— 控件高 `32px`、`--ui4-r-ctl: 8px`、`--ui4-r-card: 12px`、`--ui4-gap: 8px`、`--ui4-ring` 2px accent 45%。
- 阅读纸面：现有实现只有「正文排版令牌」（字号/行距/字体），没有独立的纸面底色令牌；原型新增 `--page-bg` / `--page-ink` / `--page-muted` 仅**演示**独立皮肤控制，接入时需在 `styles.css` 令牌区新增，不改已有变量语义。
- 主题机制现状（v0.2 研究结论，见 `RESEARCH-themes-2026-12-10.md`）：现有 7 套皮肤**每套自带明暗**，没有「色相 × 明暗」矩阵，也没有自定义入口；原型的做法是「预设皮肤 × 材质轴（纸面/实色/MD3/毛玻璃）× 三色自定义」，材质与皮肤互不覆盖。
- 玻璃材质约束（实施红线）：只允许作用于导航/目录/顶栏/工具条，正文 `.paper` 背景必须 alpha=1；`backdrop-filter` Baseline 2024，旧内核走 `@supports` 回落实色。
- 可调面板契约（已存在，`lib/sidebarWidth.ts:14-47`）：书源侧栏 `DEFAULT=320 / MIN=240 / MAX=560`、键 `legado.sourceSidebarWidth`、`clampSidebarWidth` 对 NaN 回落、读取失败回落、写入后 `pushUiPref('sidebar-width')` 上行。阅读目录**没有**宽度偏好；原型按同一语义用 `200/260/360` 做候选。

## 5. 真实断点

`styles.css` + `reader-v3.css` 中 `max-width: 640/720/960px` 规则共 **25** 处（`grep -rn "max-width: *\(960\|720\|640\)px" | wc -l`）。原型沿用 **960 / 720** 作为窄窗与手机退化线，**不发明新断点**。

## 6. 原型 ↔ 现有代码映射

| 场景 | 原型呈现 | 现有实现依据 |
| --- | --- | --- |
| 01 标准阅读 | 目录常驻 + 720px 正文 + 顶栏书/章/进度 | `ReaderChrome` `ReaderCatalog` `ReaderBody` |
| 02 目录展开/收起 | 左栏可拖 200–360px | `ReaderCatalog` + `VirtualChapterList` |
| 03 排版设置 | 字号/行距/页宽/对齐 + 预览 | `TypographyTab` `ReaderSettingsSheet` |
| 04 主题外观 | 7 套皮肤 + 纸面底色/字体方案 | `ColorTab` `BackgroundLibrary` `SkinModal` |
| 05 笔记与书签 | 右栏列表、原文定位、跳回 | `useReaderNotes` `NoteHighlights` `useReaderPositionJump` |
| 06 正文搜索 | 命中计数、上一处/下一处、整章高亮 | `ReaderOverlays` + `searchTerm` |
| 07 TTS | 朗读条、章末续读、跟读高亮 | `tts/` + `useReaderAutoTurn` |
| 08 漫画 | 单/双页、翻页方向、页码 | `content/mangaPages` |
| 09 沉浸阅读 | 隐藏全局导航与页头 | `ReaderChrome`（`reader-v3.css` 仅覆盖 workspace） |
| 10 跨章切换 | 章节过渡条 + 进度刷新 | `useReaderPositionJump` 跨章落点 |
| 11 窗口缩放 | 1280 / 1024 两档退化 | `styles.css` 断点 + 原型新增 `data-w` 规则 |
| 12 异常态 | 骨架屏 / 错误三动作 / 空章节 | `ReaderContentSkeleton` |
| 16 浮动笔记（候选） | 右下浮层、可拖、可收起、持久化 | `ReaderScreen:2180` 笔记是目录的模式 · `notesApi.setNotesPanel` |

## 7. 本版**未实现**（明确挂起，不假装）

1. **自定义面板自由编排**（拖拽停靠/多面板同屏）：仅实现目录拖宽与覆盖式右栏，自由编排留阶段 2；原型控制台已移除「自定义」布局按钮，避免给出假入口。
2. **移动端/平板适配**：按确认方向（桌面先行）不做。
3. **真实数据接入**：原型正文为示意文本，未连 `/api/*`；漫画面为占位并标注「示意」。
4. **窗口标题栏**：仿真桌面外壳，不是产品 UI，不进入实现。
5. **阅读位置引擎**：§4 的五条接口（改列宽/开合面板/缩放/沉浸/跨章）只有几何原型，未实现重定位逻辑，实施前需先补判据。
6. **跟随系统深色**：原型只支持手动明暗；`prefers-color-scheme` 联动、玻璃滚动帧率、MD3 新角色（surfaceContainer）精确 tone 均未做，已在研究文档 §6 列为未决项。

## 8. 风险与红线（实施前必须遵守）

- `ReaderScreen.tsx` 已 2331 行，**阅读器 UI 专项不得让它继续增长**：新增视觉状态优先放 hook/展示组件或 `reader-v3.css`。
- 两套面板宽度契约不得漂移：书源 320/240/560 与阅读目录 200/260/360 必须收敛到一个 `useResizablePanel`（D1）。
- 主题是两套：应用主题（`theme-*`）与阅读正文主题（`--page-*` 方向）**分开管理**，不得互相继承造成「换应用皮肤把正文改了」。
- 不改 API 契约、认证、权限、SSRF 防护与写保护；不重命名既有 class 与 DOM 结构（`reader-v3.css` 头注释即此约束）。
- 原型中所有文案来自真实实现（`aria-label` 实测），新增文案在接入前需产品确认。

## 9. 文件所有权（建议，待主控批准）

| 范围 | 归属 | 本次是否触碰 |
| --- | --- | --- |
| `product/web/src/app/`、`components/`、`styles/` | 设计系统 / 全局框架 | 否 |
| `product/web/src/features/reader/`（展示层） | 阅读器 UI/UX | 否 |
| `features/reader/content|core|notes`、`useReaderPositionJump` | 阅读器核心（R1） | 否 |
| `docs/design/reader-desktop-v0.1/` | 本原型 | 是（仅新增） |
