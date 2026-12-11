
# 进度看板与风险登记

> 最后更新：2026-12-11 13:55。每轮结束更新「看板」「本轮完成」「待裁决」三节；风险只增改状态，不删除。

## 1. 看板

| 编号 | 专项 | 状态 | 产出 | 下一步 |
| --- | --- | --- | --- | --- |
| R1-00 | 总控 | 🟢 已建立 | 本目录五份文件（README / roadmap / progress / decisions / evidence-index）+ `contracts.md` | 收 R1-01 交付并做交叉审核 |
| R1-01 | 官方架构 | 🟢 已交付并通过验收（2026-12-10 23:26） | `01-architecture/研究-R1-01-官方架构事实地图-2026-12-10.md`（274 行，F32/I7/H5/R1） | 其 H3/H4 已分派 R1-02/R1-05 |
| R1-02 | 阅读器 | 🟢 已交付并通过验收（2026-12-11 00:33） | `02-reader/研究-R1-02-阅读器事实地图-2026-12-10.md`（272 行，F47/I7/H5/R5） | 其交接建议已并入 R1-05 |
| R1-03 | 规则引擎 | 🟢 已交付并通过验收（2026-12-11 00:25） | `03-rules/研究-R1-03-规则引擎事实地图-2026-12-10.md`（220 行，F65/I4/H9/R16） | 其 H 已并入 04/05 起点 |
| R1-04 | 网络 | 🟢 已交付并通过验收（2026-12-11 01:07） | `04-network/研究-R1-04-网络层事实地图-2026-12-10.md`（261 行，F69/I1/H6/R5） | 退化判据 11 类已落表 |
| R1-05 | 数据缓存 | 🟢 已交付并通过验收（2026-12-11 00:44） | `05-data/研究-R1-05-数据与缓存事实地图-2026-12-10.md`（223 行，F56/I7/H7/R5） | H3 已答；正文无 TTL 结论转 06 |
| R1-06 | 生态对照 | 🟢 已交付并通过验收（2026-12-11 01:45） | `06-ecosystem/研究-R1-06-机制对照-2026-12-10.md`（195 行，F41 编号/82 次，I4/H3/R2） | 差异已并入 R1-07 |
| R1-07A | 本仓盘点 | 🟢 由 G0 承担 | `docs/design/g0-architecture-map/G0-01-…`（本仓 `@a043f06`） | 07 只做与 01 的模块表对齐 |
| R1-07B | 双向映射 | 🟢 已交付并通过验收（2026-12-11 02:11） | `07-legadoq/研究-R1-07-双向映射与重构清单-2026-12-10.md`（287 行，F9/I3/H5/R14） | 14 张任务卡；R13 已实施（`d0656a3`） |

状态口径：🟢 已交付并通过验收 · 🟡 有底子但未按本层契约验收 · ⚪ 未启动 · 🔴 阻塞。


1. **基线实测并锁定**（E1，本机实跑）：
   - `E:\legado-out\upstream-legado`：`git log -1` = `330e606`（2026-11-01），`rev-list --count` 双向均 0，`git status` 干净，48 MB，1,575 个 `.kt`。
   - `E:\legado`：`HEAD=a043f06`，相对 `142598a0` 仅 +1 次提交（`feat(ui): 书架与书库的可见改动`）；工作树 22 个并行改动 + 2 份未跟踪设计文档。
   - `git ls-remote origin HEAD`（上游）失败：`Recv failure: Connection was reset` → 在线状态不可核（D008）。
2. **口径合并**：`E1–E5` 保留为来源等级，新增 `F/I/H/R` 为结论类型，双轴并存（D001）；未迁移任何 CSV。
3. **目录并入**：总控与专项目录建在 `docs/research/ecosystem/` 下，不另开平行树（D003）。
4. **产出六份文件**：`README.md`、`roadmap.md`、`progress.md`、`decisions.md`、`evidence-index.md`、`contracts.md`。
5. **跨轨顺手修**：新建 `docs/design/README.md` 补登该目录 7 份文档（此前文档卫生门禁 ① 项因两份未索引设计文档而红）。这是索引补登，不是设计轨的产出，该轨可随时替换。
6. **R1-01 已收并验收通过**（2026-12-10 23:26）。抽检 8 项全部命中：`settings.gradle:68-70` 三模块、`App.kt:75` `onCreate`、`WelcomeActivity.kt:129 startMainActivity`、`MainActivity.kt:122-125`、「`AppDatabase.kt:70-75` `appDb by lazy`」、`ChapterProvider.kt`=812 行、`provider/`=4,171 行、`modules/book` 21 个 `import android`、`app/src/test` 421 个 `.kt`、workflow 12 个（`ls .github/workflows` 数到 13，多的是 `legado.jks`）。两处记账瑕疵已登记：正文自称 F36 但带编号的 `[Fn]` 只有 32 个（F2–F5 在表内以行标签出现，未统一编号）；`AppDatabase` 摘录漏掉 `allowMainThreadQueries()`（`AppDatabase.kt:74`），而这条正是 H3「单写串行化」的关键证据，已连同 H3 转给 R1-05。
7. **阶段 2 开工**：R1-02（阅读器）与 R1-03（规则引擎）并行启动，各自契约已把 01 的 F 结论与 H 列表作为起点喂入，避免重复取证。
8. **R1-02 收件**（272 行，F46/I7/H5/R5，7 张映射表）：内容通过。核到实质问题——`durChapterPos` **不是页码也不是百分比**，而是「标题+正文」排版串内的字符偏移（`ReadBook.kt:181` 定义、`:1457` 递推）；重排版必须重锚（`preserveCurrentPositionForRefresh:779` → `currentPositionAnchor:2157`，锚文 64 字）。最危险一处：`contentLoadFinish:1553` 静默丢弃 `dur±1` 之外的章、`saveRead:1895` 在 pending 跳转时静默 return → 切章与在途排版交错时正文与进度同时丢且无信号。**不合格项**：`openChapter` 实为 `:1114`（文档写 1124）、`clearTextChapter()` 实为 `:1127`（写 1124），`ContentSaveFence` 不是独立文件而是 `BookHelp.kt:110-124` 内的类 → 已退回重核全部行号。
9. **R1-03 收件**（218 行，F65/I4/H9/R16）：内容通过，数字抽检全中——`JsExtensions.kt` 1,389 行/118 个 `fun`、`App.kt:244-252` 恰 9 条 `RhinoWrapFactory.register`、`CompatGoldenTest.kt` 14 个 `@Test`、`AnalyzeUrl.kt:482` 是 WebView 分支。**不合格项**：全篇只写裸文件名（`AnalyzeRule.kt:255`）、本仓侧写半截路径（`rules/RuleRunner.kt:159`）→ 已退回改全路径 + 复核 46 个键与 Rhino 暴露类计数。
10. **契约反哺**：两条返工暴露的是 §0 契约漏洞（"给 `文件:行`"没规定路径形态），已在 `contracts.md` §0 写成硬格式，后续专项不会再犯。这正是把验收结果回灌契约的用途。
11. **R1-02 第二次返工通过**：修正 30 处行号 + 53 处路径形态（30 个文件各给全路径、重复处简写）。我独立复核：全文 71 条带行号引用，54 条简写全部能在前文找到对应全路径，缺目录段的路径 **0** 条；F47/I7/H5/R5 与初版一致，未增删事实。R1-02 由此定稿，其交接建议（`char_offset` 纯正文偏移 vs 上游排版串偏移的语义分歧）已转给 R1-05 定口径。
12. **R1-05 交付并返修通过**（223 行，F56/I7/H7/R5）。H3 定案：上游**没有** Room 执行器（`setQueryExecutor`/`setTransactionExecutor` 全仓 0 命中；`AppDatabase.kt:71-76` 构建链无执行器），「单写串行化」只在 `globalExecutor`（`help/ExecutorService.kt:6`）15 处调用点成立，另有 4 条反例走 `Dispatchers.IO`/`viewModelScope`；`allowMainThreadQueries()` 仅取消主线程断言，不加锁不改串行性。版本 113、手写迁移 40 条、AutoMigration 63 条已复核。正文缓存 `book_cache/<folder>/<idx>-<titleMD5>.nb` **无 TTL**，只靠代际 + 三把清道夫；KV `caches` 表才是 50MB LRU。返修只因 10 个调用点文件缺全路径 + 一处 `:752-` 开区间，已补 11 条引用、残留 0。
13. **R1-04 交付并格式返修通过**（261 行，F69/I1/H6/R5，108 条引用全为完整路径）。实质结论：上游不是"三个 OkHttp 客户端"而是**一族**（主 15/15/60/60s + TLS 全放行 + 7 层拦截器、漫画客户端、`ObsoleteUrlFactory` 适配层，`App.kt:109` 全局安装）；WebView 判据只有 `webView` 字段（`AnalyzeUrl.kt:926`），**POST 仍先走 OkHttp**；Cookie 以 eTLD+1 为键、**跨书源不隔离**。返修只因标记写成 `**F63**` 粗体、一处裸路径，已统一为 `[Fnn]` 并补全。
14. **R1-06 交付并返修通过**（195 行，F41/I4/H3/R2，5 张机制×仓表）。四仓 HEAD 全核（`330e606c`/`86d69ca9`/`8b87c5ab`/`e111bf66`），**仅 md3 晚于上游基线** → sigma/archive 缺项属"未跟进"、md3 缺项才是"主动偏离"。四仓 9 条 `RhinoWrapFactory.register` 完全同构（逐仓 `sed` 数出 9/9/9/9）——分支改了引擎/缓存/几何，没人动 JS 暴露面。`paragraphAnchor` 上游 4 文件命中、三分支 0；三分支 `rhino = "1.8.1"`。返修：44 条裸引用改为「仓标签+完整路径」，终检 89 处带标签、0 无标签。
15. **R1-07 交付并验收通过**（287 行，F9/I3/H5/R12；87 条引用全可解析，0 失败）。五子系统健康度：阅读器 A、规则引擎 B、网络 B、数据 **C**、桌面外壳 B。P0 三卡：R01 正文缓存身份化+保留窗口+上限淘汰；R02 `script_cache` 过期行清理（回滚零代价）；R03 进度写入护栏（**等 G1-02-B 决策**，先 `warn`）。12 卡均带改动边界/依赖/验收命令/回滚；不立项 4 项（页模型重写、迁 Rhino 1.8.1、搬 POST 先 HTTP、补搜索历史表）。两处待拍板：位置以谁为准、是否接受 34 源零实现（AUDIT §2 的 3.5%）。
16. **交叉审核（2026-12-11 08:56）**：按 `README.md §1.5` 补做收件后审核，产出 `00-master/cross-audit-2026-12-11.md`。实测裁决 3 条：X-01「三个 OkHttp 客户端」→ `ObsoleteUrlFactory` 是 `java.net` 适配层、语义为「一族」（以 R1-04 为准）；X-02 上游 `AppDatabase.kt` 构建链 `:70-75`→`AppDatabase.kt:71-76`（以 R1-05 为准）；X-03 07 的 2184 行 vs `AGENTS.md` 2177 属时间点差异，只记 K-09 不改协议文档。抽检 6 条重叠断言全一致（`durChapterPos` 语义、9 条 `RhinoWrapFactory`、`globalExecutor`、`ContentSaveFence`、34 源/967、46 键）。回改：01 `[F15]`、`evidence-index.md` §5、07 §2 三处已标注出处；`decisions.md` 增 D009；`README.md` 索引入口增一行。门禁 4/4 PASS。
17. **位置优先级实测（附加件）**：写出 `07-legadoq/附-位置优先级实测-2026-12-11.md`（62 行，6 场景 × 2 来源矩阵）。核心实测：视口采样来源下 A 锚点优先/B checksum 优先/C 混合 **Δ段=0、Δ字=0 全一致**；唯一差异是「跳转来源 within=8 且 checksum 相符」时 B 保精度、A 丢 8 字；段增删时 checksum 只检出不能纠偏（Δ段 ±1 不变）。据此落 D010：不全局切、R03 维持 warn、跳转来源分流列 P2、段落指纹列 P1 研究项。门禁 4/4 PASS（187 链接）。
18. **位置优先级实测与 H1/H2 收口**（2026-12-11 09:43）：`07-legadoq/附-位置优先级实测-2026-12-11.md`（74 行）给出 6 场景 × 3 方案矩阵。结论：阅读进度全部来自视口采样（`within` 恒 0），A/B/C 六场景零差异——「以谁为准」不是主矛盾，R03 维持 `warn` 合理；checksum 只是检测器不是导航器，Δ段 ±1 只有段落指纹能消；跳转来源是唯一可立即受益子集（按来源分流，不做全局切换）。H1 已闭合（`paragraphStarts`/`positionChecksum` 只依赖 `content`+`scriptMode`，两模式共用一份 `starts`：`product/web/src/features/reader/ReaderScreen.tsx:571-578`、`:584-587`、`usePaginationMeasurement.ts:159`），附带 `ReaderScreen.tsx:810` 注释漂移记 K-10。H2 部分闭合：`reading_progress` 基表 6 列（`product/core/data/src/main/kotlin/io/legado/data/core/Schema.kt:43-47`），指纹需加列+迁移；`product/app/src/main/kotlin/io/legado/data/ImportDao.kt:183-196` 导入时本就置空锚点与 checksum，故协议 v2 指纹必须连带定义「备份是否携带」，否则跨机恢复即失效。
19. **07 卡片表按实测追加两卡**（2026-12-11 10:04）：任务卡由 12 张增至 14 张。R13「跳转来源按 checksum 落点（按来源分流）」列 P2（依据附录 §3.2：checksum 相符时 B 保 8 字、A 丢 8 字；视口路径不动）；R14「段落指纹进协议 v2（研究卡）」列 P1（消 Δ段 ±1 的唯一路径，含备份是否携带的取舍，对齐 `ImportDao.kt:183-196` 的导入置空语义）。同时把 07 §7 第 7 条「需要拍板」改为「已收口（D010）」：全局换优先级实测零收益，R03 维持 `warn`。计数行同步为 R14 张，门禁 4/4 PASS
20. **R02 实施完成（2026-12-11 12:12）**：`script_cache` 过期行回收落地，两处文件 + 一条测试。① `product/app/src/main/kotlin/io/legado/data/ScriptCacheDao.kt` 新增 `deleteExpiredScriptCache(now)`，只删 `deadline > 0 and deadline <= now`，复用既有 `idx_script_cache_deadline`（`product/core/data/src/main/kotlin/io/legado/data/core/Schema.kt:192`）。② `product/app/src/main/kotlin/io/legado/AppContainer.kt` 在 `start()` 的封面孤儿回收之后调用，`runCatching` 包住并把条数写进启动日志。③ `ScriptCacheTtlTest` 追加一条：过期删、未过期留、`deadline=0` 留、二次调用返回 0。验收 `./gradlew :app:test --no-daemon --tests "io.legado.ScriptCacheTtlTest"` → **4 tests, 0 failures**（`product/app/build/test-results/test/TEST-io.legado.ScriptCacheTtlTest.xml`）。与 R02 卡的两处收窄（不做每小时定时器、不加默认关配置项）已在卡片「实施记录」里写明理由。
21. **R01（正文缓存上限淘汰）已实施并推送**（2026-12-11 13:29）：三态开关 `LEGADO_CONTENT_CACHE_EVICTION=off|dry-run|on`（默认 `dry-run` 只打日志、不删行）；`CacheDao.evictBookContentCache(bookUrl, sourceId, keepWindow=5, maxChapters=2000, mode)` 先 `count` 再 `select book_url, chapter_index order by chapter_index desc` 挑窗口外最久未用，删行后回写 `book_cache_status.cached_chapters`、并向 `contentCacheEvictionLog` 记一条 `deleted`；触发点在 `BookCacheService` 每章缓存完成后。验收：新增 `ContentCacheEvictionTest`（阈值下 dry-run 不删、超阈值删最少、现状 clean 不动数据）+ `AppConfigEnvWiringTest` 登记新键；全量 `:app:test` 三轮（第 1 轮 1 条网络假失败、第 2 轮 `RuleHttpRedirectTest` 10 条 `example.com` DNS 假失败、第 3 轮 `1354 tests / 0 failures`）。提交 `2789df1 feat(cache): 正文缓存超上限时按最久未用淘汰，默认 dry-run 只记候选`，已 `812bb7c..2789df1` 推到 `origin/main`。工作区仍有 19 个并行改动未提交，与本轮无关。
22. **R13 实施并推送**（2026-12-11 13:55，`d0656a3`）：新增 `content/jumpTarget.ts`（`placeJump`）+ `test/JumpTarget.test.ts`（5 条：v2 精确、仅字形变降段首、legacy 相符/不符、锚点越界夹末段），`useReaderPositionJump.ts` 的笔记跳转改为带身份校验，搜索命中不受影响。前端全量 **1560 tests / 0 fail**、`tsc -b` 与 `tsc -p tsconfig.test.json` 均 0，`changelog:check` 通过（条目已同笔提交）。首推遇 GitHub 连接失败，重试后 `2789df1..d0656a3`。。
23. **R07 实施并推送**（2026-12-11 14:36，`ff0d715`）：章节序号边界集中到 `product/app/src/main/kotlin/io/legado/data/ChapterIndexPolicy.kt`（`canLoad`/`canSelect`/`clamp`/`keepWindow`/`isOutsideKeepWindow`），三处调用替换——`ShelfDao.clampShelfProgress` 用 `clamp(chapterCount-1, chapterCount)`、`CacheDao.evictBookContentCache` 用 `keepWindow(keepChapterIndex, keepWindow)`、`ReadersRoutes` 两处内联 `<0` 用 `canLoad(x, 0)`；新增 `ChapterIndexPolicyTest` 5 条。定向 3 类 14 tests 全绿，后端全量 **1361 tests / 0 failures**。卡内已写实施记录；「applied 布尔」半叶因本仓端点返回体不带该字段、加字段会改接口契约，留待 R03 一并评估。推送前远端已前进 1 个提交，用 `rebase --autostash` 变基后 `242306b..ff0d715` fast-forward。

## 3. 风险登记

| 编号 | 风险 | 影响 | 对策 | 状态 |
| --- | --- | --- | --- | --- |
| K-01 | 上游快照已 39 天（`330e606c` 2026-11-01），且网络不可达，无法确认是否有新提交 | 机制结论仍成立，但「上游最新」类判断全部不可用 | 只对 `330e606c` 负责；活跃度沿用 2026-12-09 快照并标 `as_of` | 开放 |
| K-02 | 工作树 22 个并行改动 + 未跟踪设计文档，行号随他人提交漂移 | `F` 里的行号可能复现失败 | 结论绑 sha；引用本仓行号标「工作树，<时间>」；交付前用 `git show <sha>:<path>` 复核 | 开放 |
| K-03 | 文档卫生门禁此前为红（`docs/design` 两份未索引） | 任何提交被挡 | 本轮已补 `docs/design/README.md`；复跑门禁确认 | 已处置 |
| K-04 | 子代理无产出（V1.1 轮次里 `verify-eco` 启动后失败、零产出，见 `../README.md` §2.1） | 阶段停摆、白烧上下文 | 契约要求「文件落盘 + 5 行摘要」；总控按文件存在性与 §3 通用门验收 | 开放 |
| K-05 | 证据降级：README 自述（E3）被写成 `F` | 结论不可信，重构方向被带偏 | 每条 `F` 必须能被 `git show` 复现；抽检 10% | 开放 |
| K-06 | 多对话重复检索（七个专项各读一遍同一批文件） | 成本翻倍、结论互相矛盾 | `evidence-index.md` 为开工必读；重复检索视为不合格交付 | 开放 |
| K-07 | 七份报告拼接冒充「统一知识库」 | 冲突无人裁决 | 总控收件后必须做交叉审核（`README.md` §1.5），冲突进 §4 | 开放 |
| K-08 | 引用格式失控：只写文件名（`AnalyzeRule.kt:255`）、半截路径（`rules/RuleRunner.kt:159`）、把类名当路径（`ContentSaveFence.replace:110`），以及行号整体漂 3 行 | F 无法 `sed -n` 复现，等于证据失效 | 已反哺 `contracts.md` §0：只认仓库相对完整路径，范围写 `起-止`，类成员写「路径:行（该文件内的 类.成员）」；02/03 已退回重做 | 处置中 |

| K-09 | 07 报告写 `ReaderScreen.tsx` 2,184 行、`AGENTS.md` 写 2,177 行 | 两个数字都对，只是时间点不同；协议文档行数会漂移 | 只记不动：研究文档自洽，总控无权改协议档的规模数字 | 已记录 |
| K-10 | `ReaderScreen.tsx:810` 注释称「分页与滚动是两套 `starts`」，与实现不符（两模式共用同一份） | 后续读者会据此误判跨模式坐标风险、写多余兼容分支 | 本轮不改产品代码，已在附录 §4.4 与 D010 写明，待实施阶段顺手改注释 | 待实施 |

31. **R04 实施：登录头按同站判定**（2026-12-11 20:21，提交 `33f3ba5`）：
    - 上游 `up:app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeUrl.kt:154-170` 直接回答了卡内两问——按**注册域**比较、注册域相等即保留、判不出域时保持原行为；卡内「封面 CDN 同主域不带」是笔误。
    - 纯函数落在 `本:product/app/src/main/kotlin/io/legado/rules/RuleUrlSupport.kt`：`registrableDomainOf`（去端口/大小写/尾点，IP 与单段原样，多段 TLD 折三级）+ `isSameSite`（空则 `true`）；`RuleHttp.kt` 以**首次请求 host** 为基准逐跳判定，替代原 host 精确比较。
    - `rules/` 不 import `source/WebViewProxy`（`ArchitectureBoundaryTest` 基线相等），多段 TLD 表因此保留两份，注释写明同步义务。
    - 测试：`RuleHttpRedirectTest` 12 条原样（跨主机剥/同主机保留）+ 新增 `RuleLoginHeaderScopeTest` 6 条纯函数用例；干净 worktree `E:\legado-out\wt-r04`（HEAD=`6d10cf1`+本刀）定向跑两文件 **BUILD SUCCESSFUL**。端到端同站子域用例要 DNS（`NetworkSecurity.resolveAndValidateSafeHttpTarget` 抛 `UnreachableTargetException`），离线不跑，故用纯函数钉住。
    - 全量 `:app:test` 在工作树里出现 1 条非本刀失败：`ApiRoutesHttpTest > reading progress epoch guard routes`（`ReadingProgress` 缺 ContentNegotiation 序列化）——`product/core/model/.../ReadingModels.kt`、`ApiRoutesHttpTest.kt` 属并行会话在制品，另有未跟踪 `ReadingProgressEpochTest.kt`，未触碰。

32. **交接文档**（2026-12-11 20:47）：新增 `00-master/交接-2026-12-11.md`，登记在 `00-master/README.md §2` 表与 `../README.md` 状态行。内容：14 卡落地表（含提交号）、验证现状（后端 1354–1356 绿、前端 1583/1583、门禁 4/4）、未完成与别碰清单（R03 并行、R14 schema 评审、R01 dry-run 观察、ReaderScreen 系列文件）、遗留风险 K-08/K-09/K-10、复跑命令。

33. **R14 落库方案评审**（2026-12-11 21:05）：新增 `07-legadoq/附-段落指纹-v2-schema评审-2026-12-11.md`。结论：v2 最小落点是方案 B（`reading_progress` 加 `paragraph_fingerprint` + `paragraph_index` 两列），备份首版**不带**（与 `ImportDao.kt:183-196` 现有口径一致），三态开关 `dry-run` 起步；`on` 的验收用现有 T 矩阵（段前插/删、段被改写、重复段、旧行 NULL）。开放问题 4 条（算在哪端/带不带版本前缀/与 epoch 正交/图片章恒 NULL）。
34. **R03 切 on 判据**（2026-12-11 21:10）：新增 `07-legadoq/附-R03-切on判据-2026-12-11.md`。只读复核确认护栏已按「`If-Match` → `position_epoch` + `AppConfig.progressWriteMode`（环境变量 `LEGADO_PROGRESS_EPOCH`，默认 `dry-run`）」接线；本文定切换判据（7 天、≥10 次 would-conflict、单书 ≤30%、投诉 0、旧客户端 ≤20%）、观测口径（`server.log` grep 行 `progress-conflict would-overwrite`）、回滚（改回环境变量即恢复）。**实现归并行会话，本仓不改其文件。**

35. **R14 滑动匹配落地**（2026-12-11 21:26）：新增 `product/web/src/features/reader/content/reanchor.ts`（`reanchorByFingerprint`）与 `product/web/test/Reanchor.test.ts`（9 条）。行为：存储段命中 → `exact`；`±window`（默认 3）由近及远 → `moved` + 距离；找不到 → `miss` 退回夹取段号（旧数据路径不变）。**未接线 `planRestore`**：`reading_progress` 还没有指纹列，等协议 v2 落库再消费。单跑 9/9 green；全量 `npm test` 1586/1587，唯一失败是 `SourceTextReads.test.ts` 的基线哨兵（`useReaderNotes.ts` 引用 1→0），来自并行会话未提交改动，非本轮引入。
36. **R03 观测汇总脚本**（2026-12-11 21:29）：新增 `scripts/progress-conflict-report.mjs`（只读 grep `server.log`，无依赖）：输出 would-conflict 次数、涉及书数、章差分布、跨 ≥2 章次数，并按 `附-R03-切on判据` §3 的五个阈值给 ✔/✘/?。合成日志实跑通过（4 次/3 本/50% 集中 → 正确判「未达标」）。

37. **回归抽检与交接表纠错**（2026-12-11 21:36）：按 `README.md §1.5` 对 13 笔落地提交做 `git show --stat` + 文件存在性抽检，结果写进 `交接-2026-12-11.md §2.5`（12 卡全部在位、单测文件均在）。**同时发现初版交接表 6 个提交号不是仓库对象**（凭记忆写的），已按 `git log` 全部更正并在文首留痕；教训记入该文档 §2.5 末段。前端全量当时 1586/1587，唯一失败是并行会话改 `useReaderNotes.ts` 触发的基线哨兵，非本轮引入。

38. **R14 接线到 `planRestore`**（2026-12-11 21:48）：`restorePosition.ts` 增四个可选入参（`savedFingerprint`/`fingerprintIndex`/`paragraphTexts`/`fingerprintWindow`），只在同时给「段落文本 + 指纹」时调用 `reanchorByFingerprint`，`miss` 不改判据；不传时返回对象键不变（老快照逐字节一致）。`product/web/test/ReanchorWiring.test.ts` 4 条：未传文本不消费、段前插入纠正 2→3、miss 保持、exact 保持。

39. **R14 备份口径二阶问题 + K-10 注释纠错**（2026-12-11 23:27）：`附-段落指纹-v2-schema评审` 增 §9——① 两列语义不对称（指纹跨设备可比、段号不可比）；② 三向兼容矩阵，已用 `Application.kt:218` 的 `ignoreUnknownKeys = true` 证实「旧读新」只丢精度不报错；③ 关键结论「导入侧不对位、恢复侧才消费」（导入时本机通常无正文）；④ 与 R11 `anchorsReset` 的口径冲突（进备份后需拆「带指纹/旧格式」两个维度）；⑤ 建议保留 §4「首版不进备份」但先建列。同时修 K-10：`ReaderScreen.tsx:865` 注释原称「分页与滚动是两套 starts」，与实现不符（`paragraphStarts` 只由正文算出、两模式共用），改为「charOffset 只在内容校验对得上时有意义，段号是两模式共用坐标」。

40. **护栏↔存档器接缝判据**（2026-12-11 23:42）：新增 `product/web/test/ProgressWriteGuardE2E.test.ts` 5 条，按 `ReaderScreen` 实际链路（取样 → `shouldSuppressProgressWrite` → 放行才 `persist`）搭夹具：`loading` / `chapterLoaded=false` / `restored=false` 三种状态一次都不落库；三者可信时恰好一条且位置原样；放行后 `charOffset=-1` 仍被 `progressSaver` 的 `sanitize` 清掉位置（两道防线各自独立生效）。全量 1611/1611 绿。

41. **新备份未知字段兼容性钉成测试**（2026-12-12 00:13）：`BackupImportTest` 增 1 条「新备份的未知字段被忽略而不是整包失败」——合成 `bookSource.json`/`bookshelf.json`/`readingProgress.json` 全部携带未来字段（`paragraphFingerprint`、`paragraphIndex`、`positionEpoch`、嵌套 `futureField`），实测导入成功且书源/书架/进度三条都在；`BackupImportTest` 现 31 项全绿。这把 §9.2「旧读新只丢精度不报错」从「读配置推断」升级为「实跑证据」（首次断言写错成 `https://future.example/`，实测不带尾斜杠，已改）。

## 4. 待裁决

| 编号 | 事项 | 选项 | 建议 |
| --- | --- | --- | --- |
| Q-01 | R1-01 以什么形态启动 | ① 本会话内的隔离子代理；② 另开对话按 `contracts.md` §1 手工启动 | **已决：选①**（2026-12-10 22:48），实测交付达标、抽检全过，02/03 沿用同形态 |
| Q-02 | `docs/design/**` 这套未提交的设计文档由谁统一提交 | ① 设计轨的对话自己提交；② 总控在阶段 1 结束时一并提交 | ①；总控只做索引补登 |
| Q-03 | R1-02 与 G1 的边界是否再收紧 | ① 按 D007（R1 只写上游）；② 允许 R1-02 顺带修 G1 的缺口描述 | ①：避免两份文档对同一缺口给出不同结论 |
| Q-04 | 06 是否等 02–05 全部完成 | ① 严格等（原方案）；② 先做阅读器一组 | ①；分支对照一旦拆散，结论价值大半 |
| Q-05 | 两侧 `char_offset` 语义不做统一是否可行 | ① 由 R1-07B 在重构规划里定唯一语义与迁移口径；② 现在就让 R1-05 补一份「位置字段对照 + 迁移映射」 | ①暂定：R1-05 已声明 Reader 侧语义归 R1-02，重复开工更贵；但 07B 必须把「上游排版串偏移 vs 本仓正文字符偏移」写成迁移风险项 |

## 5. 跨轨事项（不属于本层，但要盯）

- `docs/design/**`：7 份文档已补索引，仍全部未提交；工作树里的 22 个改动也未提交。
- `docs/research/ecosystem/*.csv`：`as_of=2026-12-09`，到期日 2027-01-08；到期需重取或标 `stale`。
- 文档卫生门禁：本轮后应回到 4/4 PASS；若仍红，先看是不是别的轨新增了未索引文档。

22. **R12 落地并推送**（2026-12-11 15:58，`5260549`）：封面缓存卫生改为两段——`CoverCache.scanOrphans`（只读：悬空登记数、未登记文件数与字节）+ `purgeDanglingRows`（只摘「登记了但文件没了」的行），启动时调用并记日志；`forgetDanglingCoverRows` 与 `forgetCover` 分开（前者不碰书架 `cover_key`）。未登记文件**不删**：目录与正文配图共用，误删会让读者回那章少图。判据 `CoverCacheOrphanTest`（悬空 1、未登记 1、摘完再扫 0、文件不动）；干净 worktree 全量 `:app:test` 绿、定向三测在最终 HEAD 上复跑绿。实施偏离卡面的原因已写回 R12 卡。

23. **R11 落地并推送**（2026-12-11 16:26，`28162bc`）：备份导入清空段落锚点时如实计数并冒到接口（`LibraryImportResult.anchorsReset` / `BackupImportSummary.anchorsReset`），前端 >0 提示「落点回到章首附近」。计数只算「真的会被覆盖」的行（`updated_at <= 备份时间`，与 upsert 的 where 同条件），初版漏这个条件被测试抓住改了。判据 `BackupImportTest` 新增 1 条；后端全量 `:app:test` 绿、前端 1560/0、`tsc -b` 绿；CHANGELOG 新增条目同批提交。

24. **R10 落地并推送**（2026-12-11 17:36，`cc1715b`）：`UrlOptions` 增 `timeoutMs`/`followRedirects`（缺省 `null` = 旧行为）；`capToDeadline` 取「整趟剩余 / 源声明 / 默认 20s」最小；`followRedirects:false` 时 3xx 原样返回 `Fetched`。判据 `LooseUrlOptionsTest` +2、`RuleHttpRedirectTest` +1；全量 1355/0。收窄：`dnsIp`/`proxy` 未做。

25. **R08 落地并推送**（2026-12-11 17:36，`d9dae95`，`[no-changelog]`）：`RuleUrlSupport.kt` 新增纯函数 `supportsPageSelection(rule)` 与 `PageSelectionSupport`（`{{page}}` 明确 / `@js:`·`<js>` 可能 / `<1,2,3>` 清单），不执行源 JS、暂零调用方。判据 `PagingRuleStaticTest` 7 条。

26. **R05 落地并推送**（2026-12-11 17:58，`cc0e080`）：书源列表（含批量模式）按体检基线给 `needs_webview` 的源打「需渲染JS」徽标，`SourceHealth.kt:107` 文案改成「不是源坏了 + 装浏览器插件/换搜索地址」。只读 `loadBaseline()`，API 契约未动；前端 1562/0、`SourceHealth*` 绿。收窄：没给 DTO 加 `requiresWebView`，未体检的源不显示徽标。

27. **R04 评估后暂缓**（2026-12-11 18:03）：卡内「同站才发」与验收判据「同主域 CDN 不带 Authorization」方向相反，且 `registrableDomain` 为启发式自表、非 PSL；凭据外发属出站安全边界，按 `AGENTS.md §7` 需单独研究。已在 07 卡内写明两问（基准取主机还是二级域 / 二级域相等是否保留），不实施。至此 P1/P2 除 R14（研究卡）外全部有结论：R01(已实施,off)/R02/R03(已具备)/R04(暂缓)/R05/R06/R07/R08/R09(已具备)/R10/R11/R11b(已具备)/R12/R13 均已推送或结案。

28. **R14 研究卡落地**（2026-12-11 18:30）：`docs/design/g1-reading-state/附-R14-段落指纹研究卡-2026-12-11.md`。内容：v2 字段 `paragraph_fingerprint`（可空 hex16，去空白首尾各 12 字+段长哈希）、恢复时 ±3 窗口唯一命中才纠正段号、零/多命中退现有优先级、备份**不携带**（对齐 `ImportDao.kt:183-196` 置空语义）、开关默认 off、6 条判据（未实跑）、3 个开放问题（算法阈值/是否给笔记用/跨端同步）。至此 14 张卡全部有结论：实施 10 张、已具备 3 张（R03/R09/R11b）、暂缓 1 张（R04）、研究卡 1 张（R14）。

29. **R14 参考实现与算法改判**（2026-12-11 18:41）：`docs/design/g1-reading-state/reference/paragraphFingerprint.ts` + `.test.ts`（11 条全绿，`cd product/web && npx tsx ../../docs/design/g1-reading-state/reference/paragraphFingerprint.test.ts`）。实测打翻初稿：`首尾各 12 字 + 段长` 在 5000 段随机文本上重复 418 次（≈8.4%），且有最小复现（首尾同、中段不同必同指纹）→ 会跳到同首尾的另一段。已改为**整段归一文本 FNV-1a64**：相同必同、改写必失配并回退（符合「只纠正不猜」）。64 bit 在 5000 唯一样本 0 碰撞。研究卡 §3.1/§6/§8 已同步改判。
   - 顺带核实：`07` 卡写的 `RuleUrlSupportTest` 实际不存在（只有 `RuleUrlScriptsTest`），已在记录里注明，避免下游照卡找文件。
