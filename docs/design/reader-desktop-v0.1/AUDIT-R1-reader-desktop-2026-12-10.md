# 阅读器桌面端审计与可调工作区方案（R1）

> **状态**：研究/设计交付物 · 只读取证，未改 `product/**`。
> **基线**：本地 `E:\legado` HEAD `142598a`（2026-12-09）。远端 `linqinqiu/legadoQ` 最新提交
> `a043f066`（提交说明「贡献者列表重算」，内容未变）；本轮未拉取，结论均以本地源码为准。
> **配套原型**：`prototype-v0.4.html` v0.4.1（16 画面，112,732 B / 1,626 行）；自检 `capture.cjs` 16/16 通过、0 控制台错误。
> v0.4.1 在 v0.4 上补了 4 处边界（Escape/失焦取消拖动、clampW 拒绝 null/空串、浮动面板超宽先缩、拖动结束落盘 open 状态）；**尚待外部复核，不等于冻结**。

## 0. 三处必须先纠正的现状

| # | 纠正常见假设 | 代码证据 |
| --- | --- | --- |
| F1 | 阅读器**不是**「带全局 rail 的页面」，而是**整屏态**：`pages.tsx` 在 `case 'reader'` 直接 `return null`，注释写「由宿主在进入外壳之前单独渲染」。原型里的左侧 rail 是**桌面工作区提案**，不是现状回放。 | `product/web/src/app/pages.tsx:66-68` |
| F2 | 当前**没有**独立的「沉浸布局」开关：只有 `toolbarsVisible` 控制条显隐 + `reader-workspace` 上的 `toolbars-open` / `toolbars-hidden` 两个类。原型里的 standard / expanded / focus / immersive 是**新增抽象**，需在 R1 决议后再落实现。 | `features/reader/ReaderScreen.tsx:2144`、`styles.css:6422-6423` |
| F3 | 「宽屏整条底栏不渲染」的注释与实现**不一致**：961px+ 只隐藏 `.md3-actions-row`，`.md3-bottombar` 容器仍渲染（渐变底 + padding）。这是一条可直接修的偏差，列入 D1。 | `styles.css:6428-6433`、`reader-v3.css:61-72` |

## 1. 部件现状审计（11 项）

| 部件 | 现有实现 | 证据 | 桌面工作区缺口 |
| --- | --- | --- | --- |
| 正文 | `ReaderBody`（227 行）只渲染；状态在 `useReaderChapterContent`（124） | `features/reader/ReaderBody.tsx` · `useReaderChapterContent.ts` | 正文栏宽由 CSS 固定，无「随面板让位」的量尺策略 |
| 外壳/工具栏 | `Md3TopBar`（书/章/进度 + 动作组）、`Md3BottomBar`（窄屏 pill） | `Md3Chrome.tsx:57`、`:113` | 宽屏动作只有顶栏一行；无「左侧导航」承载位（见 F1） |
| 目录 | `ReaderCatalog` + 虚拟列表；开合由 `activeDrawer` 控制 | `ReaderScreen.tsx:199`（`'toc' \| 'settings' \| 'other'`）、`:2184` | 无宽度偏好；拖宽只在书源页有先例 |
| 设置 | `ReaderSettingsSheet`，5 组 tab（排版/外观/行为/快捷键…） | `features/reader/settingsPanel/` · `ReaderScreen.tsx:2176` | 弹层形态，桌面可考虑常驻右栏 |
| 笔记 | `useReaderNotes`（200 行）+ `notesApi.setNotesPanel`；但笔记是**目录抽屉的一种模式**：`onToggleNotes` 先 `setActiveDrawer('toc')` 再开笔记 | `ReaderScreen.tsx:2180` | 不能与目录同时看；浮动候选见原型场景 16 |
| 书签 | `useReaderBookmark`（章节 + 百分比，非页码） | `features/reader/useReaderBookmark.ts` | 与笔记同一容器，无独立面板 |
| TTS | `tts/` + `TtsRoutes`；底部朗读条叠在控制条之上 | 原型场景 7；产品侧 `tts/TtsSessionService.kt` | 朗读条遮挡正文底部时的让位策略未定义 |
| 漫画 | `content/mangaPages`；同一外壳只换正文 | 原型场景 8 | 双页/适宽/适高与目录宽度无联动 |
| 分页 | `pageMode`：`paginate` / `scroll`，分页测量在 `usePaginationMeasurement`（190） | `ReaderScreen.tsx:2063`、`:2111` | 面板开合不重排正文（分页语义要求） |
| 状态 | loading 骨架 / error 可执行下一步 / empty 非错误 | 原型场景 12 | 面板区在 loading 期的占位规则未定义 |
| 导航/进度 | `useReaderPositionJump` 三个原语（note / searchHit / notePosition） | `features/reader/useReaderPositionJump.ts` | 布局状态变化时的锚点契约未定义（见 §4） |

## 2. 可调面板：复用已有契约，不新造拖动逻辑

书源页已经有一套被验证过的「可调面板」语义（`lib/sidebarWidth.ts`，47 行）：

- 常量：`SIDEBAR_WIDTH_DEFAULT=320` · `MIN=240` · `MAX=560`（`:14-16`），键 `legado.sourceSidebarWidth`（`:18`）；
- `clampSidebarWidth` 夹取 + **NaN/Infinity 回落默认**（`:21-24`）；读取脏值/隐私模式回落（`:27-36`）；
- 写入同时 `pushUiPref('sidebar-width')` 上行服务端（`:39-47`）。

原型 v0.3 把同一套语义用在阅读目录上（参数不同，因为目录只需 200–360）：

| 行为 | 产品已有（书源） | 原型 v0.3（目录） |
| --- | --- | --- |
| 夹取 | 240–560，默认 320 | 200–360，默认 260 |
| 拖动 | 鼠标拖动 | 右缘 `role="separator"` 拖动 |
| 键盘 | 方向键 / Home（SourcesPage 内实现） | `←/→` ±8，`Shift` ±24，`Home` 复位 |
| 持久化 | localStorage + `pushUiPref` 上行 | localStorage `legado.prototype.tocWidth` + `legado.prototype.layout` |
| 退化 | 非法值回落默认 | 同上；`<960px` 目录收为抽屉（原型场景 11 用 1024 验证） |

**决议**：D1 抽一个通用的 `useResizablePanel`（参数：min/max/default/key/键盘步长），
书源与阅读器共用；**不要**让两处各自长出一套拖动实现。

## 3. 三模式与面板行为

模式 A 标准 = 目录常驻左栏 + 正文居中；模式 B 扩展 = 目录 + 正文 + 右栏（笔记/搜索/设置）；
模式 C 沉浸 = 隐藏 rail、顶栏、目录，正文撑满。原型另有「单栏」= B 隐藏两栏的变体。

| 面板 | 位置 | 默认 | 可调 | 同时可见 |
| --- | --- | --- | --- | --- |
| 目录 | 左固定 | 开（A/B） | 宽 200–360，可收起 | 与右栏可并存 |
| 右栏 | 右固定 | 关（B 打开） | 内容而定 | 与目录并存 |
| 笔记 | 左栏的「模式」或浮动卡 | 随目录 | 浮动时可拖动 | **不能**与目录并列（现状） |
| 设置 | 弹层 | 关 | — | 可与任何面板并存 |

## 4. 阅读位置接口（布局变化时必须成立）

1. **改列宽 / 字号 / 行距**：以「视口第一段字符偏移」重定位，不跳章（现状：`usePaginationMeasurement` 重排 + `scrollPosition`/`clampScrollPosition` 夹取）。
2. **开合目录或右栏**：不重排正文；分页模式下面板必须覆盖式，滚动模式下可让位但保持锚点。
3. **窗口缩放**：先重算分页再夹取（跨模式统一用「整窗容量」夹取，不用字符偏移跨模式）。
4. **进入/退出沉浸**：只改显隐，不重置位置；恢复后回到原面板状态（持久化对象：`{layout, tocW, float}`）。
5. **跨章落点**：仍由 `jumpToNote` / `jumpToSearchHit` / `jumpToNotePosition` 负责，布局层不得自己写跳转。

原型只验证了「几何上成立」（16 张画面 + 尺寸截图），**位置引擎未实现**，标「未做」。

## 5. 令牌映射（UI v4 ↔ reader-v3 ↔ workspace）

| 语义 | UI v4 | reader-v3 | 结论 |
| --- | --- | --- | --- |
| 控件高度 | 32px | 沿用 | 共享 |
| 控件圆角 | 8px（`--ui4-r-ctl`） | 圆形/胶囊并存 | 共享「控件」档，阅读器特殊形状独立 |
| 卡片圆角 | 12px（`--ui4-r-card`） | 16px 纸面 | 不合并：纸面是阅读语义 |
| 间距 / 焦点环 | 8px / 2px | 2px ring | 共享 |
| 表面/文字/强调 | `--ui4-*` 外壳 | `--page-bg`/`--page-ink` | **独立**：正文永不为玻璃让位 |
| 皮肤 | 7 套（`styles.css:87-93`） | 同值 `data-theme` | 已有单一来源，原型照抄 |

不新造第三套令牌；D1 只做 `--ui4-*` 到 `--rv3-*` 的别名与「面板/浮层」组。

## 6. 实测（可复跑）

`NODE_PATH=product/web/node_modules node docs/design/reader-desktop-v0.1/capture.cjs`

- 16/16 画面 ok；正文对比度 ≥ 4.5（最低 10.86:1，自定义演示）；界面 ≥ 4.5；无横向溢出；正文层 alpha 恒 1。
- 面板契约：默认 260、键盘 +8、上限夹到 360、Home 复位、reload 保持、浮动开关与持久化、复位布局 —— 0 失败。
- 尺寸截图：`shots/scene-01-1280x800.png`、`scene-01-1440x900.png`、`scene-01-1920x1080.png`；1024×768 退化见 `scene-11.png`。

## 7. 未决

- U1 目录默认宽 260 还是 220（220 更靠近读者直觉，260 更接近书源侧栏比例）。
- U2 浮动笔记是否值得保留（现状笔记与目录互斥，浮动是唯一并看方案；但要防遮挡正文）。
- U3 桌面工作区是否引入全局 rail（与 F1 整屏态冲突，需要先定「阅读器是否仍独占整屏」）。
- U4 右栏用「笔记 / 搜索 / 设置」三合一是否够，还是只保留笔记 + 搜索。

## 8. 风险

| 风险 | 级别 | 处理 |
| --- | --- | --- |
| 阅读器整屏态 vs 外置 rail 冲突 | 高 | U3 先定，再画壳 |
| 两套宽度契约漂移（320/240/560 vs 200/260/360） | 中 | D1 只留一个 `useResizablePanel` |
| 浮动面板遮挡正文 | 中 | 默认右下、限高 52%、可收起 |
| 位置引擎缺失导致「看起来能用」 | 高 | 实施前先补 §4 五条判据 |

## 9. v0.4 / v0.4.1 修订结论（2026-12-10）

评审指出的三处「假接线」与缺失的状态模型已修，原型升到 v0.4：

| 问题 | 修法 | 实测证据 |
| --- | --- | --- |
| F1 1280/1024 下目录宽被固定 220/196 覆盖，拖宽无效 | 删除两处固定宽；1280 右栏、1024 目录/右栏改 `position:absolute` 覆盖层，宽度只由 `--toc-w` / `--side-w` 决定 | 1024：目录 268→284，正文 `offsetWidth` 恒 960；1280：右栏 340，正文 784 不变 |
| F2 布局切换不落盘、偏好分散在 3 个键 | 单一 `legado.prototype.workspace`：`{layout,left,right,leftW,rightW,float}`；所有手动变更即存 | `focus + notes` 组合 reload 后仍为 `focus/notes`；目录宽、浮动开合同样保持 |
| F3 浮动坐标只改 left/top、不保存，且缩放后会漂 | 拖拽结束存布局像素（不用被 transform 缩小的 rect 差值）并记 `open`；拖动夹取、`pointercancel`/`Esc` 回退 | 751/487 → reload → 751/487（±1px） |
| 位置恢复只演滚动，不证明锚点 | 正文段落加稳定 `data-pid`，改字号/行距/页宽前取「pid + 字符偏移」，重排后按段内比例回位并显示 Δ | 字号 +1、行距 +0.1：P01 不变，Δ=0 字符 |
| 跨章请求代际缺失 | `#raceBtn` 演示 r1 请求 128 → r2 请求 129 → r1 晚到被丢弃 | 日志「r1 响应到达 → 丢弃（当前 r2）」 |
| 缩放模拟无法验证真实响应式 | `?real=1` 隐藏控制台、窗口铺满视口；capture 另开 1280/1024 两个真实视口 | 1280：窗口 1280、拖宽 +16 生效；1024：目录 absolute、rail 64、正文 960 |
| 错误态给了不存在的「读缓存/换源」按钮 | 只留「重试 / 回到原位置 / 返回书架」，并注明读缓存由阅读页自动接管 | 文案已改，场景 12 |
| 控制台仍写 v0.2 / 12 画面 | 版本与计数改为 v0.4 / 16 | — |

评审分级落实：**P0 阻断项**（可运行、CSS 冲突、版本计数）完成；**P1 位置演示**完成（段落锚点 + 排版重排 + 面板/窗口变化纳入同一场景）；**P2 偏好持久化**完成（四类面板 + 布局 + 浮动坐标 + 复位）；**P3 交互与无障碍**部分完成——划词菜单仍标注为静态示意，TTS 句子锚点未做，`prefers-reduced-transparency` 未启用（保持正文不透明兜底，仅作为后续增强）。

验收数字（1440×900 / 1024×768 / 1280×800，`offsetWidth`）：

| 场景 | 目录宽 | 右栏宽 | 正文宽 | 语义 |
| --- | --- | --- | --- | --- |
| 1440 标准 | 260 → 268 | 0 → 340 | 948 → 940 → 600 | 目录、右栏都是流式，正文让位 |
| 1024 | 268 → 284 | 0 | 960 → 960 | 目录覆盖，不让位 |
| 1280 | 284 | 0 → 340 | 784 → 784 | 右栏覆盖，不让位 |

## 10. 阅读位置恢复协议（草案 v0，R1/R2 共用）

**状态两层**
- `LogicalPosition { chapterId, pid, charOffset }`：唯一持久化的阅读位置；pid 是段落稳定标识，charOffset 是段内字符偏移。
- `ViewportPosition { pageNo, scrollTop }`：只描述当前布局的呈现，不写库、不参与跨模式换算。

**保存时机**：滚动 idle 300ms、翻页、失焦、切章前、排版/面板/窗口变更**之前**各存一次。
**恢复时机**：进章首帧、排版变更后、窗口 resize 后、面板宽度变更后。
**算法**：重建后按 `pid` 找段 → `charOffset / 段文本长度` 求段内比例 → 滚到段顶 + 比例 × 段高；pid 丢失则回章首并提示。
**竞态**：每次请求带 `gen`；响应 `gen !== 当前 gen` 直接丢弃；切章先作废旧 gen 再发新请求。
**验收**：字号/行距/页宽/窗口/面板五项变化后，pid 不变且 charOffset 偏差 ≤ 5 字符；快速切章 3 次，最终显示章 = 最后点击章。

> **已被取代（2026-12-10 22:00）**：本节 §10 的「稳定 pid + 段内比例」是当时的草案；源码核对后确认
> 现有字段只有「序号锚点 `p{i}` + 章内绝对 charOffset + 章级 checksum」，没有旧段起点，
> 段内比例无法计算。现行协议与任务定义以 `../g1-reading-state/G1-02-reading-state-protocol-2026-12-10.md`
> 与 `G1-02-A-a-lite-task-2026-12-10.md` 为准；本节仅保留为演进记录。
