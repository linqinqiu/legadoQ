# B 阶段施工清单：数据层与规则引擎拆分之刀序与判据

> 依据 [大改优化总方案](2026-12-07-大改优化总方案.md) §2「阶段 B」；上游对照为 2026-12-08 实取：
> `LegadoTeam/legado@330e606`（2026-11-01 冻结）＝**语义基线**，`HapeLee/legado-with-MD3@e4e2580`（唯一活跃，+113 提交 / 300 文件）＝只补字段与条目差异。
> 本清单只定**刀序、接缝与判据**，不含实现。取证方式：三个只读子代理分别盘规则层、数据层、判据缺口，结论均带 `文件:行`。
> 基线：`main @ cfc0c4c`（2026-12-08）。行数、测试数均为当次实跑，不是抄文档。

## 0 一句话

B 阶段不该「按文件拆」，该按**真实接缝**切：先 B1 补 4 刀判据，再 B2 数据层 4 刀、B3 规则引擎 5 刀。
总方案里列的 `DbSnapshot` 拆面**已经完成**（只有一份 `product/core/data/…/DbSnapshot.kt`，app 侧无副本、无包装），作废；
`BackupImporter` 实际在 `product/app/src/main/kotlin/io/legado/backup/`，**822 行**（总方案写 805，按本清单更正）。
上游规则引擎与 `model/backup` 自 11-14 起 **0 提交**，语义基线不需要重做对照。

## 1 基线（2026-12-08，HEAD `cfc0c4c`）

| 项 | 数字 | 出处 |
| --- | --- | --- |
| 规则层 | **27 文件 / 9,570 行**；`RuleRunner.kt` 1,850 行 | `wc -l product/app/src/main/kotlin/io/legado/rules/*.kt` |
| 数据层 | **22 文件 / 5,142 行**；`BackupImporter.kt` 822 行（`backup/`） | `wc -l product/app/src/main/kotlin/io/legado/data/*.kt` |
| 数据引擎 | `product/core/data/…/` 4 文件 / 613 行（Schema 21 表 / DatabaseEngine / ConnectionPool / DbSnapshot） | 同上 |
| 迁移链 | `product/app/…/data/SchemaVersion.kt` `TARGET=3`；上游 `AppDatabase.kt:80` `version = 113`、显式 Migration 40 个（「上游」） | grep `user_version` |
| 测试 | 后端 **1,323 tests / 176 suites / 0 fail**；前端 **1,498 条 / 0 失败**（`cfc0c4c` 复跑；原写 1,482 是改前快照） | 本机实跑 `TMP=E:/legado/tmp` |
| 门禁脚本 | `product/tools/verify/` 下 62 个 `*check*` | `ls` |

## 2 上游对照：什么必须做、什么不该做

上游谱系与逐提交判定见 [研究-上游生态最新进展-2026-12-08](../research/研究-上游生态最新进展-2026-12-08.md)，这里只落决策：

| 上游做法 | 本仓现状（证据） | 决策 |
| --- | --- | --- |
| 体检结果只写回 3 列，避免整行 `@Update` 覆盖并发编辑（MD3 `f6ed077`） | 写独立表 `source_health`，全程不碰 `source` 规则列（`SourceHealthDao.kt:20-23`） | **不做**；补一条判据钉住（G6） |
| 孤立章节缓存可**恢复**（MD3 `47f7082`） | 只能列举与导出（`CacheDao.kt:366,398`；路由 `ShelfRoutes.kt:176,223`） | **真缺口**，B2 之后单列一笔功能刀，语义按研究文档推荐的 C（目录末尾「本地留存」） |
| 正文缓存按配色指纹失效（MD3 `936e786` `themeAware`） | 缓存原始 HTML，配色在展示层 | **不适用**，只在 COMPATIBILITY_MATRIX 登记 |
| `Book.seriesId` / `seriesOrder` 进 `bookshelf.json` | 上游基线 `330e606` **全仓 0 命中**（该字段由 MD3 `83cd707` 于 **2026-11-21** 引入，同笔提交改 `Book.kt`/`Backup.kt`/`Restore.kt`；12-03 的 `936e786` 是 `themeAware`）；本仓导入器逐字段读、未读键丢弃（`BackupImporter.kt:734-752`） | **不为它改表**；只在 BACKUP_MATRIX 标「MD3-only，丢弃不崩」。研究文档 §3 #8 的「小缺口」写法易被误读成基线缺口，以本条为准 |
| `WebView` / 本地文件 / 字体类 `java.*` | 载体不存在（`SourceCodec.kt:220` 明示 `needs_webview`） | **不补**，矩阵登记「载体不存在」 |

## 3 B1：先补判据（4 刀，前 2 刀当天可完）

现状实测：`SchemaVersionTest.kt:69,128` 只调 `SchemaVersion.migrate`，`MigrationTest.kt:19` 明写「不经过 `Database`」；全仓没有一处用**旧形状库文件**走 `Database.initialize()` 合并路径（`Database.kt:107-111`）。
`DbSnapshotTest.kt:126-133` 造了 `-wal`，但只验快照恢复/回滚，不验「正常打开读到」。备份 fixture 全是 `writeArchive` 内联手写 JSON，`src/test/resources` 里没有任何真备份包。

| # | 缺口 | 缺什么 | 最小落地 | 刀 |
| --- | --- | --- | --- | --- |
| G1 | 旧库直读全链路 | 建表→迁移→可读的**合并**路径无判据 | SQL 建旧 shape（复用 `MigrationTest.kt:33-35` 的 `DriverManager` 手法）→ `legacy.sqlite` → `Database(path)` 打开断言数据不丢、可重入 | B1-2 |
| G2 | 残留未 checkpoint `-wal` | 「写→stash `-wal`→关→放回→打开读到」无判据 | 沿用 `DbSnapshotTest.kt:128-133` 的 stash 手法，换成正常 `Database(path)` 启动 | B1-1 |
| G3 | 真样本备份 | 无双目录、旧版本键、坏条目的真包 | 脱敏真手机导出包入 `resources/backup-golden/`；拿不到就退化合成包并标「推测」，**不得写成真样本已验证** | B1-3 |
| G4 | 备份目录别名 | `BackupImporter.kt:781` 支持 `mybookshelf.json`/`readappbookshelf.json`，测试 0 命中 | 合成包一条用例 | B1-2 |
| G5 | 规则方言逐字节 golden | 真缺口**不是测试**（xpath 1,284 条/387 源、allinone 35 条、put/get 534 源、imageDecode 6 源都有实现），是 compat 缺夹具：`content-css` 无 `expected`（`CompatGoldenTest.kt:101`） | 按 `CompatGoldenTest.kt:27` 原文「每加一个 case 不改规则实现」逐 case 加 `source.json`+`expected.txt`；七 case 的频次、落地顺序与最小夹具设计见 [`docs/research/研究-规则golden盘点-2026-12-08.md`](../research/研究-规则golden盘点-2026-12-08.md) | B1-4 |
| G6 | 体检写回粒度 | 「不触碰 source 规则列」无判据 | 现有 `Database`+`importSources` 一条用例 | B1-1 |

**不得立的假判据**（现有代码下根本不复现，立了就是自欺）：

- 「旧库缺 `legadoq` 表导致启动崩」：`Schema.kt:15-190` 全是 `create table if not exists`，且 `DatabaseEngine.kt:56` 先建表后 `migrate`（`:59`），缺表必被补齐。
- 「无 sidecar manifest 的库」：本仓 DB 层无 manifest 概念（`manifest` 只命中 PWA `BrandManifest.kt`、OPF `LocalBookParser.kt:289`）。
- 「体检并发编辑被覆盖」：写独立表，不成立。
- 「写一半崩掉留半条记录」：SQLite 提交原子；唯一可观测形态就是残留 `-wal`（已归 G2）。

**刀序**：B1-1（G2+G6，只测不改，预计直接绿；G2 若红即真 bug，先修再提交）→ B1-2（G1+G4，G4 预计红）→ B1-3（G3，需外部样本）→ B1-4（G5，逐 case 单独提交）。

### 3.1 施工状态（2026-12-08）

| 刀 | 状态 | 提交 | 判据落点 |
|---|---|---|---|
| B1-1 | ✅ 完成（G2 首次即绿，全程未动生产代码） | `7d6feef` | `data/db/OldDbStartupTest.kt` · `DatabaseTest.kt` |
| B1-2 | ✅ 完成（G1 夹具补主键后绿；G4 别名分支直接绿） | `3156d0f` | `data/db/OldDbStartupTest.kt` · `BackupImportTest.kt` |
| B1-3 | ⚠️ 合成样本完成（**非真机包**，证据等级不升） | `5be5eda` | `BackupImportTest.kt` |
| B1-4 | 🟡 样本 #1（`content-css`）完成；xpath / regex-allinone / js-list / putget-lifecycle / toc-paging / image-decode 六 case 待逐项接入 | `768d5ef` | `rule-golden/content-css/expected.txt` · `CompatGoldenTest.kt` |

口径：B1 期间只按类实跑，全量测试数待复跑回填（新增 5 条 → 1,328，见 facts §36.2）。B1-3 在拿到脱敏真包前不得写成「真实样本已验证」；B1-4 每加一 case 单独提交、不改规则实现。

## 4 B2：数据层 4 刀

**不要动**：`DbSnapshot`（已下沉 `core:data`，调用方仅 `BackupRoutes.kt:56,63`、`SourceVersionDao.kt:45-46`、`Application.kt:169`）；`SchemaVersion`（→`core:data` 前必须先有 G1 旧库直读判据，否则 v1 baseline 六段补列无回归网）。
**别按「功能」横切 CacheDao**：TOC（`:21-182`）、本地书导入（`:183-320`）、孤儿（`:321-434`）、正文+状态（`:435-579`）四块共用 `book_content_cache`，真正能独立的是后两块。

| 刀 | 接缝 | 判据 | 风险 |
| --- | --- | --- | --- |
| B2-1 | `CacheDao.kt:183-320` 本地书导入 → `LocalBookImportDao.kt`，入口只留 `importLocalBook` | `BookCacheServiceTest` 15 + `CoverCacheTest` 10 + `DatabaseTest` 31 | 导入事务与批量 SQL 顺序；拆错会让重复导入变非幂等 |
| B2-2 | `CacheDao.kt:321-434` 孤儿检测 → `OrphanChapterDao.kt` | 先红后绿：「目录变更后孤立正文仍可列出/清理」（依赖 B1-1/G1 旧库样本） | 孤立判据是 `chapter_url+chapter_index`（`Migration.kt:176-214` 回填），别改成按标题匹配 |
| B2-3 | `BackupImporter.kt:180-388`+`:517-755` 解析 → `BackupParser.kt`，输出 `PreparedBackup` | `BackupImportTest` 27 + `BackupMigrationTest` 9 + `BackupImportAtomicTest` 5 全绿 | 解析段本不碰 database，但七步 `stepHook` 名（sources/rules/groups/library/rss/subscriptions/cookies）是外部判据，改名即破坏 |
| B2-4 | `BackupImporter.kt:487-516` 留档/证据 → `BackupArchivePolicy.kt`（`skippedSections`/`KNOWN_BUT_UNSUPPORTED`） | 「未支持节如实上报」+「留档失败回滚全库」 | `KNOWN_BUT_UNSUPPORTED`（`:808-815`）与 `BackupStore.kt:140-151` 两份清单必须同源 |

## 5 B3：规则引擎 5 刀（纯搬移，不改外显行为）

共性约束：刀 1/2 需把 `RuleRunner.kt:150,156` 的 `rememberRuleData`/`recallRuleData` 与 `:1675` 的 `JsonObject.sourceType()` 从 `private` 提为 `internal` —— **只扩大可见性，不改行为**，单独一行提交说明。

| 刀 | 接缝 | 判据 | 风险 |
| --- | --- | --- | --- |
| B3-1 | `RuleRunner.kt:796-1064` 目录链（`chaptersImpl`/`formatTocChapters`/`parseTocPage`/`parseNextTocUrls`）→ `TocFlow.kt` | CompatGoldenTest chapters golden + `TocRefreshHttpTest` 10 + `PagingSegmentTest` 7 | `parseTocPage` 续取上限/去重（`:994-1046`）改成顺序执行会改章序与请求次数；`formatTocChapters` 依赖 JS 上下文 |
| B3-2 | `RuleRunner.kt:1115-1300` 正文链 + `:1538-1670` 清洗 → `ContentFlow.kt` | content golden + `SourceRuleContentCompatibilityTest` 2 + `ImageDecodeTest` 4 | `rememberRuleData` 回写（`:1272`）；图片占位符哨兵正则（companion `:1726-1733`）跨文件可见性 |
| B3-3 | `RuleRunner.kt:1302-1523` fetch 链并入 `RuleHttp.kt` | `RuleHttpRedirectTest` 12 + `ResponseCharsetTest` 8 + `SourceConcurrentRateTest` 12 | `httpSendOverride` 只替换一次 `send`（`RuleHttp.kt:287`），多包一层变两次解引用；`validateTarget`（`:1490`）是 SSRF 边界，不可移到限速之后 |
| B3-4 | `RuleRunner.kt:314-520` 发现/RSS/段评 → `LookupFlow.kt` | rss golden + `ChapterReviewTest` 7 + `RssFeedParserTest` 5 + `PagingDetectionTest` 5 | `-` 前缀倒序与 sourceUrl 归一在三处重复（注释自述「逐字镜像」），只改一处即语义差 |
| B3-5 | `JsSandbox.javaApi` 绑定段（`:1200-1700`）→ `JsJavaApi.kt` | `JavaPackagesEntryBaselineTest` 4 + `JsCachePackagesBridgeTest` 27 + `JsEnvironmentBridgeTest` 2 | Rhino `Scope` 生命周期、`scriptConvert` 上下文捕获、绑定顺序影响 `JavaImporter` 简单名解析 |

规则层已抽出、别再动的：`RuleHttp`/`RuleLogin` 是 `RuleRunner.*` 扩展；`RuleValue`/`RuleNodeSelection`/`ResponseBody`/`RuleUrlSupport`/`RuleSplit`/`SearchFlow` 均是独立类，`RuleRunner` 只留委托出口（`:293,661,1078,1287,1309,1509`）。

## 6 总刀序与每刀门禁

| 顺序 | 刀 | 类型 | 先红后绿？ | 门禁 |
| --- | --- | --- | --- | --- |
| 1 | B1-1 | 只测不改 | 否（预计绿） | `cd product && ./gradlew :app:test --no-daemon` |
| 2 | B1-2 | 测试（可能带一处归一） | 是（G4 红） | 同上 + `./gradlew --stop` 后单类重跑 |
| 3 | B1-3 | 测试 + fixture | 是 | 同上 |
| 4 | B1-4 | compat 夹具 | 逐个 case | `:app:test`，每 case 一个提交 |
| 5–8 | B2-1…B2-4 | 纯搬移 | 否（判据钉行为） | `:app:test` 1,323 全绿；动前端才加 `npm --prefix product/web test` |
| 9–13 | B3-1…B3-5 | 纯搬移 | 否 | `:app:test` + `CompatGoldenTest` 6 条同绿；`:app:test` 与前端测试**不并发** |

提交纪律：一刀一提交、可单独 revert；纯结构无用户可见变化 → 提交信息带 `[no-changelog]`；动用户可见行为才写 `product/CHANGELOG.md`。每刀完成在本文补一行「实际改了什么、判据跑了几次、遗留什么」。

## 7 风险与红线

- **R1 行为不变**：B2/B3 都是搬移，任何判据红了先回退，不放宽断言、不加豁免。
- **R2 数据不丢**：旧库、真备份包只读用；G1/G3 未绿之前不动 `SchemaVersion` 与备份解析。
- **R4 可回滚**：`rememberRuleData` 等可见性提升单独提交，避免与搬移混在一个 diff 里。
- **环境坑**：后端连跑多轮后偶发 `After waiting for 1m, the test body did not run to completion`，先 `./gradlew --stop` 再重跑，不当回归改代码（见 facts.md）。
- **并行 agent**：工作树可能有他人未提交改动（`git status` 先看），提交只 `git add` 自己的路径。
