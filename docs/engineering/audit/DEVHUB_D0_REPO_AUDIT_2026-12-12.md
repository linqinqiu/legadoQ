# DEVHUB D0 仓库审计：LegadoQ 研发成果总控台

> 审计日期：2026-12-12 · 基线 HEAD `0d37bec`（`main`，工作树干净）· 性质：只读审计，不改产品代码
> 范围：前端接入面 / 后端 API 与持久化 / 数据源可得性 / 历史成果规模
> 方法：按 `AGENTS.md` §8 速查表定点读，`grep` 取行号；数字均在本机实跑或数文件得出，未跑的标「未核验」

## 0. 结论

1. **可行，且不需要新框架**：前端是自研 hash 路由（`#page`），加页只需改 5 个文件；后端是 `route("/api")` 下按组挂载，加一组只改 `Routes.kt` 装配点。
2. **真正的硬约束不是路由，是三条机器门禁**：`agent-api.json` 端点目录双向校验（157 条 / 19 组，组数写死在测试里）、`PageRegistry.test.ts` 页面数组写死 7 项、文档卫生（新文档必须进索引）。
3. **数据域建议同库不同表**：新增 `devhub_*` 表，走 `SchemaVersion` 的 v4 迁移步骤。独立 `.sqlite` 文件在当前结构下**做不到干净隔离**——建表入口 `Schema` 是 `:core:data` 的 `internal object`，`DatabaseEngine.initialize()` 固定先建全部业务表（见 §3.4）。
4. **自动数据里只有一半现成**：测试报告（JUnit XML）与日志/指标/构建号可直接读；Git 只有**构建期烘焙**的 rev/sha，运行时没有 git 读取；`/api/agent/*` 已不注册，Agent 执行记录必须新开口子上报。
5. **历史成果 180 份 md（含 archive 10 份），无 front-matter**：只能按路径 + `git log` 建清单再人工归类，不能靠 YAML 字段。

## 1. 前端接入面（已核验）

### 1.1 路由机制

- 零路由依赖：`product/web/package.json` 只有 react/react-dom/hls.js 等，无 react-router。
- 页面 key 唯一类型源：`product/web/src/lib/nav.ts:3`（7 个 key）。
- 页面元数据唯一来源：`product/web/src/lib/pageMeta.ts:31-39`（`PAGES`），`:47-49` `pageFromHash()`；未知 hash 回 `library`。
- 宿主：`main.tsx:172` 初始页；`:468-488` 监听 `hashchange`（先查旧深链浮层表）；`:491-495` `navigate()` 写 hash + setState；`:773` 交给 `renderPage()`。
- 渲染表：`product/web/src/app/pages.tsx:5-10` 每页一行 `lazy(...)`，`:46-80` `switch`。注释明令不许改回静态 import（体积门禁）。
- 顶栏：`app/AppHeader.tsx:184-210` 由 `PRIMARY_PAGES.map` 生成，无手写按钮；移动端同一 DOM，只在 `styles.css:1565-1600` 调尺寸。

### 1.2 新增一个页面的最小改动（实测清单）

| 文件 | 改什么 |
|---|---|
| `lib/nav.ts:3` | `Page` union 加 `'devhub'` |
| `lib/pageMeta.ts:31-39` | `PAGES` 加一行；`primary` 决定是否进顶栏/数字键 |
| `app/pages.tsx:5-10`、`:46-80` | 各加一处（lazy + case） |
| `features/devhub/DevHubPage.tsx` | 新页，具名导出（`NamingConventions.test.ts` 禁 default export） |
| `lib/api/domains/devhub.ts` + `lib/api/index.ts:18-50,58-84` | 需要后端时加数据域 |
| `test/PageRegistry.test.ts:17-27` | **必改**：硬断言 `PAGES` 7 项、`PRIMARY_PAGES` 6 项 |

不改：`main.tsx`、`vite.config.ts`、`index.html`。构建上无多入口，懒 chunk 自动生成；体积棘轮 `tools/verify/baselines/bundle-budget.json:9-11`（全 JS 640 KB gzip）只需不超预算。

### 1.3 布局事实

- 没有现成的 dashboard/admin 独立页可抄；`DiagnosticsStrip.tsx:14`、`PerformanceStrip.tsx:15` 是内嵌组件，About/Changelog/Backup 是浮层内胆。
- 页面骨架可照 `features/settings/SettingsPage.tsx:36-37`（`<main className="x-page">` + `page-title`）。
- 入场动画吃 `styles.css:4764-4768` 的类名白名单，新页要动画需登记。

## 2. 后端接入面（已核验）

### 2.1 路由装配

- `http/Routes.kt:28-69` `fun Route.apiRoutes(container)`，只在 `route("/api")` 里逐组调用；当前 18 个挂载，无 agent 组。
- 每个组自带处理逻辑（如 `http/system/SystemRoutes.kt`），组内不再套 `/api`。
- 新组 = 新建 `http/DevHubRoutes.kt` + 在 `Routes.kt` 加一行挂载 + 参数从 `AppContainer` 取。

### 2.2 机器可读契约（最容易踩的门禁）

- `resources/agent-api.json` 是**手抄清单**：157 条端点、19 组，字段 `method/path/write/purpose/response/group`；`RouteCatalog.kt:41-50` 只把 `version/count/baseUrl` 换成运行时值。
- `web/test/ApiCatalog.test.ts` 双向校验：目录里不许有代码没有的，代码里也不许漏（`:112-166`）；条目还要求 `purpose`/`response` 各 ≥8 字、`group` 非空（`:121-126`）。
- **三处计数写死，新增一组要同时改**：`ApiCatalog.test.ts:199` 端点 157、`:201` 分组 19、`:205-206` 系统组 11；Kotlin 侧 `app/src/test/kotlin/io/legado/ApiContractTest.kt:33` 也断言 19 组。漏一处门禁就红。
- `RouteCatalog.kt` 不需要改（它只覆盖 version/count/baseUrl）；`docs/agent-api.md` 由 `npm --prefix product run docs:api` 生成，`docs:api-check` 是门禁；`ApiRoutesHttpTest.kt:58-95` 起真服务器做最终锚。

### 2.3 鉴权

- `/api` 已有同源闸与可选 token：`Application.kt:290-294`（`config.accessToken` 未设时放行；设了则非回环来源须 Bearer 或 `?token=`）。DevHub 挂在 `/api` 下自动继承，不需要新鉴权模型。
- 写请求另有 `requireSameOriginWrite()`（见 `SystemRoutes.kt:63` 用法）。

## 3. 持久化与隔离（已核验）

### 3.1 现有库

- 活库 `product/data/legado.sqlite`（3.9 MB）+ WAL 4.4 MB + SHM；`backups/` 下 5 个快照（各带 `.sha256`）。
- `Database`（`data/Database.kt:66-71`）持有唯一 `DatabaseEngine`；`AppConfig.dbPoolSize` 默认 16（`AppConfig.kt:108`），**只有一条写连接**（`ConnectionPool`，`Database.kt:101` 注释「全局单写」）。
- 建表：`core/data/.../Schema.kt` 21 条 `create table if not exists`（WAL），由 `DatabaseEngine.initialize()`（`:54-60`）先建表、再跑迁移事务。
- 版本与迁移：`data/SchemaVersion.kt` 用 `pragma user_version`；`BASELINE=1`、`UNIFIED_IDENTITY=2`、`IDENTITY_REPAIR=3`、`TARGET=3`（`:30-39`），`steps` 注册表（`:46`）。新增一步：`TARGET+1` + `steps` 注册一条（`:71-92` 的 `migrate` 循环，迁移与版本号同事务，`:89`）。库比程序新时**拒绝启动**（`:79-81`）。

### 3.2 备份

- 备份是**白名单**而非整库：`backup/BackupExporter.kt:22-37` 标明六域（书源 / 替换规则 / 分组 / RSS / 书架+进度 / 订阅），`:236-241` `exportAll` 串六域。
- 推论：新增 `devhub_*` 表**不会**自动进用户备份（隔离性好），也**不会被备份**（须 D5 自己做导出）。

### 3.3 现有业务表里没有任务/文档/活动

21 张业务表围绕书源/书架/阅读/缓存/登录；全仓 `grep`「task / deliverable / milestone」在 `product/` 无管理表。**DevHub 没有可直接复用的记录模型**。

### 3.4 两种隔离方案对比

| 方案 | 做法 | 可行性 | 代价 |
|---|---|---|---|
| **A. 同库新表（推荐）** | `devhub_*` 表在 `SchemaVersion` 新步骤 v4 里创建（照 `ContentIdentityMigration.kt:23-39` 在迁移内建表的先例，**不改 `Schema.kt`**）；独立 DAO/Repository | 高，不动 `:core:data` | 共享同一库的单写连接；`VACUUM INTO` 快照包含 devhub 数据 |
| B. 独立 sqlite 文件 | 第二个 `Database(otherPath)` | **机械可行但代价高**：`Database.initialize()` 固定调 `Schema.createTables`，会在新文件里建出全部 21 张业务表；且快照/恢复端点硬绑 `database.dbPath`（`http/BackupRoutes.kt:55-67`），要另建生命周期 | 改组合根、第二连接池、快照/恢复/导出各一套 |

补充事实：写锁是 **per-pool** 而非 per-file（`core/data/.../ConnectionPool.kt:17-20`）；`LogService.kt:65` 已在同一文件上开第二个池，说明同库多池可行但不建议给 devhub 用（会多一条写连接抢锁）。

方案 A 的回滚也简单：停写 → `drop table devhub_*` → `pragma user_version = 3`。建议 D2 就按 A 落地，B 只在「devhub 数据量或写频率显著影响业务库」时再评估（当前无证据）。

## 4. 数据源盘点（DevHub 自动同步候选）

| 数据 | 现成入口 | 可信度 | 说明 |
|---|---|---|---|
| 构建号 / rev / sha | `/healthz`（`Application.kt:301-315`，值来自 `BuildInfo.kt:38-60`） | A | **构建期烘焙**，不是实时 git |
| Git commit / diff | **无运行时实现**；`ProcessBuilder` 只用于拉起浏览器/桌面（`DesktopLauncher.kt:344`、`ExternalBrowserLogin.kt:165`） | — | 需新增只读 git 探针；打包 jar 无 `.git` 时必须降级为「未接入」 |
| 后端测试结果 | `product/app/build/test-results/testCoverage/*.xml`（176 文件 / 1,316 tests）与 `test/*.xml` | A（可复现） | JUnit XML，`<testsuite>/<testcase>` 可结构化 |
| 后端覆盖率 | `app/build/reports/jacoco/testCoverage/jacocoTestReport.csv` | A | 需解析 CSV |
| 前端测试/覆盖率 | `npm --prefix product/web test`；`coverage-summary.json` 目录当前不存在（未跑） | B（未核验路径） | D4 前实测一次 |
| 运行日志 | `GET /api/logs`（`system/SystemRoutes.kt:80-91`，内存环形，limit 1–1000） | A（当次进程） | 重启即清 |
| 运行指标 | `GET /api/diagnostics`（`Metrics.snapshot()`） | A（当次进程） | 重启清零 |
| 文档/成果 | `docs/` 180 份 md（research 85 / engineering 26 / design 19 / sessions 14 / refactor 14 / archive 10 / 其他 12）；**无统一 front-matter** | B（内容需核验） | 只能路径 + git log 建清单 |
| Agent 执行 | `/api/agent/*` **未注册**（代码在 `product/experimental/ai/`，不参与编译） | — | 必须新开 `POST /api/devhub/agent-runs` 让 Agent 主动上报 |

## 5. 六个 D0 问题的直接回答

1. **已有任务/文档/活动管理机制？** 没有。只有「文档即文件 + 各 README 手工索引」；唯一成形台账是 `docs/research/ecosystem/00-master/progress.md`（R1-00～R1-07B），不在数据库里。
2. **前端如何加独立路由而不影响原页面？** 往 `pageMeta` 加一行 + `pages.tsx` 加 lazy/case；hash 路由天然深链、前进后退可用；不动 `main.tsx`/构建配置。`primary:false` 时只走 `#devhub` 深链，不进顶栏（避开 390px 第 7 个入口的溢出风险——该风险**未实测**）。
3. **后端如何加独立 API？** 新 `http/DevHubRoutes.kt` + `Routes.kt` 挂载；同步 `agent-api.json`（157→N）与 `ApiCatalog.test.ts:201` 的 19→20；跑 `docs:api` 与 `docs:api-check`。
4. **SQLite 如何隔离？** 同库新表 `devhub_*` + `SchemaVersion` v4 迁移；备份白名单天然排除；独立文件需改 `:core:data`，不建议 v1 做。
5. **研究资料/Git/Agent 数据怎么取？** 文档按路径扫描 + `git log` 补时间/提交；Git 需新增只读探针（`rev-parse`/`log --format`/`diff --name-only`/`status --porcelain`，超时 + 无 `.git` 降级）；Agent 需新上报端点；测试解析 JUnit XML / jacoco CSV。
6. **历史成果如何可靠导入？** 扫描 → 清单（路径、首末提交、大小、sha256）→ 按目录/文件名初判专项 → **人工确认**「成果 vs 任务 vs 一次性记录」→ 只登记为 Deliverable，不批量标成已完成任务；每条保留原始路径与核验时间。

## 6. 风险与实施约束（相对原方案更新）

| 风险 | 证据 | 防护 |
|---|---|---|
| 迁移写坏现有库 | `SchemaVersion` 同事务、失败回滚、降级拒绝启动 | 新表只走 v4 一步；先在 5 份快照副本上跑升级测试 |
| 单写连接被 devhub 拖慢 | `Database.kt:101`；池 16 但写 1 | devhub 写低频；批量导入走单事务分批；不做轮询写入 |
| 门禁漏改 | `ApiCatalog.test.ts:201`、`PageRegistry.test.ts:17-27` | 任务书把三处门禁列为必改项 |
| Git 在 jar 里不可用 | 仅构建期烘焙 | 探针失败显示「未接入」，不伪造 commit |
| Agent 虚报完成 | 无 agent 端点可校验 | 执行状态 / 成果状态 / 质量状态三分（原方案 §3.3） |
| 备份不含 devhub | 白名单六域 | D5 单独导出 JSON；不塞进用户备份 |
| 页面入口不可发现 | `primary:false` 只可深链 | D1 定入口（设置页入口或顶栏图标），并实测 390px |

## 7. 未核验项（D1 前必须补测）

- 390px 下第 7 个顶栏入口是否被裁（`styles.css:1583-1587` 只记了 6 个「刚好」）。
- 前端覆盖率产物路径（`coverage-summary.json` 当前不存在）。
- `ApiRoutesHttpTest` 是否对端点数/组数有硬断言（新增端点前先读该测试）。
- `git log` 在 1,600+ 提交、大工作树下的耗时（需实测后定超时与增量策略）。
- 打包 jar 运行目录是否可能带 `.git`（预期不会；需一次真实 jar 验证）。

## 8. 证据命令（可复跑）

```bash
git log -1 --oneline
grep -c "create table if not exists" product/core/data/src/main/kotlin/io/legado/data/core/Schema.kt
grep -n "const val TARGET\|internal val steps" product/app/src/main/kotlin/io/legado/data/SchemaVersion.kt
python -c "import json;d=json.load(open('product/app/src/main/resources/agent-api.json',encoding='utf-8'));print(len(d['endpoints']))"
git ls-files 'docs/**/*.md' | wc -l
ls product/app/build/test-results/testCoverage/*.xml | wc -l
```
