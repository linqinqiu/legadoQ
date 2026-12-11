# 复用索引（开工前必读）

> 目的：让每个专项**从别人已完成的地方起步**。开工前按本表找到自己的行，只读列出的文件，
> 不要再把 `docs/research/` 全量翻一遍。
> 列含义：**已有答案** = 已经验证过的结论；**本轮增量** = 该专项真正要新做的部分。

## 0. 上游只读副本速查（2026-12-10 实测，E1）

路径：`E:\legado-out\upstream-legado`（`@330e606c`，工作区干净，48 MB）。

```
settings.gradle:68-70        模块只有三个：:app、:modules:book、:modules:rhino
app/src/main/java/io/legado/app/
  api/ base/ constant/ data/ exception/ help/ lib/ model/ receiver/ service/ ui/ utils/ web/
modules/book                 书源规则模型（BookSource 等）
modules/rhino                Rhino JS 运行时封装
third_party/ · api.md · README.md · CHANGELOG.md
```

- `find . -name '*.kt' | wc -l` = **1,575**（与 V1.1 R01 报告的 1,575 kt 一致，该数字本轮已复算）。
- 上游**没有** `core:*` 分层：那是 LegadoQ 自己的四模块结构（见 G0-01 §1.1）。对照时别把两者混为一谈。

## 1. 按专项的复用表

| 专项 | 已有答案（直接引用，别重做） | 本轮增量 |
| --- | --- | --- |
| **R1-01** 官方架构 | ① [`研究-R01`](../研究-R01-原版档案与源码地图-2026-12-09.md)：版本史（358 tag / 44 release）、源码地图（1,575 kt / 267,588 行）、模块与包职责、top5 大文件；② [`研究-R05`](../研究-R05-技术栈与许可证矩阵-2026-12-09.md)：技术栈与模块清单；③ 本表 §0 的目录速查 | 启动链（`App.kt` → 首 Activity）、应用生命周期、**三条端到端调用链**、单例/协程/线程模型、测试与 CI、JVM/Android 耦合标注 |
| **R1-02** 阅读器 | [`研究-上游阅读器交互实现-2026-12-08`](../../研究-上游阅读器交互实现-2026-12-08.md)：上游 `read/` 的交互实现（**只覆盖这一块**）；本仓侧**不要重复论证**，直接引 G1-02 的 F1–F5 缺口 | `TextChapter`/`TextPage` 结构、`ChapterProvider` 分页与排版、跨章异步任务的 generation/取消、位置保存恢复精度、滚动/分页/连续三种模式的统一点 |
| **R1-03** 规则引擎 | ① [`研究-书源字段全量对账-2026-12-08`](../../研究-书源字段全量对账-2026-12-08.md)：字段级差异；② `docs/engineering/audit/COMPATIBILITY_MATRIX.md`（**2026-11-14 快照**，3 条 ✅/❌ 已过期，引用前按最新进展纠偏）；③ [`研究-规则golden盘点-2026-12-08`](../../研究-规则golden盘点-2026-12-08.md)：golden 样本现状 | 搜索/发现/详情/目录/正文五条执行流程、`AnalyzeRule` 管线、变量作用域与生命周期、JS 宿主 API 清单（`JsExtensions`）、混合规则（CSS/XPath/JSONPath/正则/JS）的求值顺序 |
| **R1-04** 网络 | ① [`研究-RuleHttp逐跳抓取契约与判据-2026-12-02`](../../研究-RuleHttp逐跳抓取契约与判据-2026-12-02.md)：**本仓**的逐跳请求/重定向/Cookie/截止时间；② [`研究-上游资源交付与启动一致性-2026-11-28`](../../研究-上游资源交付与启动一致性-2026-11-28.md)：上游资源与启动口径 | 上游 OkHttp 请求体系、`CookieJar`/`CookieStore`、`BackstageWebView`、`java.ajax`/`java.webView` 桥、反爬与登录、并发与取消；**「不捆绑 Chromium 会退化哪些书源」清单** |
| **R1-05** 数据缓存 | ① [`研究-正文缓存身份模型-2026-12-02`](../../研究-正文缓存身份模型-2026-12-02.md)：本仓正文缓存身份；② [`研究-R08A`](../研究-R08A-备份兼容台账-2026-12-09.md) + `compatibility.csv`（45 条模块级）；③ `product/docs/compatibility.md` §6（字段级） | 上游 `Book`/`BookChapter`/`BookSource`/`ReadRecord` 主键与业务联合键、目录刷新迁移、换源章节匹配、缓存失效与孤儿清理、事务边界 |
| **R1-06** 生态对照 | V1.1 全表：`projects.csv`(43) / `lineage.csv`(13) / `features.csv`(39×4) / `technologies.csv`(14) / `repositories.csv`(25) + [`R04`](../研究-R04-分支功能矩阵-2026-12-09.md)、[`R04B`](../研究-R04B-三项能力对照与判据-2026-12-09.md)、[`R05`](../研究-R05-技术栈与许可证矩阵-2026-12-09.md) | **机制级**逐仓对照（现在是矩阵级：只标 M1/M2/NA，没有 `文件:行`）；重点是 Signal/Archive/MD3 的阅读器与规则引擎差异 |
| **R1-07** 本仓对照 | ① `docs/design/g0-architecture-map/G0-01-architecture-map-2026-12-10.md`：本仓 `@a043f06` 模块/入口/数据流；② `docs/design/g1-reading-state/G1-02-…`：阅读状态协议 + F1–F5 缺口；③ `docs/engineering/audit/ECOSYSTEM_COMPATIBILITY_AUDIT.md`：取舍审计；④ `product/docs/restructure/facts.md`：**本仓实测数字的唯一权威源** | 双向映射表（上游机制 → 本仓实现 → 差距 → 风险 → 改进）、子系统健康度、优先级排序、每条建议的验收与回滚 |

## 2. 数据表口径（引用前看 `../README.md` §2，这里不重复列名）

七张 CSV 的主键与行数以 `../README.md` §2 为准；本表只提醒三件事：

1. **行数会漂**，改表后必须同步 `../README.md` §2，别让两处对不上。
2. `evidence.csv` 的 `claim_id` 是**跨报告引用锚点**：新结论要引用既有结论时引 `claim_id`，不要复制正文。
3. `repositories.csv` 的 `as_of` 到期日 = **2027-01-08**（30 天规则）。过期标 `stale`，不凭记忆更新（D008）。

## 3. 明确不要重读的东西

- 禁读区：`docs/archive/**`、`product/data/**`（用户书库）、`**/build/**`、`node_modules/**`、`dist/**`、`*.jar`。
- 超过 1,000 行的大文件（本仓）：`ReaderScreen.tsx`、`JsSandbox.kt`、`RuleRunner.kt`、`JavaPackages.kt`、`lib/api/types.ts`。
  一律 `grep -n '<符号>'` 定位后只读 40–120 行窗口；**行数是体量提示，会漂**，不要当精确行号用。
- `docs/ARCHITECTURE.md`、`product/CHANGELOG.md`、`API-REFERENCE.md`：只在需要具体章节时按行号懒加载。

## 4. 本仓（LegadoQ）权威源顺序

`product/CHANGELOG.md` > `docs/{ARCHITECTURE,STRUCTURE,API-REFERENCE}.md` > `product/docs/restructure/facts.md`。
R1 报告**不复述**这些文件里的会变数字，只引用路径与章节。

## 5. 已完成专项索引（随交付追加，开工前必看）

### R1-01 官方架构（2026-12-10 交付，总控验收通过）

文件：`../01-architecture/研究-R1-01-官方架构事实地图-2026-12-10.md`（274 行，F32 / I7 / H5 / R1）

它已经回答了、**后开专项不要重查**：

- 上游编译单元只有 3 个 Gradle 模块（`settings.gradle:68-70`）+ 不进 Gradle 的 `modules/web`；`:modules:book`/`:rhino` 是 Android 库。
- 上游**没有 DI 容器/组合根**，装配点就是 `App.onCreate`（`app/src/main/java/io/legado/app/App.kt:75-142`）18 步 + 各 `object` 的 `by lazy`；第 7 步 `:91` 切后台协程是分水岭。
- 三条调用链（冷启动→书架 11 步、开书→首屏 13 步、搜索 9 步）每步带 file:line。
- 全局机制：`appDb`（`app/src/main/java/io/legado/app/data/AppDatabase.kt:71-76`，Room 懒加载 + `allowMainThreadQueries`）、三个 OkHttp 实例但语义是「一族」（主 `help/http/HttpHelper.kt:51` + 漫画 `:127` + `java.net` 适配层 `ObsoleteUrlFactory.kt:1182`，见 `cross-audit-2026-12-11.md` X-01）、`globalExecutor` 单线程池（`help/ExecutorService.kt:6`）、`LiveEventBus` 事件总线、JS 沙箱注册 9 条 `RhinoWrapFactory`。
- 规模：`app/src/test` 421 个 JUnit4 用例、12 个 workflow；总量 1,575 `.kt` / 267,348 行（比 V1.1 少 240 行，见它的 I1）。
- 未闭合（谁接手）：H1 上游在线状态（总控）、H2 缓存命中首屏耗时、H3 Room executor 与单写串行化冲突（→ R1-05）、H4 `modules/book` 移植需补 Log/Base64/文件描述符 shim（`grep -rl "import android" modules/book` = 21 文件）、H5 上游有无 golden 门禁。

**它的最大增量结论**：本仓 `:core:*` 切分与 `AppContainer` 显式组合根是自有结构资产；而上游 `ChapterProvider` 排版、DB 变更即刷新、`RhinoWrapFactory` 类型白名单在本仓无等价物——这三项分别落到 R1-02 / R1-05 / R1-03。

### R1-02 阅读器（2026-12-11 00:33 验收，272 行，F47/I7/H5/R5）

文件：`../02-reader/研究-R1-02-阅读器事实地图-2026-12-10.md`

- 「读到哪」= `durChapterPos` 是**排版串（标题+正文）内字符偏移**，不是页码/百分比（`app/src/main/java/io/legado/app/model/ReadBook.kt:181`、`:1457`）；重排版必须重锚（`preserveCurrentPositionForRefresh:779` → `currentPositionAnchor:2157-2178`，锚文 64 字）。
- 正文写保护：`contentSaveToken` 版本单调 + CAS（`help/book/BookHelp.kt:91-108` `writeIfCurrent`），代际只在 `:111-124 replace` 自增；`ContentSaveFence` 是 `:81` 内 internal 类。
- 两处静默：`contentLoadFinish:1553` 丢弃 `dur±1` 之外的章；`saveRead:1895` 有待处理跳转时直接 return。
- 三章预取 `prev/cur/next`（`:184-186`），`openChapter:1114` / `clearTextChapter():1127`。

### R1-03 规则引擎（2026-12-11 00:25 验收，220 行，F65/I4/H9/R16）

文件：`../03-rules/研究-R1-03-规则引擎事实地图-2026-12-10.md`

- 46 个规则类的键 = 10(BookList)+11(Search:1 自有+10 继承)+10(Explore:0+10)+12(BookInfo)+10(Toc)+13(Content)。
- JS 能力两层：`analyzeUrl` 的简化 JS 与 `rhino/js/` 的 Rhino 沙箱；后者经 `App.kt:244-252` 9 条 `RhinoWrapFactory.register` 暴露。
- `RhinoClassShutter.kt:49-120` 白名单 67 条类名/包前缀；`AnalyzeUrl.kt:482` 的 WebView 分支判据；`AnalyzeUrl.kt:561-566` 错误码映射。

### R1-05 数据缓存（2026-12-11 00:44 验收，223 行，F56/I7/H7/R5）

文件：`../05-data/研究-R1-05-数据与缓存事实地图-2026-12-10.md`

- 上游**无 Room 执行器**，`allowMainThreadQueries()` 只取消主线程断言；「单写串行」只覆盖走 `globalExecutor` 的 15 处，至少 4 条反例走 `Dispatchers.IO`/`viewModelScope`。
- 版本 113；手写迁移 40 条 + AutoMigration 63 条（覆盖 43→112），v1–v9 破坏性重建。
- 正文缓存 `book_cache/<folder>/<idx>-<titleMD5>.nb` **无 TTL**，靠代际 + `delContent`/`clearCache`/`clearInvalidCache`；KV `caches` 表 50MB LRU，启动时清全部过期 KV。

### R1-04 网络层（2026-12-11 01:07 验收，261 行，F69/I1/H6/R5）

文件：`../04-network/研究-R1-04-网络层事实地图-2026-12-10.md`

- 不是「三个 OkHttp 客户端」而是**一族**：主客户端（`app/src/main/java/io/legado/app/help/http/HttpHelper.kt:59-69`，15/15/60/60s、TLS 全放行、`followRedirects(true)`）+ 漫画客户端 + `java.net` 适配层 `ObsoleteUrlFactory`（`App.kt:109` 全局安装，Jsoup/Glide 都走它）。
- WebView 判据只有一个字段 `webView`（`app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeUrl.kt:926`），**POST 仍先走 OkHttp**；`shouldReturnRedirectBeforeWebView` 命中不进浏览器；WebView 证书错误一律 `proceed()`。
- Cookie 以 **eTLD+1** 为键、**跨书源不隔离**（`CookieStore` 域名桶 + `CookieManager` 会话 map + 可选 OkHttp CookieJar）。
- 退化判据 11 类已落表（`webView`、`sourceRegex`、`overrideUrlRegex`、脚本含 `java.webView`/`java.get-post-head`、`headers.proxy`、`dnsIp`、自签证书等）。

### R1-06 分支机制对照（2026-12-11 01:45 验收，195 行，F41/I4/H3/R2）

文件：`../06-ecosystem/研究-R1-06-机制对照-2026-12-10.md`

- 四仓 HEAD：`330e606c`(up 11-01) / `86d69ca9`(md3 12-08) / `8b87c5ab`(sigma 08-01) / `e111bf66`(archive 09-24)；**仅 md3 晚于上游基线**，其余缺项属「未跟进」。
- 9 条 `RhinoWrapFactory.register` 四仓同构（`:244-252`/`:354-362`/`:225-233`/`:306-314`）——分支改了引擎/缓存/几何，但没人动 JS 暴露面。
- `paragraphAnchor` 上游 4 文件命中、三分支 **0**；三分支 `rhino = "1.8.1"`；md3 无 `CatchableNativeJava*`。
- 值得跟进：archive 缓存身份命名+legacy 迁移、md3 静态分页判据、删缓存保护在用章图、索引策略外提+applied 布尔、登录头按域名隔离。

### R1-07 双向映射与重构清单（2026-12-11 02:11 验收，287 行，F9/I3/H5/R12）

文件：`../07-legadoq/研究-R1-07-双向映射与重构清单-2026-12-10.md`

- 五子系统健康度：阅读器 A、规则引擎 B、网络 B、数据 **C**、桌面外壳 B。
- P0 三卡：R01 正文缓存身份化+保留窗口+上限淘汰（唯一随时间单向恶化）；R02 `script_cache` 过期行清理（回滚零代价）；R03 进度写入护栏（**等 G1-02-B 决策**，先 `warn`）。
- 12 张任务卡均带「改动边界/依赖/验收命令/回滚」；不立项 4 项（页模型重写、迁 Rhino 1.8.1、搬 POST 先 HTTP、补搜索历史表）。
- 两处需人拍板：阅读位置以谁为准（序号锚优先 vs checksum 匹配时 charOffset 优先）；是否接受 34 源零实现（AUDIT §2 的 3.5%）为稳态。
