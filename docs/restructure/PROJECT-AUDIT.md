# PROJECT-AUDIT：LegadoQ 现状审计（E:\legado + D:\legado）

**时间：** 2026-12-29 ~18:20（Asia/Shanghai）
**审计人：** 统筹 Agent（原 C 研究 Agent 因 LLM 端点 524 中断，统筹接手；其已复制的 DB 副本与 D-WIP diff 复用并重新核验）
**性质：** 只读审计。未修改 E/D 任何文件，未运行 gradle/npm，未在原址打开数据库。所有测量均为 12-29 现场命令输出。

## 0. 一句话结论

现有实现是**可工作的独立工程**（约 3 万行 Kotlin + 4 万行 TS、26 张业务表、大量测试），不是上游 fork，也不该整仓丢弃；但**工作区被两个会话同时编辑中**（D:\legado 今日 15:00–16:34 仍有新改动），测试与构建证据不足，文档与源码多处不符。**关键发现：D 与 E 是同内容双生本（tree 相同），D 工作树是 E 的严格超集——E 侧没有任何会丢的独有内容。**

## 1. Git 状态与 E/D 关系（A 级）

| 项 | E:\legado | D:\legado |
|---|---|---|
| main HEAD | `95d1957ecc2dd4f35fa762ba42e2b1d93e96dd8a` | `d17ef583`（统筹 G0 提交之上；项目基线 `b5ad38ae`） |
| 与 origin/main | 领先 7 / 落后 0（"7 个未推送提交"） | 与 `b5ad38ae` 持平 |
| 工作树已改 | 7 | **36**（15:30 时 20，现 26 已改 + 10 未跟踪 + 额外）|
| 未跟踪 | 3 | 10 条（含 `research/` 36,987 文件、`srv/`、`server_tree_head.txt`）|
| stash | 14 | 14 |
| worktree | `.worktrees/t0-baseline@95d1957e`、`E:\legado-out\wt-achv-v2@60d97621` | 无 |

**双生本的事实（本次新证据）：** E `HEAD^{tree}` = D `b5ad38ae^{tree}` = E `origin/main^{tree}` = `38a21a24b812fe1d14e837b1039e4bf1e739553b`。E 的 7 个「未推送提交」与 origin/main 的 7 个同名提交是**同 tree 不同 SHA 的重放**。E 工作树 7 个修改文件、3 个未跟踪文件与 D 对应文件 **sha256 逐一相同**。
→ 结论：**E 侧不需要迁移任何独有内容**；E 的「7 个未推送提交」早已以另一个 SHA 存在于 origin/main。E 可继续只读留档。

**E 的 7 个提交（同名内容已在 b5ad38ae 中）：** `95d1957e` 成就 v2 补记 / `60d97621` 成就服务端化（18 文件 +427/−290）/ `338e087f` 成就区块 v1 / `26cae8aa` 实机库收编补记 / `ff455301` DevHub 库版本收编（SchemaVersion +25）/ `ef0271b1` 多端方向研究 / `f9a59406` RSS 摘要兜底修复（11 文件 +135/−15）。

## 2. D:\legado 进行中 WIP 审计（另一会话所写，动态）

**归属工作流：** 「v7 书架身份迁移 + durChapterPos 对齐」数据层工作流（对应前夜 04 清单「书架/阅读位置/规则优先级语义」条目）。

| 文件 | 变化 | 性质 |
|---|---|---|
| `product/app/.../data/db/BookIdentityMigration.kt`（新，未跟踪） | — | v7 迁移：`book_shelf` 主键改 `book_url`、`(name,author)` 唯一、`author` 非空；另加 `dur_chapter_pos`（独立列，不写 `char_offset`）；迁移前只读扫描冲突，冲突时抛 `ConflictException` 不执行 DDL |
| `SchemaVersion.kt`（+6/−1） | `TARGET` 6→7，新增 `BOOK_IDENTITY=7` 步骤 | 迁移注册 |
| `core/data Schema.kt`（+6/−2） | `reading_progress.dur_chapter_pos` 列；`book_shelf.toc_rule/sort_order` 列；`author not null`、`unique(name,author)` | schema v7 |
| `BackupImport/BookContentCache/BookDao/LibraryRestore/Reading.kt`（+/-） | 适配 v7 与 durChapterPos | 后端适配 |
| `BookshelfRoutes.kt`（+26/−17） | 新增 `ShelfSwitchTocEmptyException` 处理 | 路由 |
| 测试 10 个文件（修改）+ 4 个新测试（BookIdentityMigrationTest、RealBackupV7MigrationProbeTest、ShelfSwitchEmptyTocGuardTest 等） | — | 已配套写测试 |
| `RssPanel.tsx`（+217/−68）、`styles.css` | RSS 面板与样式 | 与 v7 无关的前端工作流 |
| `core/model BackupModels.kt/ReadingModels.kt` | `durChapterPos` 字段与注释（坐标语义：分页坐标，非 char_offset） | 模型 |

**静态完整性判断（未运行测试）：** 实现与测试成对出现（新迁移、新测试文件同批）；引用的 `ShelfSwitchTocEmptyException`/`BookIdentityMigration` 均存在；未发现悬空引用；`PRAGMA foreign_keys` 在源码中 0 命中（未显式启用外键）。
**与 E 的关系：** 基于 `b5ad38ae`，与 E 工作树无冲突（共享 10 文件字节一致，D 多出 16 个数据层文件）。
**⚠️ 并发风险：** D:\legado 在 15:30→18:00 之间文件从 20 改增至 26 改（`BookDao.kt`、`Reading.kt` 16:34 刚改，`RealBackupV7MigrationProbeTest.kt` 新增）——**另一会话仍在写 D**。按「单写者」规则，G4 执行前必须与该会话协调或等其收尾；统筹不与其并行写同一文件。
**其他未跟踪物：** `srv/`（`main.zip` 23.9MB、`server_head_copy.zip` 31MB、`extract/`、`settings_head.gradle`，12-28 22:20）= 前夜解压 StarGazer server 头的临时产物；`server_tree_head.txt`（748 行，BOM）；`research/t1-0/`（今日 12:58–14:22 的 v7 备份恢复真实探针：`RealBackupImportProbeTest.kt`、`T1-0-PREFLIGHT/IMPLEMENTATION-REPORT.md`、`results/real-backup-20261229-060320`）。

## 3. 构建证据复核（A 级，静态）

| 项 | 前夜 01 断言 | 今日实测 | 判定 |
|---|---|---|---|
| 未跟踪引用阻断构建 | RssPanel.tsx:18 引用未跟踪 rssSourceList.ts | 行 18 `} from './rssSourceList'`；`git ls-files --error-unmatch` → pathspec 不存在（未跟踪） | **成立**（干净 checkout 缺文件；D 工作树里该文件存在故 D 可构建） |
| npm 漂移 | 已装与 lock 不一致 | react/react-dom 声明+lock 19.3.1 vs 已装 **19.1.0**；typescript 7.0.2 vs **5.8.3**；vite 8.4.1 vs **6.3.5**；@vitejs/plugin-react 6.3.1 vs **4.6.0** | **成立** |
| jar 与 HEAD 不符 | 60d97621 ≠ HEAD | `legado-0.5.0-all.jar` 内 `meta/build-info.properties`：`version=0.5.0 build=59 rev=997 sha=60d97621`（jar 12-28 17:49） | **成立** |
| 后端测试规模 | 211 文件 / 1576 @Test | `product` 下 src/test *.kt = 213 文件；`@Test` 出现 1588 次（grep，含注释，近似） | 基本成立，数字微升 |
| 前端测试规模 | 247 文件 / 1519 用例 | git ls-files 匹配 `*test*.ts/tsx` 248 文件（另一个正则 259） | 量级成立，未逐条数用例 |

## 4. 数据资产审计（DB 副本只读测量）

副本：`sandbox/work/data-e/legado.sqlite`（8,183,808 B）+ `-wal`（4,161,232 B）+ `-shm`（32,768 B），来自 E `product/data`。**性质：研究用副本（含 WAL 同拷），不是一致性备份**；正式备份须走 SQLite Backup API（`research/t1-0` 已做真备份探针）。

- **user_version = 6**（与 SchemaVersion TARGET=6 一致）。
- **表数 = 39**：源码侧 26 张（Schema.kt 21 + ContentIdentityMigration 4：`work/content_item/source_entry/local_asset` + Migration 1：`book_shelf_archive`）+ **13 张遗留 `devhub_*` 表**（`devhub_agent_run/attachment/decision/deliverable/event/evidence/phase/project/risk/snapshot/task/task_dependency/workstream`，与当前源码零引用）。
- **DDL 含 REFERENCES 的表 = 15**（`content_item/source_entry/local_asset` + 12 张 devhub_*）。前夜「无外键」断言仅在「表约束」语义成立；**结构上存在 REFERENCES**；`PRAGMA foreign_keys` 源码 0 命中（是否生效需看连接初始化，默认 OFF）。
- 行数（活库）：`book_shelf` 6、`reading_progress` 5、`source` 6、`rss_source` 178、`replace_rule` 246、`book_content_cache` 1051、`book_toc_cache` 14、`content_item/source_entry/work` 各 1727、`book_shelf_tombstone` 1721、`reading_log` 361、`log_entry` 1286、`book_group` 4、`cover_cache` 2、`source_health` 5、`source_login_state` 1、`app_meta` 3（source_revision=23 等）；devhub_* 几乎全空（仅 1 项目/1 任务/1 阶段/4 事件）。
- 列差异：活库 `book_shelf` 已有 `toc_rule`、`sort_order`（schema 源码亦有）；`reading_progress` 尚无 `dur_chapter_pos`（v7 未落库）。

**数据资产分类：**

| 类别 | 表 | 说明 |
|---|---|---|
| 正式运行数据 | book_shelf、reading_progress、book_group、book_content_cache、book_toc_cache、book_cache_status、source、source_health、source_login_state、rss_source、replace_rule、reading_log、book_note、cookie、app_meta、cover_cache、log_entry | 用户/产品真实契约；新程序不得原地打开，只对副本迁移 |
| 历史兼容数据 | 13 张 devhub_*、book_shelf_archive、work/content_item/source_entry/local_asset(沿用中)、book_shelf_tombstone(1721 行) | 旧版遗留；保留不删，是否清理另行 ADR |
| 开发测试数据 | research/t1-0/inputs 与 results、sandbox/work 副本 | 与正式库分离 |

## 5. 资产分类表（对用户 §5.2 的逐项判定）

| 资产 | 判定 | 证据 |
|---|---|---|
| 阅读器（前端阅读页/插件 reading-log） | 可完整保留 | product/web 约 4 万行；上游无 React 实现 |
| 规则执行引擎（RuleRunner/RuleSplit/RuleValue/JsSandbox/JavaPackages） | 保留为现状基线，冻结待 G1 对照 | 规则目录约 30 文件；G1 门槛见 04 |
| 解析器（JSoup/Regex/JSonPath/XPath） | 可完整保留 | 现实现自研，非 Android 依赖 |
| 书籍/书架管理（BookDao 43KB、BookshelfRepository、BookshelfRoutes） | 保留（正被 v7 WIP 修改） | 见 §2 |
| DB/DAO/迁移（core:data Schema/SchemaVersion 7 步、BookIdentityMigration） | 保留，单写者 | 26 业务表 + 13 遗留表 |
| 缓存与资源（BookContentCache、CoverCache、ContentProcessor、local_asset） | 可完整保留 | `BookContentCache.kt` 29KB |
| 备份导入导出（BackupImport、LibraryRestore、backup/） | 保留，待 fixture 验收 | t1-0 已做真库探针（12-29） |
| RSS（rss_source 178 行、RssPanel）+ TTS（EdgeTTS） | 保留（RssPanel 正被改） | — |
| 测试（213 后端文件/1588 @Test、248 前端文件） | 保留，须干净副本重跑 | 旧结果 XML 仅 1 文件 13 用例，不可当证据 |
| 构建/打包（gradle 4 模块 + vite + scripts/package-desktop.mjs） | 保留，清理旧路径/锁版本 | npm 漂移；jar 与 HEAD 不符 |
| 旧 docs（STATUS/ARCHITECTURE/DATA_ARCHITECTURE/PROJECT_BASELINE） | 需重新组织（重建最小文档集） | 01 §6 自相矛盾 |
| docs/research/**、docs/sessions/**、docs/design/** | 归档参考（不进新仓默认构建） | 342 文件 7.44MiB |
| 根 MIT + product/ GPL-3.0 双声明 | 需重新组织（统一 GPL-3.0-or-later 主声明 + 溯源） | 05/04 |
| node_modules/dist/build/data/tmp、srv/、旧 jar | 已失去搬迁价值（原位留档/重建） | 02 白名单 |

## 6. 风险清单

1. **D 被并发编辑中**（36 改，16:34 仍有新写、新测试文件出现）→ G4 前须协调停写或交由执行负责人单写。
2. **依赖漂移**（已装 react 19.1.0/TS 5.8.3/vite 6.3.5 对 lock 19.3.1/7.0.2/8.4.1）→ G4 必须 `npm ci` 从锁文件重建。
3. **未跟踪文件是已跟踪代码的依赖**（rssSourceList.ts）→ 任何「按 HEAD 检出」都会断构建。
4. **jar 与 HEAD 不一致**（sha=60d97621）→ 不能当验证物。
5. **测试「静态存在≠通过」**（1588 @Test 只数了存在性；旧 XML 仅 13 例）→ G4 需重跑并落原始结果。
6. **DB 无降级路径**（迁移只向前、高于 TARGET 拒绝启动）；v7 迁移在途（书 url 主键 + (name,author) 唯一）→ 必须先 Backup API 备份 + 副本试迁移，冲突时迁移应中止（已设计 ConflictException）。
7. **13 张 devhub_* 遗留表**（含 REFERENCES）仍活库中，源码零引用 → 保留不删，记入 data-and-backup 文档。
8. **双许可声明**（根 MIT / product GPL-3.0-or-later）→ 新仓统一主声明 + 文件级溯源。
9. **过期文档**（STATUS 顶部写「以仓外 DevHub 为真值」、端点数/表数互不一致）→ 重建最小文档集。
10. **E 目录的 14 stash / 2 worktree** 状态复杂，只作只读存档（bundle+patch 已备份）。
