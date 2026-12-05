# 阅读相关全局功能审计（spec 清单）

> 2026-12-05。目的：把「阅读」这一条链上所有用户可见能力按功能分组列全，每项标状态与判据位置，作为后续实现的边界（不是按现有测试或 bug 报告为范围）。
> 状态：`[x]` 有自动化判据 · `[~]` 部分覆盖/只有渲染骨架 · `[ ]` 无判据（待补） · `[!]` 已知缺陷。
> 入口一律写 `文件:符号`，不抄行号（会漂移）。

## A 阅读会话核心（打开 → 读 → 关）
- [x] 打开书籍/章节：`features/reader/useReaderChapterContent.ts`（`fetchContent`）、`lib/api/domains/search.ts`（`content`）。
- [x] 续读回原页：`usePaginationMeasurement.ts`（`pageStarts` + `layout.pageCount - 1` 夹取）、`ReaderScreen.tsx:readViewportPosition`；门禁 `reader-interaction-check.mjs`「续读」组。
- [x] 翻页/换章落点：`interaction/tapIntent.ts` + `ReaderScreen.runTapAction`；判据 `web/test/TapIntent.test.ts` 5 条。
- [x] 模式切换（分页↔滚动）：`core/viewportAnchor.ts`、`ReaderScreen.pendingModePositionRef`；门禁「切模式」组。
- [x] 离线先读缓存：`lib/offlineStorage.ts`（`preferOfflineFirst`）、`domains/search.ts`；判据 `web/test/offline-pwa.test.ts` 4 条 + 门禁断网演练。
- [x] 阅读进度上报/节流：`useReaderProgress.ts`、`useReadingLog.ts`；后端 `/api/reading-progress`。
- [~] 自动翻页：`useReaderAutoTurn.ts`；门禁有分页模式与**滚动模式**（章末切章）两条 1 秒间隔判据；漫画模式的自动翻页仍无判据。
- [x] 阅读统计：聚合口径只有一份——后端 `GET /api/reading-log` 回「一天·一本书·秒数」，前端 `summarizeReading` 负责今天/累计/活跃天/连续天数/最常读的换算（`test/ReadingStats.test.ts` 7 条覆盖聚合、并列排序、跨月跨年与时长格式）；写入侧 `ReadingLogTest` 钉住「POST 累加、GET 读回」的路由契约、前端侧 `ReadingLog.test.ts`（按天聚合与时长格式）与 `ReaderReadingLog.test.ts`（上报节奏）另有 10 条。2026-12-05 核对后无独立「口径一致性」判据可补——后端不做二次聚合，不存在两套口径。
- [x] 会话恢复（刷新后回到原书原章）：`reader-interaction-check.mjs`「会话恢复：刷新后仍在同一章且正文还在」（2026-12-05，标题回到「第 1 节交互探针」且正文仍在）。

## B 阅读器界面与交互
- [x] 工具栏呼出/收起：点中间 `toggle-toolbars`；门禁 `reader-interaction-check.mjs` 47 条含该项。
- [x] 目录：`ReaderCatalog.tsx` + `VirtualChapterList.tsx`；过滤/倒序/当前章定位有判据（`TocFilter.test.ts`、门禁）。
- [x] 书内搜索：`ReaderHeader` 的「搜索本书」→ 结果列表 → 跳回高亮；门禁 2 条 + 进度落点 1 条。
- [x] 笔记/划线/书签：`useReaderNotes.ts`、`useReaderBookmark.ts`、`NotesPanel`；`note-check.mjs` 22 条（含复制入参、导出、跳回）。
- [x] 段评浮层：`ReaderMarkingMenu` → 段评面板；门禁 1 条（本地书无 ruleReview 时的空态）。
- [x] 图片灯箱：`ReaderImageLightbox.tsx`；门禁有开/关/方向键平移。
- [x] 阅读设置抽屉：齿轮开合、字号步进实时生效、关掉再开仍记住（门禁 2026-12-05，3 条）；其余分页签（皮肤/行为/颜色）仍只有渲染判据。
- [x] 快捷键：`interaction/shortcuts.ts` + `web/test/Shortcuts.test.ts`（表内一致）；真浏览器覆盖 PageUp/PageDown/空格/←/→/Home/End（`reader-interaction-check.mjs`）。
- [x] 划词快捷条的开关判定在 `notes/markingMenuGate.ts`（`canOpenMarkingMenu`：抽屉开着或正文加载中都不弹，`test/MarkingMenuGate.test.ts` 3 条）。
- [x] 划词快捷条与抽屉互斥：抽屉打开时选中正文不弹菜单、关掉后恢复（`reader-interaction-check.mjs` 两条判据）。
- [x] 划词浮层的「复制为引用」：`note-check.mjs`「复制为引用带上了正文与出处」（断言入参以选中正文开头且含 `—— 《`）。

## C 书源规则在阅读链路
- [x] 目录规则：`rules/RuleRunner.chapters`；`TocRefreshHttpTest`/`CacheDaoTocTest`。
- [x] 正文规则：`rules/RuleRunner.content`；`ApiRoutesHttpTest` 的正文用例、`ContentRule*` 判据。
- [~] 分页规则（`nextContentUrl`/`page`）：`RuleRunner.contentPage`；有单测，无「翻到下一页正文」的真浏览器判据。
- [x] `preUpdateJs`：不执行（设计决定），`SourceCodec.scanIncompatibilities` 告警已由 `SourceCodecTest`「warns about rules the server does not execute」钉住。
- [x] `cacheContent`：上游是批量回存控制；本仓始终按书架缓存策略回存，`ruleContent.cacheContent` 出现即告警，由同一判据钉住。
- [~] `ruleToc` 的 `preUpdateJs`/`postUpdateJs`：**都只有告警、没有执行点**（2026-12-05 全仓 grep，`product/app/src/main/kotlin` 里除 `source/SourceCodec.kt` 的告警文案外零命中；2026-12-05 起 `postUpdateJs` 也补上导入告警，与 `preUpdateJs` 同档，判据见 `SourceCodecTest` 的 `warns about rules the server does not execute`）。阅读链路（翻页/换章/回页）不触发任何目录重刷，只有显式「刷新目录」/「更新书籍」走 `http/TocRulesRoutes.kt`，那里同样不跑这两个脚本。

## D TTS（后端 9 端点 + 前端）
- [x] 音色列表、会话创建/分块/控制/删除/音频/事件、`speak`：`http/TtsRoutes.kt` 的 `/api/tts/*`；`TtsRoutesHttp`/`TtsSession` 判据。
- [x] 前端引擎与文本处理：`tts/ttsEngine.ts`(640) / `ttsTextProcessor.ts`(145) 已被 `web/test/tts.test.ts`（4 条）、`tts-stream.test.ts`（7 条）、`TtsEngineSwitch.test.ts`、`TtsBarPosition.test.ts` 覆盖；真浏览器链路已由 `reader-interaction-check.mjs` 的假引擎判据补齐（朗读→暂停→继续→下一句→上一句→退出，6 条，2026-12-05）。
- [x] 切章续播（章末自动进下一章）：`ttsAdvance` 纯函数 7 条 + `reader-interaction-check.mjs` 门禁链路（开「读完本章自动连播下一章」→ 连续喂 `onEnd` → 标题从「第 1 节交互探针」变「第 2 节交互探针」，speak 1→153，2026-12-05）。
- [x] 朗读设置的持久化：`reader-interaction-check.mjs` 已钉住语速（1.5x）、音调（1.2）、引擎选择（自定义 HTTP 源）与音色（13 个静态音色里选第二个「云希」）关掉弹层重开仍记得，2026-12-05。

## E 替换规则（后端 8 端点）
- [x] CRUD/批量删除/启停/导入导出/预览：`http/ReplaceRulesRoutes.kt` 的 `/api/replace-rules/*`；`ReplaceRules*` 判据。
- [x] 应用范围（2026-12-05 实测）：**只套正文与章节标题**，不套搜索列表/目录标题——`rules/RuleRunner.kt:1124-1125`（`contentImpl`）、`:1261-1263`（另一正文分支）、`http/ReadingRoutes.kt:202-203`（缓存正文读出时）、`http/ReplaceRulesRoutes.kt:116`（预览）。与上游「替换只在正文/标题」一致，不是缺口。
- [x] 替换的生效范围：只套**正文与章节标题**，且分别受 `scopeContent`/`scopeTitle` 控制（`ContentProcessor.processContent` / `processTitle` 各自过滤）；搜索与目录的取值链路上没有替换调用点（`processTitle`/`processContent` 的调用只有 `rules/RuleRunner.kt` 的 content 段与 `http/ReadingRoutes.kt`、`http/ReplaceRulesRoute.kt` 的预览）。判据：`ReplaceRuleTest` 新增「scopeTitle 与 scopeContent 各自决定要不要替换标题和正文」1 条（5 项断言），`ReplaceRuleE2EIntegrationTest` 覆盖规则 CRUD 与预览生效；2026-12-05 核对。
- [x] 与阅读器的交互（设置面板入口）：`reader-interaction-check.mjs`「阅读设置：能打开替换净化规则弹层」（设置 → 其它 → 替换净化规则管理，2026-12-05）。

## F RSS / 订阅阅读入口
- [~] RSS 阅读：`http/RssRoutes.kt` 的 `/api/rss/*` + `features/rss/RssPanel.tsx`；接口有判据，阅读器内打开 RSS 文章的链路无判据。
- [~] 订阅（`/api/subscriptions`）到阅读的衔接：链路由三段判据拼起来——CRUD 与参数校验（`ApiRoutesHttpTest` 的 `subscriptions crud and update endpoints`）、订阅内容解析成书源并落库（`SubscriptionParseSourcesTest`）、书源在阅读链路里取目录/正文（`OfflineReadHttpTest` 等）；缺的是「真实订阅地址 → 更新 → 用导入的源读到书」这一条端到端，它要外网真源，本机不跑（2026-12-05 记）。

## G 承重测试与门禁
- [x] 后端：`ApiRoutesHttpTest`、`BackupImportTest`、`CompatGoldenTest`、`DatabaseTest`、`E2EScenariosTest` 等（176 文件 / 1,316 项，2026-12-05 实测）。
- [x] 前端：`npm --prefix product/web test`（1,422 项，2026-12-05 实测）。
- [x] 真浏览器：`reader-interaction-check.mjs`、`note-check.mjs`、`reading-log-check.mjs`——具体条数以脚本输出为准（2026-12-05 最近实跑 63 / 22 / 8）。
- [~] 覆盖率盲区：`OtherSettingsPanel.tsx` 已由 `OtherSettingsPanel.test.ts`（SSR 4 条）从 11% 提到 **95%**（2026-12-05）；`dialogs/RefreshChaptersModal.tsx` 也已由 `RefreshChaptersModal.test.ts`（SSR 4 条）从 12% 提到 **66%**；`dialogs/BookSearchDialog.tsx` 也已由 `BookSearchDialog.test.ts`（SSR 3 条）从 14% 提到 **76%**；`notes/NotesPanel.tsx` 也已由 `NotesPanel.test.ts`（SSR 5 条）从 16% 提到 **88%**；`settingsPanel/BehaviorTab.tsx` 也已由 `BehaviorTab.test.ts`（SSR 4 条）从 17% 提到 **100%**；`ReaderHeader.tsx` 也已由 `ReaderHeader.test.ts`（SSR 5 条）从 18% 提到 **100%**；`NoteHighlights.tsx` 也已由 `NoteHighlights.test.ts`（6 条）从 23% 提到 **100%**；`notes/NoteToolbar.tsx` 也已由 `NoteToolbar.test.ts`（SSR 2 条）从 39% 提到 **94%**；`tts/sleepTimer.ts` 为 2026-12-05 新抽的纯函数（`sleepTimerSeconds`/`sleepTimerLabel`，5 条判据，**100%**），`TtsPlayerBar.tsx` 随之到 **100%**；`ReaderImageLightbox.tsx` 与 `content/HlsVideo.tsx` 的非 effect 结构已由 `ReaderImageLightbox.test.ts`(3 条)/`HlsVideo.test.ts`(3 条) 覆盖（2026-12-05）；仍低的是 `tts/ReaderTtsManager.tsx`(12%，编排层)、`usePaginationMeasurement.ts`(40%，DOM 测量路径需 jsdom)、`useReaderNotes.ts`(47%) 与 `ReaderScreen.tsx`(45%)。

## 下一批实现（按价值）
1. 「复制为引用」入参判据（现有注入法可直接抄）。
2. TTS 前端播放器判据（播放/暂停/续播）。
3. 分页规则 `nextContentUrl` 真浏览器判据（用本地 JSON 源让第 1 章第 2 页返回另一段）。
4. 替换规则三处生效的差分判据。
