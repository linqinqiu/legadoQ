# G0-01 当前架构事实地图（2026-12-10）

> 基线：`a043f06`（2026-12-10 15:38 +0800，`chore: 触发贡献者列表重算（无内容变更）`）。
> 方法：只读取证（`git ls-tree` / `grep` / 文件窗口 + 一次边界测试），**未改代码、未提交**。
> 口径：与 `product/docs/restructure/facts.md` 一致——区分 HEAD 与工作树；`@Test` 静态计数 ≠ 通过数。
> 注意：工作树有 33 个并行改动（含未跟踪 `shelf/`、`docs/design/reader-desktop-v0.1/`），
> 因此「工作树数字」只代表此刻现场，不代表 HEAD 基线。

---

## 1. 事实地图（真实模块 / 目录 / 入口 / 数据流）

### 1.1 Gradle 模块（4 个，不是 1 个）

`product/settings.gradle:22-25`：`:app`、`:core:model`、`:core:ops`、`:core:data`。

| 模块 | 职责 | 证据 |
| --- | --- | --- |
| `:app` | Ktor 入口、路由、业务 DAO、规则引擎、TTS/备份/订阅、组合根 | `product/app/build.gradle` |
| `:core:model` | 纯 DTO（零持久化注解） | `product/core/model/src/main/kotlin/io/legado/model/`（11 kt） |
| `:core:ops` | 出站网络与指标（NetworkSecurity/PinnedProxy/GuardedHttpClient/Metrics） | 4 kt |
| `:core:data` | SQLite 引擎/连接池/建表/快照（不 import 宿主包） | 6 kt |

### 1.2 后端包与规模（HEAD 口径）

- `product/app/src/main/kotlin`：**131** 个 `.kt`（HEAD；工作树 132，多出未跟踪 `shelf/`）。
- 测试：**178** 个 `.kt`（HEAD；工作树 180）。
- 包（HEAD 15 个）：`backup cache content data export feedback http localbook ops port reading rules source subscription tts`；工作树 16 个（+`shelf/`，并行切片）。
- `http/`：24 个 `.kt`，其中 **17 个 `*Routes.kt`**（含装配点 `Routes.kt`）；`RouteCatalog.kt` 是静态目录，不参与运行时注册。
- 端点：**157 条 / 19 组**（`product/app/src/main/resources/agent-api.json` 的 `count`，version 0.5.0）。

### 1.3 组合根与数据流

`AppContainer.kt`（117 行）集中构造并持有：`Database`、`RuleRunner`、`CoverCache`、
`SubscriptionService`、`BookCacheService`、`EdgeTtsService`、`TtsSessionService`、`WebViewProxy`、
`BackupStore`、`UiPrefsStore`、`ExternalBrowserLogin`、`SourceDebugger`、`FeedbackService`。
`Routes.kt:28 apiRoutes(container)` 只做依赖传递与挂载，不再 new 服务。

```
HTTP 请求 → http/*Routes.kt → (Repository | DAO 扩展函数) → data/Database
                                      ↘ rules/RuleRunner → port/PortBundle → data/StoreAdapters
```

- 规则侧：`rules/` 27 个文件；`PortBundle`（41 行）提供 5 个窄访问器
  （`asCookieStore / asVariableStore / asScriptCacheStore / asLoginStateStore / asReader`）。
- 前端入口：`product/web/src/main.tsx`；`features/` 6 个（bookshelf explore reader rss settings source-editor），
  `lib/` 63 个 ts/tsx；`web/src` 共 **254** 个 ts/tsx（HEAD）。

### 1.4 测试与门禁

- 后端全量数字的最新实测在 `facts.md §34.1`（2026-12-08）：**1,318 项 / 176 suite / 0 失败**；前端 **1,457 项 / 0 失败**。
  本轮**未重跑全量**，只跑了边界测试（见 §2）。
- 端点/文档一致由 `ApiContractTest` + 前端 `docs:api-check` 双锁。

---

## 2. 依赖关系审计

### 2.1 已建立的边界（`ArchitectureBoundaryTest`，本轮实跑通过）

`cd product && ./gradlew :app:test --tests 'io.legado.ArchitectureBoundaryTest' --no-daemon -q` → **退出码 0**。

六条判据（文件头注释即规格）：

1. `java` 桥方法集合 == 白名单（多一个/少一个都红）；
2. `model/` 不得 import 其它 `io.legado.*`（零基线）；
3. `rules/` 不得直连 `data/source/http` 具体实现（基线**已清零**，只许单调缩小）；
4. 任何包不得 import `io.legado.http.*`（零基线，组合根天然豁免）；
5. `engine → infra` 向上依赖：实测 **4 条 / 3 文件**（`ENGINE_TO_INFRA_BASELINE`）；
6. 包间 2-环：实测 **3 对**（`data<->source`、`cache<->data`、`content<->rules`）。

### 2.2 实测耦合（HEAD + 工作树）

| 检查 | 结果 | 命令口径 |
| --- | --- | --- |
| `rules/` → `data/` 具体 import | **0 文件** | `grep -rl 'io\.legado\.data' rules/*.kt` |
| `rules/` → `port/` | 5 文件 | 同上换 `io\.legado\.port` |
| `rules/` → `http/` | 0 文件 | 同上 |
| `http/` → `data/` 直连 | **79 处 / 13 个路由文件** | 逐文件 `grep -c 'io\.legado\.data\.'` |
| 使用 `ReadingRepository` 的路由 | 仅 `ReadersRoutes.kt` | `grep -rl ReadingRepository http/` |

`http/ → data/` 直连 Top：`SourcesRoutes 21`、`ReadingRoutes 14`、`ReplaceRulesRoutes 10`、
`RssRoutes 7`、`SearchRoutes 5`、`BackupSourceVersionRoutes / MediaRoutes / SubscriptionsRoutes / TocRulesRoutes 各 4`。
这正是「业务编排不均衡」的量化证据：阅读域已收口，其余域仍是 Route → DAO。

### 2.3 前端状态所有权

- Feature 目录已存在，但跨页状态仍以 `lib/` 单例模块为主：`sourceCatalog.ts`、`uiPrefs.ts`、
  `sidebarWidth.ts`、`shelfLayout.ts`、`scrollProgress.ts`、`selectionStore.ts` 等。
- **12 个 `lib/*.ts` 直接使用 `localStorage`**（`grep -rln localStorage`）：accessToken、feedbackToken、
  fontLibrary、offlineStorage、perfSnapshots、scrollProgress、shelfLayout、shelfPageSize、
  shelfSortDirection、sidebarWidth、uiPrefs、updateHint。
- 结论：前端「Feature-first 目录」成立，「Feature 拥有状态」只部分成立——阅读位置、书架布局、
  面板宽度分散在 lib 与组件里，没有统一的工作区状态模型（R1 原型已验证可收敛为单一对象）。

---

## 3. 目标职责地图（谁拥有什么）

| 业务域 | 入口 | 拥有状态/数据 | 现状 |
| --- | --- | --- | --- |
| 书架 | `http/ShelfRoutes.kt` | `book_shelf/book_group/book_shelf_tombstone`；`data/ShelfDao.kt` + `BookshelfRepository.kt` | Route → DAO/Repo 混用（工作树正在改） |
| 书源 | `http/SourcesRoutes.kt` | `source/source_health/source_login_state`；`SourceRepository` + `SourcesDao` + `SourceHealthDao` | 21 处直连 DAO |
| 阅读 | `http/ReadersRoutes.kt` / `ReadingRoutes.kt` | `reading_progress/reading_log/book_note`；`ReadingRepository` + `ReadingDao` | 已收口一半：Readers 走 Repo，Reading 仍 14 处直连 |
| 规则 | `rules/RuleRunner.kt` | 无自有表；经 `PortBundle` 读 Cookie/变量/脚本缓存/登录态 | 边界已钉住，缺执行语义/取消/诊断规范 |
| 缓存 | `cache/BookCacheService.kt` | `book_*_cache`、封面目录 | 服务化，Route 只读状态 |
| 备份 | `http/Backup*Routes.kt` | ZIP/裸 JSON、`LibraryRestoreDao`、`BackupStore` | 事务边界在 DAO/Route 之间 |
| 订阅 | `SubscriptionService` | `source_subscription` | 服务化 |
| 前端阅读器 | `features/reader/` | 阅读 UI 状态（分页/进度/TTS/面板） | `ReaderScreen.tsx` 仍 ~2.3k 行 |
| 前端书源 | `features/source-editor/` | 书源清单（`lib/sourceCatalog.ts`）+ 编辑器 | 单一数据源已建立 |
| 前端设置 | `features/settings/` + `lib/uiPrefs.ts` | 主题/壁纸/字体/Cookie | 偏好分散，无版本化 schema |

---

## 4. 重构差距清单

### 已完成（不要再建一套）

- 4 模块拆分（model/ops/data/app）与 `initialize {}` 迁移 seam；
- `port/` 窄接口 + `PortBundle` 载体（53 个构造点零改动）；
- 组合根 `AppContainer`、路由装配点 `Routes.kt`；
- 前后端 API 契约双锁（`RouteCatalog` + `agent-api.json` + `ApiContractTest`）；
- 六条架构边界测试；
- 阅读域 `ReadingRepository`（进度/笔记/阅读记录/本书检索）；
- 前端 Feature 目录与 `sourceCatalog` 单一数据源。

### 部分完成（优先治理）

| 项 | 证据 | 建议 |
| --- | --- | --- |
| A 后端编排不均衡 | 79 处 Route→DAO，仅阅读域有 Repo | 按域补 Repository，不为单表方法造 UseCase |
| B 规则运行时边界 | `rules/` 已零直连，但无阶段协议/取消/诊断规范 | G2-01 先定执行语义与兼容语料，再谈第二运行时 |
| C 前端 Feature 内部复杂度 | `ReaderScreen.tsx` 仍 ~2.3k 行；位置/面板状态分散 | 以 R1 状态模型为切口，先位置协议再拆组件 |
| D 自定义能力不成体系 | 主题=CSS 变量、快捷键=`shortcuts.ts`、布局=`uiPrefs`，无主题包/导入协议 | G4-01 先做主题包 JSON + 声明式布局，不开第三方代码 |
| E 跨域状态所有权 | 12 个 lib 模块各自 localStorage；后端 DAO 跨域 import | 前端先统一 workspace/uiPrefs schema，后端按域划 DAO 归属 |
| F 开发节奏 | 33 个工作树改动并行，无文件所有权登记 | 主控板已建；每切片先声明文件所有权 |

### 尚未开始

- G2 规则运行时规范（阶段/上下文/取消/诊断/兼容语料）；
- G4 主题包与布局配置导入协议；
- G5 书本身份/章节身份/缓存/进度/备份/同步的一致性规范；
- G6 性能预算与 CI 发布检查细化。

### 不建议实施（审计已否决）

- 按 `core/ adapters/ features/ extensions/ platform/` 批量搬目录（会形成两套并行架构）；
- 为每个 DAO 方法造 UseCase（包装层）；
- 完整插件系统 / 任意第三方 Kotlin-JVM 插件（Shadow DOM ≠ 安全沙箱）；
- 为抽象而替换 Rhino（先有兼容语料与第二消费者）。

---

## 5. 文档同步审计（四份指定资料）

| 文档 | 标注日期/基线 | 与当前差异 | 判定 |
| --- | --- | --- | --- |
| `docs/ARCHITECTURE.md`（810 行） | 2026-11-24 | 路由写「15 个域文件」，实际 17 个 `*Routes.kt`；数据表「21 张」未复核 | 部分过期 |
| `docs/PROJECT_BASELINE.md`（111 行） | `948eaf3` 2026-11-28 | 写 127 主源码/167 测试/154 端点/14 包；当前 131/178/157/15（HEAD） | 明确过期（文中已声明不回改） |
| `product/docs/restructure/facts.md`（1104 行） | 最近采集 2026-12-08（§36） | §1 锚点仍是 `9564e26`（11-11）；测试数字取 §34；端点表 157 与当前一致 | 增量可用，锚点过期 |
| `product/docs/architecture-audit.md` | 写于 2026-11-11 `4a98ba1` | 仍称「settings.gradle 仅 :app 单模块、无 core/ 包」——现为 4 模块 | 明确过期（快照性质） |

结论：**架构事实源需要一次 G0 收口**——建议把本文件作为 2026-12-10 快照并入 `docs/ARCHITECTURE.md` 的「现状」节，
并在 `PROJECT_BASELINE` 顶部加一行「已被 G0-01 取代」的指针，避免四份文档各说各话。

---

## 6. 下一轮建议（不动代码，先定协议）

1. **G1-02 阅读器状态协议**：把 R1 原型已验证的 `ReaderWorkspaceState`（layout/left/right/宽度/浮动位置）
   与 `LogicalPosition`（章 + 段 id + 段内比例）写成接口草案，标出与现有 `useReader*` 的接缝。
2. **G2-01 规则运行时协议**：以现有 `RuleRunnerTest` 语料为基线，定义阶段、取消、诊断事件与兼容性判据。
3. **G0-02 事实源收口**：把 §5 的四处漂移改成一个入口（ARCHITECTURE 现状节 + 指针），并登记文件所有权表。
4. **G3-01 工作区规范**：R1 原型 v0.4 已给出 4 布局/面板契约/恢复时序，可直接转为规范草案评审。

---

## 附：复现命令

```bash
git rev-parse --short HEAD                     # a043f06
cat product/settings.gradle                    # 4 modules
git ls-tree -r --name-only HEAD -- product/app/src/main/kotlin | grep -c '\.kt$'   # 131
git ls-tree -r --name-only HEAD -- product/app/src/test/kotlin | grep -c '\.kt$'   # 178
node -e "console.log(require('./product/app/src/main/resources/agent-api.json').count)"  # 157
for f in product/app/src/main/kotlin/io/legado/http/*Routes.kt; do \
  echo "$f $(grep -c 'io\.legado\.data\.' $f)"; done        # 79 total
grep -rl 'io\.legado\.data' product/app/src/main/kotlin/io/legado/rules/*.kt | wc -l  # 0
cd product && ./gradlew :app:test --tests 'io.legado.ArchitectureBoundaryTest' --no-daemon -q
```
