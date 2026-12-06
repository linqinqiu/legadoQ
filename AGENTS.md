# AGENTS.md — 给 AI 的仓库导航与省 token 协议

## 0. 先读这里（省 token 规则，务必遵守）
- **禁读区**（历史/产物，整读纯浪费）：`docs/archive/**`、`legado-releases/**`、`product/data/**`、`**/build/**`、`node_modules/**`、`dist/**`、`*.jar`。需要历史时只按关键词 `grep`，不整读。
- **事实优先看 `product/docs/restructure/facts.md`**（带时间戳/命令/口径的实测数字）。不要自己 `find` 全仓重数规模。
- **不整读大文件**（>1000 行，已实测）：`ReaderScreen`2491 · `JsSandbox`2177 · `RuleRunner`1850 · `JavaPackages`1417 · `lib/api/types.ts`1021 · `Agent`1041 · `AgentRoutes`923 · `SourcesRoutes`816 · `WebViewProxy`814 · `BuiltinTools`804 · `RuleValue`786（`ShelfPage`975 / `SourcesPage`965 已降到 1000 以下，移出名单）。`model/Models.kt` 已拆成七个文件，不再存在。用 `rg -n` 定位，再只读 40–120 行窗口。
- **行数是体量提示、会漂移**（一重构就旧）：定位一律 `grep -n '<符号>'`，别把 `(NNNN)` 当精确行号去跳。
- **`/api/agent/*` 接入说明在 `product/docs/agent-api.md`**（原 `product/AGENTS.md`，2026-11-11 迁出以免被按路径自动加载；日常编码不必读，改 AI 接口再看）。
- **token 预算**：一次会话只推进一个切点；前端全量测试用 `npm --prefix product/web test`；不逐文件试；能 `rg` 回答的别整读。
- **文档事实源优先级**：`product/CHANGELOG.md` > `docs/{ARCHITECTURE,STRUCTURE,API-REFERENCE}.md` > `product/docs/restructure/facts.md`；根 `CHANGELOG.md` 只是一行指针，别当第二事实源。
- **动手前先 `git status`**（可能有并行 agent 的半成品，未提交改动未必是你的）。
- **「某功能/代码在哪」先查 §8 速查表**：90% 的定位需求直接拿 `文件:符号`，不要探索、不要全仓 `grep`。表中没有再委派 `code-explorer` 子代理（§9）。
- **版本与发行判断**：实质性任务结束后、或用户要求发版时，读 `docs/development/CHANGE_AND_RELEASE_GOVERNANCE.md`——变更识别→影响评估→CHANGELOG→发行范围→PATCH/MINOR/0.x 决策→准入检查。开发提交不改对外版本；正式发行才递增版本，不允许因长期 0.x 而永久停在同一补丁号。规范与本文冲突时以该规范为准。

## 1. 仓库形态
- 单一 git 仓；`product/` 是唯一产品（Kotlin/Ktor 后端 + React/Vite 前端 + 数据）。
- 顶层：`product/`（产品）· `docs/`（总览/API/架构/研究）· `scripts/`（发版与校验）。历史发行产物已移到仓库外 `E:\legado-out\legado-releases`（2026-11-11，符合 STRUCTURE「产物出库」）。
- 版本真源：`product/app/build.gradle` 的 `version`；`/healthz` 返回 `version`/`rev`/`sha`。日常提交只涨 `rev`（提交数，自动），**构建号由 `npm run release` 自动 +1，不要手改 `BUILD_NUMBER`**（`npm run build:bump` 只作应急）。

## 2. 常用命令（别乱试，跑这些）
- 启动：`npm start`（→ `product/start.mjs`，端口 1234）
- 前端测试（**node:test 自研 runner，不是 vitest**）：`npm --prefix product/web test`（全量约 20–40s，项数随源文件浮动，以当次实跑为准，数字真源 `product/docs/restructure/facts.md`）。别用 `npx vitest`（扫不到 `web/test/**`）。
- 前端类型：`npm --prefix product/web run check`（`tsc -b`）
- 覆盖率真源：`npm --prefix product run coverage`
- 后端测试：`cd product && ./gradlew :app:test --no-daemon`（偶发 worker 崩溃：`./gradlew --stop` 后重跑；别与前端测试并发跑）；改 `:core:*` 时先跑对应模块测试，如 `./gradlew :core:data:test`
- 门禁三条：`npm --prefix product run version:check` / `docs:api-check` / `changelog:check`
- 文档卫生（离线只读，动过 `docs/**` 或新增 md/目录就跑）：`npm --prefix product run verify:doc-hygiene`（文档进索引 / 目录进 STRUCTURE / 根目录白名单 / 非快照区相对链接可达）

## 3. 阅读器子系统索引（前端最热区 `product/web/src/features/reader/`）
- `ReaderScreen.tsx` **2,491 行** = 状态中枢（正文渲染/分页/TTS/漫画/导航）。**整读最烧 token**，按需 grep 段。
- 展示组件：`ReaderBody`(227 正文本体) / `ReaderOverlays`(226 弹层) / `ReaderChrome`(218 外壳) / `ReaderCatalog`(目录) / `ReaderHeader` / `Md3Chrome`
- 状态 hook：`useReaderChapterContent`(124) / `useReaderCacheStatus`(139) / `usePaginationMeasurement`(190) / `useReaderPageTurn`(77) / `useReadingLog`(46) / `useReaderNotes`(200，笔记状态+增删改) / `useReaderPositionJump`(120，导航原语：`jumpToNote`/`jumpToSearchHit`/`jumpToNotePosition`+跨章落点 effect)
- 纯函数目录：`interaction/`（tapZones/readerFlow/pageTurn/shortcuts）· `content/`（readerFlow/logicalPosition/chunkedRender/mangaPages）· `notes/`（bookmark/reanchor）· `tts/` · `settingsPanel/`
- 跳转原语定位：要找 `jumpToNote` / `jumpToSearchHit` / `jumpToNotePosition`，**直接看 `useReaderPositionJump.ts`**，不要回 `ReaderScreen.tsx`。书签动作在 `useReaderBookmark.ts`（位置算法仍由 `ReaderScreen` 传入）。

## 4. 后端要点
- 后端主代码在 `product/app/src/main/kotlin/io/legado/`：`http/`（路由）· `data/`（Repository，**一律放 data/**，放 `source/` 会撞 `ArchitectureBoundaryTest`）· `rules/`（`RuleRunner` 与 `RuleHttp`/`RuleValue` 等扩展文件；旧 `RuleProcessor` 扩展点 2026-11-21 已整删，见 `product/MAINTENANCE-SLICES.md` 切片 2）· `tts/`；`AppContainer.kt` 是组合根。纯 DTO 在 `:core:model`，网络与指标基础设施在 `:core:ops`，SQLite 引擎/建表/快照在 `:core:data`；业务 DAO 与版本迁移仍留 `app`。AI 那一整套 2026-11-17 已挪到 `product/experimental/ai/`（不参与编译与打包），见该目录 README。
- 端点 **157 条 / 19 组**（以 `product/app/src/main/resources/agent-api.json` 的 `count` 为准，别抄）；改接口后必须重跑 `npm --prefix product run docs:api`（文档首行带版本号）。

## 5. 常见坑（详见 facts.md / 研究文档）
- 池里只有一条写连接：DAO 的 `write{}` 不能被外层 `write{}` 包（内层退出复位 autoCommit → commit 抛错）。
- 发版：`npm run release -- --no-push` 后 `git push origin main vX.Y.Z`（tag 与 main 同批推，避免 main CI 先红）。
- 发行三资产必须齐：`legado.jar` / `legado-dist.zip` / `legadoq-desktop-<版本>.zip`。

## 6. 研究 / 历史文档
- 当前状态入口：`docs/STATUS.md` 与 `docs/research/README.md`；研究文档按日期快照使用，不以文件存在与否判断当前 frontier。
- 实测事实源：`product/docs/restructure/facts.md`；按日会话记录：`docs/sessions/`；归档：`docs/archive/`
- 统一索引入口：`docs/README.md`。研究文档是**当时快照**，数字不随代码更新；现行数字只看 facts.md。

## 7. 大文件拆分路线图（每拆一刀，后续 AI 改造成本永久下降）
按「先低风险、后高耦合」排，每步单独提交、先补判据：
1. **`ReaderScreen`(2491)**：已拆 6 hook + 3 展示组件 + 书签动作（`useReaderBookmark`，2026-12-02）；`useReaderPositionJump`(导航原语) ✅；`NoteHighlights`/`renderNoteHighlights` ✅；「视口第一段」几何判定抽到 `core/viewportAnchor.ts`（`findViewportAnchor`，2026-12-05，`ViewportAnchor.test.ts` 4 条钉住跨栏/跨章语义）。「点击动作 → 行为」的分发已抽到 `interaction/tapIntent.ts`（`tapIntent` 纯函数，2026-12-05，`TapIntent.test.ts` 5 条）；「抬手这一刻做什么」（早退／关抽屉／滑动翻页／点分区）抽到 `interaction/pointerUpPlan.ts`（`planPointerUp`，2026-12-05，`PointerUpPlan.test.ts` 8 条）；划词快捷条的贴边夹取在 `interaction/markingMenuPlacement.ts`（`placeMarkingMenu`）；右键/长按菜单的项清单在 `interaction/bodyContextMenu.ts`（`planContextMenu`）；Home/End 在分页模式下的章首/章末页号选择在 `core/chapterEdgePage.ts`（`chapterEdgePage`）。剩下的是划词浮层与长按菜单的编排，拆前要先补交互判据。
2. **`RuleRunner`(1850)**：取值段已在 `RuleNodeSelection`、响应解码/字符集/限读已在 `ResponseBody`、纯 URL/JSON 工具已抽到 `RuleUrlSupport`（2026-11-11）、v1+v2 登录已抽到 `RuleLogin`（2026-11-11）、请求构造/逐跳请求头/`fetchDetailedImpl` 主体已抽到 `RuleHttp`（2026-12-02），逐跳重定向/逐跳 Cookie/截止时间边界已由 `RuleHttpRedirectTest` 7 条钉住（接缝 `RuleRunner.httpSendOverride`，只替换一次 `send`）→ 下一步候选：`client` 构造与代理策略端口化（动出站安全边界，需单独研究），或转前端 `ReaderScreen` 交互判据；靠 `io.legado.compat.CompatGoldenTest` 逐字节比对。
3. **`JsSandbox`(2177) / `JavaPackages`(1417)**：Java 桥，动前先跑 `io.legado.compat.CompatGoldenTest` + 真库抽样。
4. 前端 **`ShelfPage`(975) / `SourcesPage`(965)**：按子功能拆 hook。
纪律：删/拆文件时同步缩 `tools/verify/depth-check.mjs` 的 `KNOWN_DEEP` 基线（只许单调缩小）。

## 8. 任务→精确位置 速查表（绝大多数「在哪」直接查这里，别探索）
> 路径前缀：后端主代码 `product/app/src/main/kotlin/io/legado/`，纯 DTO `product/core/model/src/main/kotlin/io/legado/model/`，网络基础设施 `product/core/ops/src/main/kotlin/io/legado/ops/`，数据引擎 `product/core/data/src/main/kotlin/io/legado/data/core/`，前端 `product/web/src/`。下表未另写模块的 Kotlin 路径均相对后端主代码。

### 8.1 后端 · 路由（全在 `http/`）
| 改什么 | 文件 |
|--------|------|
| 路由装配 / 端点清单 | `http/Routes.kt` · `http/RouteCatalog.kt` |
| 书源 CRUD/批量/体检 | `http/SourcesRoutes.kt`(816) |
| 书架/分组 | `http/ShelfRoutes.kt` |
| 搜索 | `http/SearchRoutes.kt` · `http/SearchSession.kt` |
| 目录规则 | `http/TocRulesRoutes.kt` |
| 阅读/正文/分页 | `http/ReadersRoutes.kt` · `http/ReadingRoutes.kt` |
| 媒体/图片/封面 | `http/MediaRoutes.kt` |
| 备份导入导出 | `http/BackupRoutes.kt` |
| 替换规则 | `http/ReplaceRulesRoutes.kt` |
| 订阅 | `http/SubscriptionsRoutes.kt`(74) |
| RSS | `http/RssRoutes.kt` |
| TTS | `http/TtsRoutes.kt` |
| 守卫/鉴权 | `http/Guard.kt` · `http/AccessTokenGate.kt` |
| 匿名反馈中转 | `http/FeedbackRoutes.kt` · `feedback/FeedbackService.kt`（Supabase 密钥只在服务端）· `feedback/FeedbackLimiter.kt`（按 tokenHash 滑动窗口，超限 429） |

### 8.2 后端 · AI 子系统（已挪到 `product/experimental/ai/`）

2026-11-17：AI 那一整套（`ai/` 28 个文件 + `http/AgentApiRoutes.kt` + 25 个测试）移到 `product/experimental/ai/`，
**不参与编译、不打包、`/api/agent` 那一组端点不再注册**。
要看某个文件（对话核心 `Agent.kt`、内置工具 `BuiltinTools.kt`、provider、MCP…）去那个目录下找，
路径形状与原来一致：`main/` = 原 `app/src/main/kotlin/io/legado/ai/`，`tests/` = 原测试目录。
恢复方式见 `product/experimental/README.md`。
### 8.3 后端 · 规则引擎 / 脚本（`rules/`）
| 改什么 | 文件 |
|--------|------|
| 规则主流程 | `rules/RuleRunner.kt`(1850) |
| 请求构造 / 逐跳请求 | `rules/RuleHttp.kt`(389，`buildRequest`/`effectiveHeaders`/`fetchDetailedImpl` 等 `RuleRunner.*` 扩展) |
| 扩展点调度 | 已删除（`3650952`，2026-11-21）：`RuleProcessor`/`RuleContext`/`RuleDispatcher` 零使用者，别再找这个文件 |
| 列表取值 | `rules/RuleNodeSelection.kt` |
| 值/拆分/搜索流 | `rules/RuleValue.kt` · `rules/RuleSplit.kt` · `rules/SearchFlow.kt` |
| 响应解码/限读 | `rules/ResponseBody.kt` |
| JS 沙箱（最重） | `rules/JsSandbox.kt`(2177) · `rules/JavaPackages.kt`(1417) |
| 脚本缓存/加密/HTML | `rules/ScriptCache.kt` · `rules/ScriptCrypto.kt` · `rules/ScriptHtml.kt` |
| JS 守卫/映射 | `rules/JsGuard.kt` · `rules/JsMapObject.kt` · `rules/JsoupBridge.kt` |

### 8.4 后端 · 数据 / 书源 / 其他
| 改什么 | 文件 |
|--------|------|
| 书源仓储（CRUD/批量/体检编排） | `data/SourceRepository.kt`（**一律放 data/**，别放 source/） |
| 书源 DAO / 体检 | `data/SourcesDao.kt` · `data/SourceHealthDao.kt` |
| 书架仓储 / DAO | `data/BookshelfRepository.kt`(552) · `data/ShelfDao.kt` |
| 连接池（只一条写连接） | `data/Database.kt` · `data/db/` |
| Cookie/登录/会话 | `data/CookieDao.kt`(714) · `data/LoginDao.kt` · `data/SessionCookies.kt` |
| 阅读/缓存/RSS/替换/脚本缓存 DAO | `data/ReadingDao.kt` · `data/CacheDao.kt` · `data/RssDao.kt` · `data/ReplaceRuleDao.kt` · `data/ScriptCacheDao.kt` |
| 书源 WebView 代理 | `source/WebViewProxy.kt`(814) |
| 共享请求 / 响应 DTO（`:core:model`） | `product/core/model/src/main/kotlin/io/legado/model/` 下 `SystemModels.kt` · `SourceModels.kt` · `DiscoveryModels.kt` · `ReadingModels.kt` · `BookshelfModels.kt` · `ReplaceRuleModels.kt` · `BackupModels.kt` · `FeedbackModels.kt` |
| 出站网络与指标基础设施（`:core:ops`） | `product/core/ops/src/main/kotlin/io/legado/ops/` 下 `NetworkSecurity.kt` · `PinnedProxy.kt` · `GuardedHttpClient.kt` · `Metrics.kt` |
| SQLite 引擎 / 建表 / 快照（`:core:data`） | `product/core/data/src/main/kotlin/io/legado/data/core/` 下 `DatabaseEngine.kt` · `ConnectionPool.kt` · `Schema.kt` · `DbSnapshot.kt`；业务迁移注入 `initialize {}`，DAO 暂留 `app` |
| MP3 时长估算 | `tts/TtsSessionService.kt`（`Mp3DurationEstimator`；对应 `Mp3DurationEstimatorTest`） |
| TTS 会话 | `tts/TtsSessionService.kt` |
| 入口/healthz/版本/组合根 | `Application.kt` · `AppContainer.kt` · `BuildInfo.kt` · `BrandStore.kt` · `DesktopLauncher.kt`(607) |

### 8.5 前端（`product/web/src/`）
| 改什么 | 文件 |
|--------|------|
| 阅读器（状态中枢） | `features/reader/ReaderScreen.tsx`(2491) |
| 阅读器 hook/展示 | `features/reader/` 下 `useReader*`(`useReaderPositionJump`=跳转原语：`jumpToNote`/`jumpToSearchHit`/`jumpToNotePosition`) · `ReaderBody`/`ReaderOverlays`/`ReaderChrome`/`ReaderCatalog` |
| 书架页 | `features/bookshelf/ShelfPage.tsx`(975) · `LibraryPage.tsx` |
| 书源编辑器 | `features/source-editor/SourcesPage.tsx`(965) · `SourceLoginModal/UiPanel` · `SourceEditorPanel` · `SourceHealthModal` |
| 书源清单（单一数据源） | `lib/sourceCatalog.ts`（`subscribe/getSnapshot/load/invalidate/replace`：请求合流、缓存、失效、乐观排序回滚）；`SourcesPage`·`SourceSwitchModal`·`main.tsx` 共同订阅，别再各自 `api.sources()` |
| 后台更新提示 | `lib/updateHint.ts`（6h 节流、失败静默、只认 `available`）；`main.tsx` 拿到 `/healthz` 版本后触发，小圆点在 `app/AppHeader.tsx` 的 `.brand-version-dot` |
| AI 连接/悬浮球（已挪走） | 前端 12 个组件 + `lib/aiChatStore.ts`·`aiToolGroups.ts`·`api/domains/agent.ts` 已在 `product/experimental/ai/web/`；界面无入口 |
| 通用模态 | `components/ReplaceRulesModal` · `SourceSwitchModal` · `BookDetailModal` |
| 设置/Cookie | `features/settings/CookieSection.tsx` · `app/AppHeader.tsx` |
| 统一 API 客户端（fetchWithMetrics） | `lib/api/client.ts` · `lib/performance.ts` |
| 书源分组词表（前后端两份） | `lib/sourceGrouping.ts` 的 `HEALTH_TAGS` |
| RSS | `features/rss/RssPanel.tsx` |
| 备份插件页 | `plugins/backup/BackupPage.tsx` |
| 入口 | `main.tsx`(846) |

### 8.6 测试（改完先跑对应门禁）
- 后端：`app/src/test/kotlin/io/legado/`——`RuleRunnerTest` · `ApiRoutesHttpTest` · `E2EScenariosTest` · `DatabaseTest` · `BackupImportTest` · `SourceLoginTest`
- 前端：`web/test/`（node:test runner）——`ReleaseNotes`/`HealthTagVocabulary`/`VersionTracks`/`ArchitectureBoundary`
- 文件数/项数不抄这里（会漂移），以当次实跑与 `product/docs/restructure/facts.md` 为准。跑法见 §2，勿逐文件试。

## 9. 探索纪律（防止「疯狂读文件撑爆上下文」，工具无关）
> 本仓库同时被多种 AI 工具使用（CodeBuddy / Qoder / Codex·Claude / Cursor / Gemini）。协议在 `CLAUDE.md`·`.cursorrules`·`GEMINI.md` 各放一份自包含精简版，加上本完整版（AGENTS.md），无论哪个工具加载都会先读到「别乱读」这条铁律。**三份精简版由 `scripts/protocol-template.md` 生成：改协议只改模板，再 `npm run protocol:sync`；`npm run protocol:check`（CI 已接）防三份漂移。** 下面是对所有工具通用的纪律：
1. **定位用 §8 表，不用探索**。表里给出的文件/符号直接 `Read(offset,limit)` 读相关窗口（≤150 行），不要整篇读。
2. **探索性/横向扫描一律委派到隔离上下文**：工具若支持 subagent（CodeBuddy 有 `.codebuddy/agents/code-explorer.md`，Codex/Claude/Cursor 也有各自 subagent 机制），就让它**在隔离上下文**里读，只回 `file:line` 引用 + ≤8 行片段，绝不把整文件灌进主上下文；不支持 subagent 时，自己严格做到第 3 条。主上下文保持精简 = 不重复读、不累积。
3. **绝不「先读一堆再找」**：先 `Grep`/`Glob` 拿到符号位置，再定向 `Read`。能 `grep` 回答的别 `Read`。
4. **重文档只懒加载**：`docs/ARCHITECTURE`(760 行)/`product/CHANGELOG`(684 行)/`API-REFERENCE`(294 行) 只在需要具体章节时用 `Grep` 定位行号再读那段；不要每轮重读，也不要全篇读。
5. **跨轮不重复读同一文件**：已读要点记到计划/记忆里，下轮直接引 `file:line`。
6. **禁用全仓「读一遍总结」式探索**（含子代理）：那会把全仓内容搬进上下文，正是 token 爆炸根因。
