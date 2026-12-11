# LegadoQ 当前项目现状与问题审计报告 V1.0

> 采集日：2026-12-09 · 基线提交：`506ae85`（工作树含并行 agent 未提交改动，见 §0.2）· 边界：只读审计，未改任何生产代码
> 目的：把「现有代码的真实样子」固化成一份可引用的事实底稿，作为后续重构选刀与验收判据的输入。
> 相关底稿：`product/docs/restructure/facts.md`（历史实测数字）、`docs/STATUS.md`（现行结构与缺口）、`docs/engineering/audit/{ARCHITECTURE_MAP,REPOSITORY_AUDIT,TEST_COVERAGE_MAP,DATA_MIGRATION_AUDIT}.md`（前序分区审计）。本报告不重复它们，只做**交叉校验 + 运行链路取证 + 漂移更正**。

## 0. 口径

### 0.1 数字怎么来的
- 规模、表数、端点数、行数：本轮 shell 实跑（`find|wc -l`、`grep -c`、`agent-api.json` 的 `count`），命令随文标注。
- 测试项数/覆盖率：**自述值**，来自 `facts.md` §34.1（2026-12-05 全量）与 `STATUS.md` §7，本轮未复跑，标「自述」。
- 运行链路：本轮由两个隔离上下文子代理逐符号 `grep` 取证，关键行号已由主控抽检复核（§0.3）。

### 0.2 基线状态
- `git log -1` = `506ae85 fix(verify): 把「库不够大 / 平台没回收站 / 环境没起」与「功能坏了」分开`。
- 未提交改动 6 处 + 未跟踪 2 项（`.tmp-clean/`、`docs/research/ecosystem/`），其中 `ContentProcessor.kt`、`ReplaceRuleTest.kt`、两个 `tools/verify` 脚本可能来自并行会话，**本报告不据此判断故障**。
- 对外版本 `0.5.0`（`product/app/build.gradle:119`）。

### 0.3 抽检复核记录
- `ReaderScreen.tsx` 实为 **2330 行**（AGENTS.md/STATUS 记 2491，已漂移）→ `wc -l`。
- `RuleRunner.kt` 实为 **1858 行**（AGENTS 记 1850）→ `find -exec wc -l`。
- `reading_progress` 确有 `char_offset/paragraph_anchor/position_version/position_checksum` 四列 → `data/ReadingDao.kt:35` insert 语句。
- `RuleRunner.kt:1120` 即 `fun content(...)`、`:1123` 即 `contentImpl` → 抽检一致。
- 表数 **25** 张（`core Schema.kt` 21 + `app` 独有 4：`content_item/local_asset/source_entry/work`）→ **STATUS §2.3「21 张表」已过期**。

## 1. 一句话结论

后端是**单进程 Ktor + 本地 SQLite + 一套自研规则引擎**（Rhino 沙箱 + Jsoup + OkHttp），前端是 **React 19 SPA**（阅读器状态中枢仍 2300+ 行）；工程门禁厚（约 90 个真浏览器/契约 verify 脚本 + 8 条 CI），但**架构债集中在三处**：Route 直连 DAO、规则引擎三块（抓取/解析/JS）相互持有、阅读器位置用随排版漂移的偏移量跨模式换算。

## 2. 项目结构（实跑）

| 维度 | 实测 | 来源 |
|---|---|---|
| Gradle 模块 | `:app`、`:core:model`、`:core:ops`、`:core:data`（4 个） | `product/settings.gradle:24-27` |
| 后端 Kotlin | 131 个文件 / 31,532 行；其中 `core:model` 11、`core:ops` 4、`core:data` 4 | `find app/src/main/kotlin -name '*.kt'` |
| 前端 TS/TSX | 254 个文件 / 41,945 行；阅读器子目录 109 文件 / 15,344 行 | `find web/src ...` |
| 端点 | **157 条 / 19 组**（书架 14、内置浏览器 17、登录凭据 15、备份 12…） | `agent-api.json` 的 `count` + 分组统计 |
| 表 | 25 张（见 §0.3） | `grep -rho 'create table if not exists'` |
| 门禁脚本 | `tools/verify/*.mjs` 约 90 个（真浏览器/契约/审计三类） | `ls product/tools/verify` |
| CI | 8 条 workflow（ci/gates/contract/coverage/docker/sca/version-gate/build-jar） | `.github/workflows` |
| 最大的 5 个后端文件 | `JsSandbox.kt` 2177 · `RuleRunner.kt` 1858 · `JavaPackages.kt` 1417 · `BackupImporter.kt` 822 · `SourcesRoutes.kt` 816 | `wc -l` |

**结构判断**：依赖方向被 `ArchitectureBoundaryTest`（前端）与 `architecture-check.mjs` 守住，模块化是「包级分层 + 少量 core 模块」，不是微服务；`AppContainer.kt` 是唯一组合根，AI 整套已挪到 `product/experimental/ai/`（不参与编译）。这条路是对的——**不推倒重来**。

## 3. 六方面审计

### 3.1 项目结构：债是「层缺失」，不是「模块错了」
- Route 直连 DAO 大面积存在（前序审计实测 **87 处**，归属第四阶段；本轮未复算，标「自述 2026-11-14」），无 UseCase 层，业务逻辑散在 Route（`ARCHITECTURE_MAP.md` §8 A-1/A-3）。
- 规则引擎没有显式能力接口（A-4）：调用方拿到的是 `RuleRunner` 具体类，不是端口。
- **可做的最小刀**：以书架域为试点加第一层 `UseCase`，验收判据 = 新业务逻辑不再写进 Route + 该域有回归。

### 3.2 阅读器：链路已通，问题是「两个换章入口 + 三套位置表示」
真实链路（`file:line` 均为本轮取证）：
1. 书架点书 → `main.tsx:585` 并发 `api.chapters` + `api.progress`（`POST /api/books/chapters`、`GET /api/reading-progress`），`main.tsx:541` 先 fire-and-forget 加书架再 `setReader`。
2. 正文：`useReaderChapterContent.ts:78 fetchContent` → `api.content`（离线先查 IndexedDB，`search.ts:119`）→ 后端 `ReadingRoutes.kt:175`：缓存命中 `:188/:217`，否则 `:222 runner.content`（`RuleRunner.kt:1120`）→ `:223 cacheBookContent`。
3. 渲染：`ReaderScreen.tsx:461 splitBody` → `ReaderBody.tsx:165 renderSections`；分页 `usePaginationMeasurement.ts:73` 量 `scrollWidth` 得栏宽与页区间。
4. 进度：表 `reading_progress`（10 列，含逻辑位置四列）；写 `PUT /api/reading-progress`（`ReadersRoutes.kt:36`）→ `ReadingDao.kt:15 saveProgress`；前端 `useReaderProgress.ts:12` 节流，触发点 `ReaderScreen.tsx:1656/1680/1055` 与 `pagehide`。
5. 切章：UI 唯一入口 `changeChapter`（`ReaderScreen.tsx:1038`：persist → 设目标页 → 清续接 → `goToChapter`）。

问题（有证据）：
- **换章有两个入口**：`goToChapter`（`:190`）可被 `repairChapterIndex`、`goToChapter(...,'flow-advance')`（`:1641`）直接调用，绕过 `changeChapter` 的 persist/页码重置/续接清理；`:183` 注释自认「必须走这里」= 靠人守规矩 → **P1，可加单入口断言**。
- **三套位置表示并存**：`charOffset` 由 `paragraphStarts` 派生，`:789` 自述「分页与滚动是两套 starts，同一 charOffset 指的不是同一段」；仅在 `positionChecksum` 相等时才敢用（`:336`），字体/简繁一变退回 `scrollPosition` → **P1，跨模式换算的漂移源**（推测：改段落锚点为主键可根治）。
- `ReaderScreen.tsx` 仍 2330 行，跨模块状态编排与交互接线尚未拆（STATUS §7 已列）。

### 3.3 书源与规则引擎：链路清楚，债是「预算与上下文不跨阶段」
真实链路：
1. 搜索：`web/src/lib/api/domains/search.ts:27` `POST /api/search`（流式 `:41` `/api/search/stream`）；后端 `SearchRoutes.kt:55` → `:70 collectWithDeadline(60s)`；WS `:86 SearchSession`（固定 worker + 总预算 `:55`）；单源 `:232 withTimeout(30s)` → `RuleRunner.search`（`:159`）→ `SearchFlow.kt:83 fetchSearchPage→parseSearchItems`。
2. 详情/目录/正文：`ReadingRoutes.kt:61/93/175` → `runner.details/chapters/content`（`RuleRunner.kt:645/784/1120`）。
3. 书源 JSON：`SourcesDao.kt:130` 从 SQLite 原样取 `payload`；**每阶段重新 `objectValue()` 解析**（`RuleRunner.kt` 共 19 处 `objectValue()` 调用，`:649/798/1124` 为三入口），无书源解析缓存。
4. JS：11 处 `jsSandbox.withSourceContext(...)`（`RuleRunner.kt:182…1145`），单函数入口 `:525 eval`；`JsSandbox.kt:264` ThreadLocal 上下文、`:314 BoundedJs.enter(超时, 宿主字节预算)`、`:315` 关闭字节码优化 + `ClassShutter{false}`，超时靠 `JsGuard.observeInstructionCount` 抛。

问题：
- **解析层持有 JS 执行权、预算按单次 eval 计**：`RuleValue.kt:45 value(...)` / `:377 evaluateJs(jsSandbox…)` 让一条 CSS/JSON 规则中途进 Rhino；每次 eval 独立 30s，拿不到外层搜索(30/60s)/目录/正文的剩余预算 → 一个阶段 N 条字段规则 = N 次独立预算 → **P1（推测：可在阶段级挂 deadline 并下传）**。
- **同一 JSON 每阶段重复全量解析、阶段间无对象态**：search→details→chapters→content 至少 4 次 `Json.parseToJsonElement`，书级变量只能靠 `ruleData` 字符串键/DB 传递 → **P2**。
- 跨三块的方法仍在：`declarativeDetails`（`:648`）、`contentPage`（`:1286`）单方法内 fetch→parse→JS，是 `RuleRunner` 1858 行的主因。

### 3.4 数据系统：单写连接纪律已立，缓存与迁移是主要复杂度
- 25 张表；`Database.kt`/`db/` 池只一条写连接（AGENTS §5 头号坑：禁止嵌套 `write{}`）。
- 迁移：`SchemaVersion.kt:27` 注册表（`:48 UNIFIED_IDENTITY to ContentIdentityMigration`），`Migration.*` 老库搬运（`:103-107`）。
- 缓存三类：toc/content 表缓存（`ReadingRoutes.kt:97/188`）、`ScriptCache` 脚本全局缓存、`@put` 的 `ruleData`。
- 已知业务风险不在结构，在**迁移边界**：封面/本地书/缓存/完整库不在备份包内（STATUS §7，自述）。

### 3.5 UI 系统：单一数据源已收敛，页面级组件仍偏大
- 书源清单已收敛到 `lib/sourceCatalog.ts`（订阅/合流/失效/乐观回滚），`SourcesPage`/`SourceSwitchModal`/`main.tsx` 共用。
- 页面规模：`ShelfPage` 975、`SourcesPage` 965（已 <1000）；`main.tsx` 846 承担应用壳 + 导航 + 阅读器打开编排。
- 前端测试 215 个文件（`web/test`，node:test 自研 runner）。

### 3.6 工程质量：门禁厚，覆盖不均
- 后端 **1,318 项 / 176 suite / 0 失败**（自述 2026-12-05，`facts.md` §34.1）；前端 **1,457 项 / 0 失败**（同）。
- 覆盖率：整体行覆盖 **74.52%**（自述 2026-11-23）；`tts` 75.81%，`http`/`ai` 最薄（旧快照 49.3%/65.8%，未复核）。
- 真浏览器 verify 约 90 个脚本，覆盖阅读器翻页/进度/排版/主题/备份/搜索布局等——**这是本项目最大资产，别在重构时丢**。
- 缺口：可观测性只在进程内累计、重启清零（STATUS §7）。

## 4. 文档与实际漂移（本轮实跑更正）

| 文档 | 记的 | 实测 | 处置 |
|---|---|---|---|
| `STATUS.md` §2.3 | 21 张表 | **25 张**（core 21 + app 4） | **已更正**（2026-12-09） |
| `AGENTS.md` §3/§8.5 | `ReaderScreen` 2491 行 | **2330 行** | **已更正**（2026-12-09，模板同步） |
| `AGENTS.md` §8.3 | `RuleRunner` 1850 行 | **1858 行** | **已更正**（2026-12-09，模板同步） |
| `STATUS.md` §3 | 前端 211 文件/38,045 行 | **254 文件/41,945 行** | **已更正**（2026-12-09） |
| `ARCHITECTURE_MAP.md` §8 A-5 | 「ARCHITECTURE.md 记 13 个 Dao，实际 19」 | 现 `data/` 下 21 个 .kt（含 `db/`） | 下次文档校验一并核 |

## 5. 问题分级（按「改动成本 × 影响面」排）

| 级别 | 问题 | 证据 | 归属 |
|---|---|---|---|
| P1 | 换章双入口，合规靠约定 | `ReaderScreen.tsx:190/1038/1641` | 阅读器 |
| P1 | 位置三套表示，偏移量随排版漂移 | `ReaderScreen.tsx:789/336`；`ReadingDao.kt:35` | 阅读器/数据 |
| P1 | 解析层持有 JS 执行权，预算不跨阶段 | `RuleValue.kt:45/377`；`JsSandbox.kt:314` | 规则引擎 |
| P1 | Route 直连 DAO 87 处、无 UseCase 层（自述） | `ARCHITECTURE_MAP.md` §8 | 架构 |
| P2 | 书源 JSON 每阶段重复解析、无对象态 | 19 处 `objectValue()` | 规则引擎 |
| P2 | 大文件未拆（`JsSandbox` 2177 / `JavaPackages` 1417 / `BackupImporter` 822） | `wc -l` | 多域 |
| P2 | 可观测性无历史曲线 | STATUS §7 | 工程质量 |

## 6. 第一版重构路线图（只给前 3 步，与用户七步顺序对齐）

1. **步骤 1 基础架构（低风险，先立样板）**：书架域试点 Route→UseCase→Repository；判据 = 该域全绿 + 新增逻辑不在 Route。同步修 §4 的 4 处文档漂移（零代码风险）。
2. **步骤 2 阅读器**：先把「换章单入口」与「位置表示单一化」补成判据（真浏览器 `reader-flow-check`/`reader-progress-check` 扩展），再动 `ReaderScreen` 剩余编排。
3. **步骤 3 书源引擎**：先做「阶段级 deadline 下传」与「书源解析一次、阶段间传对象」，用 `CompatGoldenTest` + 固定上游 `330e606` 语料守门，**不改规则语义**。

## 7. 待验证 / 未知（必须如实标注）
- 87 处 Route 直连 DAO、13→19 Dao 两数为前序审计自述，本轮未复算。
- 覆盖率 74.52% 为 2026-11-23 快照，未在当前 HEAD 复跑。
- `RuleHttp` 文件切分与 `AGENTS.md` §8.3 是否一致未核。
- 未跑后端 `:app:test` 与前端全量（本轮只读审计，避免与并行会话抢资源）；如需「当前 HEAD 是否全绿」结论，须单独跑一轮。

---
**下一步（待用户选）**：A. 按 §6 步骤 1 开工（书架域 UseCase 试点）；B. 先补阅读器两条判据再加单入口；C. 先把 §4 文档漂移更正到零。
