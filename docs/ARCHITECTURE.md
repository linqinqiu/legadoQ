# 架构示意

> 依据当前源码整理，只画已经存在的部分。**版本号以 `/healthz` 为准，端点以 `/api/catalog` 为准**
> （`docs/API-REFERENCE.md` 由契约生成）。本文里的端点数与表数最近核对于 **2026-11-24**，
> 发版后可能变化；以 `product/docs/restructure/facts.md` 与 `docs:api-check` 的当次输出为准。
> 接口清单见 [`API-REFERENCE.md`](API-REFERENCE.md)，目录职责见 [`STRUCTURE.md`](STRUCTURE.md)。
>
> **架构三份的分工**：本文=全景架构（读这份先）；对三份外部报告的审计→[`product/docs/architecture-audit.md`](../product/docs/architecture-audit.md)；重组过程记录→[`product/docs/restructure/`](../product/docs/restructure/)；规模数字→[`restructure/facts.md`](../product/docs/restructure/facts.md)。

## 1. 全景

```mermaid
flowchart LR
    subgraph CLIENT["客户端"]
        UI["内置 Web UI<br/>React 19 + Vite 8<br/>构建产物打进 jar"]
        PWA["PWA<br/>安装到桌面<br/>离线壳"]
        CLI["curl / 脚本 / AI Agent<br/>不带 Origin 的客户端"]
    end

    subgraph PROC["单个 JVM 进程 · Ktor Netty 3.4.3 · 默认 127.0.0.1:1234"]
        GUARD["同源写门<br/>http/Guard.kt<br/>只拦跨站写"]
        ROUTE["路由层<br/>http/Routes.kt 装配点 + 15 个组文件<br/>154 个端点 / 19 组<br/>WS /api/search/stream"]
        STATIC["静态资源<br/>StaticWeb.kt<br/>SPA 壳 + /next 挂载点"]

        subgraph DOMAIN["业务模块"]
            SRC["source<br/>书源 / 登录 / 体检 / 调试"]
            RULE["rules<br/>RuleSplit → RuleValue → RuleRunner"]
            CONTENT["content<br/>正文净化 / 脏 JSON 兜底"]
            LOCAL["localbook<br/>TXT / EPUB 解析与分章"]
            CACHE["cache<br/>整书缓存 / 封面代理"]
            TTS["tts<br/>Edge TTS 会话流"]
            BACKUP["backup<br/>备份包导入"]
            SUB["subscription<br/>书源订阅 / RSS"]
            OPS["ops<br/>日志落库 / 更新检查"]
        end

        DB[("SQLite<br/>data/legado.sqlite · WAL<br/>代码建 21 张表")]
        NETSEC["出站闸门<br/>:core:ops/NetworkSecurity.kt + PinnedProxy.kt<br/>拒内网 / 链路本地 / 保留段 · 连接级 IP 固定"]
    end

    NET["外部站点<br/>书源 / RSS / TTS 接口"]

    UI -->|"同源 HTTP"| GUARD
    PWA -->|"同源 HTTP"| GUARD
    CLI -->|"HTTP / WS"| GUARD
    GUARD --> ROUTE
    ROUTE --> STATIC
    STATIC --> UI

    ROUTE --> SRC
    ROUTE --> RULE
    ROUTE --> CONTENT
    ROUTE --> LOCAL
    ROUTE --> CACHE
    ROUTE --> TTS
    ROUTE --> BACKUP
    ROUTE --> SUB
    ROUTE --> OPS

    SRC --> RULE
    RULE --> NETSEC
    NETSEC --> NET
    SUB --> NETSEC
    TTS --> NETSEC

    SRC --> DB
    RULE --> DB
    CONTENT --> DB
    LOCAL --> DB
    CACHE --> DB
    BACKUP --> DB
    SUB --> DB
    OPS --> DB
```

## 2. 后端分层

```mermaid
flowchart TB
    subgraph L1["入口与装配"]
        A1["Application.kt<br/>Ktor 特性 / 路由注册"]
        A2["AppContainer.kt<br/>组合根与生命周期"]
        A3["ServerConfig.kt<br/>环境变量与默认值"]
        A4["DesktopLauncher.kt<br/>桌面壳生命周期"]
        A5["StaticWeb.kt<br/>内置 SPA"]
    end

    subgraph L2["HTTP 边界与出站闸门"]
        B1["Routes.kt 装配点<br/>+ 按域拆分的 <组>Routes.kt<br/>全部 /api/* 与 WebSocket"]
        B2["Guard.kt / AccessTokenGate.kt<br/>同源写门 / 可选令牌"]
        B3[":core:ops/NetworkSecurity.kt<br/>出站 SSRF 闸门 + PinnedProxy"]
        B4["ops/ProxyHeaders.kt<br/>反代头"]
        B5["RouteCatalog.kt<br/>/api/catalog 生成"]
    end

    subgraph L3["领域层"]
        C1["source 书源域"]
        C2["rules 规则引擎"]
        C3["content 内容管道"]
        C4["localbook 本地书"]
        C5["cache 缓存"]
        C6["tts 朗读"]
        C7["backup 备份"]
        C8["subscription 订阅"]
        C9["ops 运维"]
    end

    subgraph L4["基础设施"]
        D1["data/Database.kt 领域门面<br/>业务迁移 / 端口适配<br/>+ 18 个 <领域>.kt"]
        D1A[":core:data/DatabaseEngine.kt<br/>连接池 / 单写事务 / 建表<br/>快照 / 碎片回收"]
        D2["SQLite 文件"]
        D3["data/covers<br/>封面落盘"]
        D4["data/external-browser-profile<br/>内置浏览器配置"]
        D5["data/local_books<br/>导入的本地书"]
        D6["logs / server.log<br/>结构化日志"]
    end

    L1 --> L2
    L2 --> L3
    L3 --> L4
    D1 --> D1A
    D1A --> D2
```

## 3. 一条开书链路

```mermaid
sequenceDiagram
    autonumber
    participant UI as 内置 Web UI
    participant R as Routes.kt
    participant S as source 书源域
    participant E as rules 规则引擎
    participant N as NetworkSecurity
    participant W as 外部站点
    participant C as content 内容管道
    participant DB as SQLite / 缓存

    UI->>R: 搜索 / 详情 / 目录 / 正文
    R->>S: 取书源与规则
    S->>E: RuleSplit 拆分 → RuleValue 求值
    E->>N: 发起出站请求前校验目标
    N->>W: 仅放行公网 HTTP(S)
    W-->>E: HTML / JSON
    E->>E: Jsoup / XPath / JsonPath / Rhino 沙箱
    E-->>R: 结构化结果
    R->>C: 正文净化
    C->>DB: 写缓存与阅读数据
    DB-->>R: 命中缓存直接返回
    R-->>UI: JSON / WS 流
```

搜索走 `WS /api/search/stream`：按健康/权重/耗时排序，以固定数量 worker 有界并发，结果边到边推，可中途停止。2026-11-27 工作树让 WS 复用 POST 的整批预算；截止保留已有结果，以 `done.truncated/message` 提示未完成。单源取消既发送线程中断，也关闭规则 HTTP 响应体；断连不再启动排队源。忽略中断的第三方代码仍可能延迟收尾，不能把预算承诺成任意代码的硬截止；其余环节走普通 HTTP。相关回归与验证范围见 `product/docs/restructure/facts.md` §18。

## 4. 数据与文件

```mermaid
flowchart LR
    ROOT["安装根目录<br/>可整体移动"]
    ROOT --> L["product/<br/>产品本体"]
    ROOT --> D["docs/<br/>对外文档"]
    ROOT --> S["scripts/<br/>start / stop 包装"]

    L --> DATA["data/"]
    L --> LOGS["logs/ 与 server.log"]
    L --> TMP["tmp/"]

    DATA --> DBF["legado.sqlite<br/>+ -wal / -shm"]
    DATA --> COV["covers/"]
    DATA --> PROF["external-browser-profile/"]
    DATA --> LB["local_books/"]
    DATA --> KEPT["backup_kept/"]
```

| 位置 | 内容 | 是否入库 |
|---|---|---|
| `product/data/legado.sqlite` | 书源、书架、进度、缓存索引、日志等（代码建 **21** 张表；2026-11-12 新增 `book_shelf_tombstone` 记录"用户删过这本书"，备份导入据此不再复活。老库里可能还有已停用的旧表） | 否 |
| `product/data/covers/` | 封面文件 | 否 |
| `product/data/external-browser-profile/` | 内置浏览器登录态 | 否 |
| `product/data/local_books/` | 导入的 TXT / EPUB | 否 |
| `product/data/backup_kept/` | 备份包里没有原生归宿的条目 | 否 |
| `product/data/ui-prefs.json` | 界面偏好（免责声明同意标记 / 壁纸设置 / 阅读设置）。**放在服务端才能跨 origin 赎回**：localStorage 按协议+主机+端口隔离，改端口就整份丢 | 否 |
| `product/logs/`、`product/server.log` | 运行日志 | 否 |

## 5. 启动与进程

```mermaid
flowchart LR
    A["npm start<br/>或 product/start.cmd / start.sh"] --> B["product/start.mjs<br/>解析端口、数据目录、日志"]
    B --> C["java -jar<br/>product/app/build/libs/legado-*-all.jar"]
    C --> D["Ktor Netty<br/>127.0.0.1:1234"]
    D --> E["/healthz<br/>版本与状态"]
    D --> F["/api/catalog<br/>机器可读端点目录"]
    D --> G["/ 与 /next<br/>内置 SPA"]
```

- 端口优先级：`--port` → `port.txt` → `.env` / `LEGADO_PORT` → `1234`。`port.txt` 排第二是因为它是
  使用者在界面上最后改的那一下（`PUT /api/server/port` 写的就是它），比一份可能早就不记得的 `.env` 更算数。
- **端口被占用时自动后退**（2026-11-12）：启动器先探测首选端口能否绑定；被别的程序占着就从它往后试
  （最多 20 个，不越过 65535），选中后打印新地址并提示如何固定。**不写 `port.txt`** —— 那是"用户选的端口"，
  被一次临时占用改掉，下次启动就再也回不到原端口。占用者若是本项目自己的实例，仍走原来的"已运行/先停旧"分支
  （判据见 `web/test/PortSelect.test.ts`）。
  注意服务端自己的兜底默认是 `8080`（`ServerConfig.kt`），`1234` 是 `product/scripts/runtime.mjs` 这个启动器给的 ——
  裸跑 jar 不经过启动器时，缺省端口是 8080 而不是 1234。
- 数据与日志都相对安装根解析，换盘或改名后无需改配置。
- `npm start` 发现当前版本 fatJar 缺失或界面指纹过期时自动构建一次；`--no-build`（或 `LEGADO_NO_AUTO_BUILD=1`）可禁用，显式回滚旧包仍用 `LEGADO_ALLOW_STALE_JAR=1`。
- 前端标准及备用构建均通过 `scripts/build-web.mjs` 顺序执行类型检查与 Vite；Windows 为构建子进程创建仓库根目录下独立的 `tmp/web-build-*`，结束后有界重试清理，避免共享 TEMP 的 esbuild 临时文件删除故障。标准编译参数不变，非 Windows 保留原环境；实测见 facts.md §28。
- 启动后和复用既有实例前，`scripts/live-ui.mjs` 以选中 jar 的静态文件清单检查实际 HTTP 响应；首页及静态文件比较 SHA-256，运行时品牌 manifest 检查可读性与结构。四路有界请求、15 秒总时限覆盖响应体读取，缺失/损坏/超时会返回失败、阻止打开浏览器。jar-only 安装与显式回滚同样按选中包校验，不依赖本地 dist。交付门禁共享此检查；隔离实测见 facts.md §27。
- 开发体检用 `npm run doctor`（只读，支持 `--json`）；提交前用 `npm run pr`；完整构建与发布预算用 `npm run full` 或 `npm run release:check`。
- 停止用 `npm run stop`（`product/stop.mjs`），只结束本目录启动的进程。

## 6. 安全边界

```mermaid
flowchart TB
    X["任意网页"] -->|"跨站写请求带 Origin"| G{"Origin 是否等于<br/>服务真实绑定身份"}
    G -->|"否"| REJ["403 拒绝并记日志"]
    G -->|"是"| OK["放行"]
    Y["本机界面 / curl / 脚本"] -->|"同源或不带 Origin"| OK
    OK --> API["/api/*"]
    API --> OUT{"出站目标是否为公网"}
    OUT -->|"内网 / 链路本地 / 保留段"| BLOCK["拒绝"]
    OUT -->|"公网 HTTP(S)"| PASS["放行"]
```

| 边界 | 规则 |
|---|---|
| 监听地址 | 默认 `127.0.0.1`；改 `LEGADO_HOST=0.0.0.0` 等于把整库交给局域网 |
| 身份认证 | 没有账号、密码、会话 |
| 写保护 | `POST` / `PUT` / `DELETE` 要求同源 `Origin` |
| 出站 | 只允许公网 HTTP(S)，阻止内网与保留地址 |
| 静态资源 | 由 jar 内资源提供，SPA 壳与 `/next` 挂载点同源 |

## 7. 代码地图

| 目录 | 职责 | 关键文件 |
|---|---|---|
| `product/app/src/main/kotlin/io/legado/` | 入口与装配 | `Application.kt`、`AppContainer.kt`、`ServerConfig.kt`、`AppConfig.kt`、`StaticWeb.kt`、`BuildInfo.kt`、`DesktopLauncher.kt` |
| `product/app/src/main/kotlin/io/legado/http/` | 路由、写门、目录生成 | `Routes.kt` 装配点 + 17 个域文件（`SourcesRoutes`/`SearchRoutes`/`SubscriptionsRoutes`/`BackupRoutes`/`BackupWebDavRoutes`/`BackupSourceVersionRoutes`/`RssRoutes`/`BookContentRoutes`/`ReplaceRulesRoutes`/`BookshelfRoutes`/`BookUrlImportRoutes`/`TocRulesRoutes`/`MediaRoutes`/`ReadingRoutes`/`PrefsRoutes`/`TtsRoutes`/`FeedbackRoutes`/`SystemRoutes`）、`Guard.kt`、`BodyLimit.kt`（请求体上限）、`RouteCatalog.kt` |
| `product/app/src/main/kotlin/io/legado/rules/` | 规则解析与求值 | `RuleRunner.kt`、`RuleSplit.kt`、`RuleValue.kt`、`RuleNodeSelection.kt`、`ResponseBody.kt`、`JsSandbox.kt`、`JavaPackages.kt` |
| `product/app/src/main/kotlin/io/legado/source/` | 书源、登录、体检、调试 | `SourceCodec.kt`、`SourceHealth.kt`、`SourceDebugger.kt`、`WebViewProxy.kt`、`ExternalBrowserLogin.kt` |
| `product/app/src/main/kotlin/io/legado/content/` | 正文净化 | `ContentPipeline.kt`、`ContentProcessor.kt`、`LooseJson.kt` |
| `product/app/src/main/kotlin/io/legado/localbook/` | TXT / EPUB | `LocalBookParser.kt`、`TxtTocRule.kt` |
| `product/app/src/main/kotlin/io/legado/cache/` | 整书缓存与封面 | `BookCacheService.kt`、`CoverCache.kt` |
| `product/app/src/main/kotlin/io/legado/tts/` | 朗读 | `EdgeTtsService.kt`、`TtsSessionService.kt` |
| `product/app/src/main/kotlin/io/legado/backup/` | 备份 | `BackupImporter.kt`、`BackupStore.kt`、`LegacyBackup.kt` |
| `product/app/src/main/kotlin/io/legado/subscription/` | 书源订阅与 RSS | `SubscriptionService.kt` |
| `product/app/src/main/kotlin/io/legado/reading/` | 阅读域收口 | `ReadingRepository.kt`（进度 / 阅读记录 / 笔记划线书签 / 本书检索 / 章节窗口） |
| `product/app/src/main/kotlin/io/legado/port/` | 规则内核窄接口 | `PortBundle.kt`、`StorePorts.kt`（`rules/` 不直接依赖 `data/`） |
| `product/app/src/main/kotlin/io/legado/ops/` | 出站闸门与运维面 | `NetworkSecurity.kt`、`PinnedProxy.kt`、`GuardedHttpClient.kt`、`ProxyHeaders.kt`、`ServerIdentity.kt`、`LogService.kt`、`LogRedaction.kt`、`UpdateCheck.kt`、`Metrics.kt`、`UiPrefsStore.kt` |
| `product/app/src/main/kotlin/io/legado/data/` | 建表、迁移、连接池 + 各数据面 | `Database.kt` 装配点 + 18 个 `<领域>.kt`（同包扩展函数）+ `SourceRepository.kt` / `BookshelfRepository.kt` |
| `product/app/src/main/kotlin/io/legado/model/` | 纯请求 / 响应数据类型；按系统、书源、发现、阅读、书架、替换规则、备份分文件，同属 `io.legado.model` 包 | `SystemModels.kt`、`SourceModels.kt`、`DiscoveryModels.kt`、`ReadingModels.kt`、`BookshelfModels.kt`、`ReplaceRuleModels.kt`、`BackupModels.kt` |
| `product/web/src/` | 内置 UI | `main.tsx` · `app/`（`AppHeader.tsx`、`pages.tsx`）· `features/`（reader/bookshelf/explore/source-editor/settings/ai/rss）· `plugins/`（about/backup/changelog/reading-log/source-health）· `components/` · `lib/`（`api/`、`nav.ts`、`pageMeta.ts`、`offlineStorage.ts` 等）· `ui/`（设计内核：`color/` `motion/` `material/` `theme/`）· `i18n/` |

## 7.6 数据面与路由改名对照（2026-12-24）

**命名归因更正（2026-12-25 owner 澄清）**：`*Dao` 是 LegadoQ owner 自己的命名，不是官方 Legado 的命名；LegadoQ
不是官方、也不是参考实现。2026-12-24 的 `6f620482` 曾以“owner 否决 Dao 后缀”为由把 17 个 `*Dao.kt` 改为平实名，
该 owner 归因没有一手记录且已被 owner 否认。下表只记录当时的改名事实，不作为命名获认可的依据；是否恢复 `*Dao` 命名待 owner 决定。
历史文档（`docs/research/`、`docs/archive/`、`docs/engineering/audit/`、`docs/design/`、
`product/docs/restructure/`）保留改名当时的旧文件名，不作现状引用；按此表换算：

| 旧名（历史文档里会看到） | 现文件 |
|---|---|
| `data/SourcesDao.kt` → `BookSourceDao.kt` | `data/BookSources.kt` |
| `data/ShelfDao.kt` → `BookDao.kt` | `data/Bookshelf.kt`（分组部分 → `data/BookGroups.kt`） |
| `data/CacheDao.kt`（1008 行）→ `BookChapterDao.kt` | `data/BookTocCache.kt`（目录缓存 / 发布 / 章引用重映射） |
| `data/CacheDao.kt` 的正文与本地书部分 → `BookContentCacheDao.kt` | `data/BookContentCache.kt` |
| `data/RssDao.kt` → `RssSourceDao.kt` | `data/RssSources.kt` |
| `data/ReadingDao.kt` | `data/Reading.kt` |
| `data/CookieDao.kt` / `ReplaceRuleDao.kt` / `LogDao.kt` / `LoginDao.kt` | `data/Cookies.kt` / `ReplaceRules.kt` / `Logs.kt` / `SourceLoginState.kt` |
| `data/ScriptCacheDao.kt` / `SourceHealthDao.kt` / `SourceVersionDao.kt` / `SubscriptionDao.kt` | `data/ScriptCache.kt` / `SourceHealthResults.kt` / `SourceVersions.kt` / `Subscriptions.kt` |
| `data/ImportDao.kt` / `BookUrlImportDao.kt` / `LibraryRestoreDao.kt` | `data/BackupImport.kt` / `BookUrlImport.kt` / `LibraryRestore.kt` |
| 测试 `data/CacheDaoTocTest.kt` | `test/data/TocCacheTest.kt` |
| `http/ReadingRoutes.kt`（实为正文域） | `http/BookContentRoutes.kt`，函数 `bookContentRoutes` |
| `http/ReadersRoutes.kt`（进度 / 记录 / 笔记 / 本书检索） | `http/ReadingRoutes.kt`，函数 `readingRoutes` |
| `http/ShelfRoutes.kt` | `http/BookshelfRoutes.kt`，函数 `bookshelfRoutes` |
| 符号 `shelfBook` / `clampShelfProgress` / `forEachShelfEntry` / `SHELF_SELECT` / `ResultSet.toShelf` | `getBookshelfItem` / `clampBookshelfProgress` / `forEachBookshelfEntry` / `BOOKSHELF_SELECT` / `toBookshelfItem` |

| `rules/ScriptCache.kt` 的 `internal object ScriptCache` | `rules/CacheManager.kt` 的 `object CacheManager`（上游 `help/CacheManager.kt` 同名；`data/ScriptCache.kt` 是 `script_cache` 表的落盘，两者不再是同一个名字） |
| `data/SourceHealth.kt` | `data/SourceHealthResults.kt`（体检**结论表**；跑体检的服务仍是 `source/SourceHealth.kt`） |

重复规则收口（同日第三批，不只是改名）：

| 原先的重复实现 | 现在的单一来源 |
|---|---|
| `source/WebViewProxy.registrableDomain` 与 `rules/RuleUrlSupport.registrableDomainOf` 各写一遍 eTLD+1 折取（且已漂移：一处剥 `host:port`、一处不剥） | `RegistrableDomain.kt`（根包）的 `registrableDomain()`，两处委托；判据钉在 `RegistrableDomainTest` |
| `data/db/CookieUtil.kt` 与 `data/Cookies.kt` 各写一遍 Cookie 归桶与主机名提取正则 | 归桶唯一实现在 `data/db/CookieUtil.kt` 的 `cookieBucket()`（`Database.cookieBucket` 委托它），主机名正则共享根包 `HOST_IN_URL`；顺带断开 `data → source.WebViewProxy` 一条反向依赖 |
| `JsSandbox` 内私有 `parseCookieString`（第三份 Cookie 串解析） | **未收口**：`rules/` 不得 import `data/`，共享解析器要先定落点（根包或端口），属需裁决项 |

全部为**改名与拆文件**，函数语义、SQL、路径、`agent-api.json` 契约未动。

---

## 8. 接口分组

`/api/catalog` 当前返回 159 条，按 19 组分布（2026-12-20 工作树）：

| 分组 | 条数 | 分组 | 条数 |
|---|---:|---|---:|
| 内置浏览器 | 17 | 登录与凭据 | 15 |
| 书架 | 16 | 书源 | 13 |
| 系统 | 11 | 进度与笔记 | 11 |
| 净化规则 | 10 | 朗读 | 9 |
| 分章规则 | 7 | 阅读 | 7 |
| RSS | 7 | 备份 | 12 |
| 图片与媒体 | 6 | 书源订阅 | 5 |
| 发现页 | 3 | 离线缓存 | 5 |
| 搜索 | 2 | 目录 | 1 |
| 反馈 | 2 | | |

逐条路径与方法见 [`API-REFERENCE.md`](API-REFERENCE.md)。

---

## 详细架构（并入自原 ARCHITECTURE-DETAILED.md）

## 0. 系统定位

一台机器上跑的单进程本地阅读服务：**Kotlin/Ktor 后端 + 同源内置 Web UI**，数据落本地 SQLite 与文件系统，默认只监听 `127.0.0.1:1234`，无账号；可选 `LEGADO_ACCESS_TOKEN` 校验非回环 TCP 对端请求，见安全边界一节。

```
浏览器 / PWA / curl / AI 客户端
        │  HTTP + WebSocket（默认回环）
        ▼
┌──────────────────────────────────────────────────────────────┐
│ 单个 JVM 进程（Ktor Netty 3.4.3）                              │
│                                                              │
│  RequestBodyLimit（全局插件，声明长度超限 → 413）            │
│  SameOriginWriteGate（全局插件，拦跨站写）                    │
│  ─────────────────────────────────────────────────────────  │
│  Routes.kt 装配点 + 15 个域路由文件（156 端点 / 19 组）        │
│  ─────────────────────────────────────────────────────────  │
│  领域层：source · rules · content · localbook · cache ·       │
│          tts · subscription · backup · ops · reading         │
│  ─────────────────────────────────────────────────────────  │
│  ReadingRepository（阅读域收口）                              │
│  ─────────────────────────────────────────────────────────  │
│  data/*.kt（表级扩展函数） → Database（单写连接 + 读池）      │
└──────────────────────────────────────────────────────────────┘
        │                        │
        ▼                        ▼
  SQLite（WAL，代码建 21 张表）  文件：封面 / 本地书 / 日志 / 浏览器 profile
        │
        ▼ 出站（NetworkSecurity 闸门）
  书源站点 / RSS / TTS / 外部模型
```

---

## 1. 进程与启动序列

入口 `product/app/src/main/kotlin/io/legado/Application.kt` → `Application.legadoApplication(config)`。启动顺序是有依赖的，不能随便调：

| 步 | 动作 | 为什么是这个顺序 |
|---:|---|---|
| 1 | `ServerIdentity.init(host, port)` | 同源写门比对的是「服务自己是谁」，必须早于任何请求 |
| 2 | `LogService.initialize(dbPath)` | 日志要落库，先于数据库构造 |
| 3 | `DbSnapshot.applyPendingRestore(dbPath)` | 在打开数据库前消费一次性恢复标记，失败时保留原库与安全副本 |
| 4 | `AppContainer.create(config, feedbackService)` | 组合根统一创建 Database、规则引擎、缓存、订阅、TTS、浏览器登录与路由适配器 |
| 5 | 订阅 `ApplicationStopping` / `ApplicationStopped` | 调用 `AppContainer.close()`；关闭动作幂等，避免重复释放 |
| 6 | 订阅 `ApplicationStarted`，调用 `AppContainer.start()` | 端口就绪**不等**订阅同步 / 缓存续跑 / 封面回收，避免启动被外部网络拖住 |
| 7 | `install(ContentNegotiation / WebSockets / StatusPages)` | 序列化、WS、异常映射 |
| 8 | `install(RequestBodyLimit)` | 请求体声明长度闸，装在 StatusPages 之后（异常才被 413 handler 接走） |
| 9 | `install(SameOriginWriteGate)` | 全局写门，必须在 `routing {}` 之前 |
| 10 | `routing { get("/healthz"); apiRoutes(container) }` | 全部业务端点 |

**线程模型**：Ktor Netty 处理 HTTP；阻塞式 I/O（SQLite、文件、`java.net.http`）用 `withContext(Dispatchers.IO)` 切走；缓存任务用协程 + `Semaphore` 限并发；前端排版用 Web Worker（另一条线，见 §6）。

---

## 2. 分层与依赖规则

```
Route（http/*Routes.kt）
   │  只解析入参、调域方法、把结果包成 HTTP
   ▼
Repository（reading/ReadingRepository）
   │  业务组合；不拼 SQL
   ▼
数据面（data/*.kt，全是 Database 的扩展函数）
   │  表级 CRUD
   ▼
Database（data/Database.kt）
```

三条纪律（写在新代码里要遵守，也是 code review 的判据）：

1. **数据面只做表级操作**；跨表业务查询收口到 Repository。
2. **Route / Service 不直接拼 SQL**。
3. **依赖方向单向**：前端「内容 → 框架」（`settingsSections.ts` 是设置分区数据的权威源，页面反过来 import 它，不许反过来）。

`ReadingRepository` 目前覆盖：进度、阅读记录、笔记/划线/书签、本书检索、章节窗口。其余域（书源、订阅、缓存…）仍是 Route → 数据面直连，**尚未收口**（见 §12）。

### 2.1 域准入规则

什么算一个「域」、域与域之间怎么划界，靠下面五条判定。它们是**准入条件**，不是风格建议：

1. **一个域 = 一张路由文件 + 一组数据面文件 + （可选）一个 Repository**，装配入口固定为 `fun Route.xxxRoutes(deps)`。
2. **跨域复用必须有第二个消费方**。只有一处用到的东西留在原域，不许"为省一次 import"搬进公共包 —— 公共包一旦长成杂物间，就再也分不清谁能删。
3. **`AppContainer` 负责构造依赖与生命周期，`Routes.kt` 只挂载域入口**。新增域**不改中央签名**；若发现必须改，说明依赖没归位。
4. **依赖方向单向**：领域服务不反向依赖 `ai/`（它是扩展面，不是基础设施）；`reading/` 可被任何域引用，但它不引用其他域的数据面。插件系统已整体移除，不再有 `plugin/` 依赖面。
5. **一个域只有一个对外动词面**：HTTP 路由只做"入参 → 域方法 → 响应"，业务判断留在域内，别在路由里写 if-else 分支业务。

> 现状：规则 1 已成立（17 个域文件 + 装配点 `Routes.kt`，只挂载、不再内联端点）；AI 已移出当前构建，不再构成运行时依赖。

---

## 3. HTTP 层

### 3.1 装配点

`product/app/src/main/kotlin/io/legado/AppContainer.kt` 是唯一组合根：创建并持有基础设施、后台任务与路由适配器，并提供 `start()` / `close()` 生命周期。`http/Routes.kt` 的 `apiRoutes(container)` 只把容器里的依赖挂到各域入口，不再创建任何基础设施。

域路由在 `route("/api") { ... }` 内逐个挂：

```kotlin
systemRoutes · sourcesRoutes · searchRoutes · subscriptionsRoutes · backupRoutes
rssRoutes · bookContentRoutes · replaceRulesRoutes · bookshelfRoutes · tocRulesRoutes
mediaRoutes · readingRoutes · ttsRoutes · feedbackRoutes
```

17 个域文件：`BackupRoutes` `BackupSourceVersionRoutes` `BackupWebDavRoutes` `BookContentRoutes`（正文 / 目录 / 详情 / 段评）`BookUrlImportRoutes` `FeedbackRoutes` `MediaRoutes` `PrefsRoutes` `ReadingRoutes`（进度 / 阅读记录 / 笔记书签 / 本书检索）`ReplaceRulesRoutes` `RssRoutes` `SearchRoutes` `BookshelfRoutes` `SourcesRoutes` `SubscriptionsRoutes` `SystemRoutes` `TocRulesRoutes` `TtsRoutes`。

### 3.2 一次请求的生命周期

```
Ktor Call
  → SameOriginWriteGate.onCall：写方法？有 Origin？同源？→ 否则 403 cross_origin
  → 路由匹配
  → requireSameOriginWrite()（历史遗留的二次检查，见 §8.1）
  → 解析入参（kotlinx.serialization）
  → 调数据面 / Repository / 领域服务
  → respond(...) 或 respondCatching { ... }
  → StatusPages 兜底：BadRequest / ContentTransformation / Serialization → 400，其余 Throwable → 500
```

**错误语义约定**（前端按状态码分支，不能混）：

| 状态 | 语义 | 例子 |
|---|---|---|
| 400 | 客户端可修：字段缺失、地址非法、被出站闸门拒绝 | `invalid_request`、`invalid_process` |
| 403 | 跨站写被拒 | `cross_origin` |
| 404 | 资源不存在 | `not_found` |
| 409 | 前置条件不满足（书源版本冲突、反馈未配置、进度乐观锁/章引用冲突、目录刷新竞争） | `version_conflict`、`feedback_not_configured`、`progress_conflict`、`progress_chapter_missing`/`progress_chapter_ambiguous`、`toc_refresh_conflict` |
| 502 | 上游到不了 / 规则执行失败 | `upstream_unreachable`、`source_execution_failed` |

`respondCatching` 专门把 `RuleExecutionException` 映射成 502，避免书源规则异常被当成服务端 bug。

### 3.3 端点契约与门禁

- 契约文件：`product/app/src/main/resources/agent-api.json`（159 条 / 19 组）。
- `web/test/ApiCatalog.test.ts` 双向核对：源码里多一条 / 目录里少一条都红。
- `npm run docs:api-check` 校验 `docs/API-REFERENCE.md` 与契约一致。
- ⚠️ 目录是**扫源码文本**得出的，不是运行时路由表 —— 曾经因此漏过「路由写进别的 handler 里、启动后 404」的缺陷。现在有 `RouteCatalogTest` 真起服务打一发的判据兜底。

---

## 4. 领域层

| 域 | 关键实现 | 职责 |
|---|---|---|
| `source/` | `SourceRecord`、`ExternalBrowserLogin`、`SourceDebugger`、`WebViewProxy` | 书源模型、真浏览器登录（独立持久 profile）、规则调试、内置浏览器代理 |
| `rules/` | `RuleSplit` → `RuleValue` → `RuleRunner`、`JsSandbox`、`RequestFailure.kt` | 目录/正文/搜索规则求值；JS 沙箱；统一出站前过 SSRF 闸门；请求级失败归因 8 类枚举（各带可重试位，`RuleHttp` 七个落点，2026-12-23） |
| `content/` | `ContentProcessor` | 正文净化、标题处理、脏 JSON 兜底 |
| `localbook/` | `LocalBookParser`、`TxtTocRule` | TXT 分章（全角空格规则）、EPUB 解压（带体积闸门） |
| `cache/` | `BookCacheService`、`CoverCache` | 整书缓存（协程 + 信号量 + 断点续传）、封面落盘 |
| `tts/` | `EdgeTtsService`、`TtsSessionService` | Edge TTS 合成、会话流、自定义 TTS（逐跳复查重定向，跨源跳转丢弃自定义头，跳转方法按 RFC 9110 归一） |
| `subscription/` | `SubscriptionService` | 书源订阅、RSS 拉取 |
| `backup/` | `BackupStore`、`BackupSourceVersions` | 备份包导入导出、只读预览与按模块确认、无归宿条目的保留区、冲突书源历史版本预览与显式启用 |
| `ops/` | `LogService`、`LogRedaction`、`UpdateCheck` | 结构化日志落库（出口统一脱敏）、更新检查 |
| `feedback/` | `FeedbackService`、`FeedbackRelay` | Supabase 匿名反馈中转；服务端持有 anon key，前端不接触 |
| `reading/` | `ReadingRepository` | 阅读域收口：进度、阅读记录、笔记/划线/书签、本书检索、章节窗口；进度写入一律走 `saveProgressChecked` 门禁（旧无条件 `saveProgress` 转发路径 2026-12-23 收敛） |
| `port/` | `PortBundle`、`StorePorts` | 规则内核需要的窄接口，`rules/` 只依赖它而不依赖 `data/` |

备份沿用 `POST /api/backup/import`：`preview=true` 将 ZIP / 裸 JSON 准备为内存模型，返回包内模块、数量及书架/进度差异预测。`data/LibraryRestore.kt` 共用规划与执行判据：读连接只读快照预测，写事务最前验证文件、策略和相关本机行的指纹；失效返回 409，其他域也不写。确认重新上传同一文件，以 multipart `sections` JSON 数组选择模块，并带 `libraryPolicy` 与 `previewToken`。新界面默认保留本机元数据、只采用明确且严格较新的进度；可显式覆盖或不恢复进度。删除墓碑与已有书本机分组始终保留。同键重复书取最后一条，明确携带的首章 0 可恢复。修改策略或密码后重新预览；凭据默认不选。同时省略策略和凭证维持旧客户端语义。其他模块数量不预测数据库冲突；数据库域共用事务，书源冲突证据在最终提交前强制写入、失败回滚数据库，普通个性化文件仍在提交后保存；不构成库与文件的跨存储原子事务。

`GET /api/backup/export` 默认除六个原生域外写根级 `legadoq-manifest.json`（导出器身份 / 导出时库 schema / 各模块条目与条数，2026-12-23；导入侧认识则预览给版本声明提示，不认识则当普通条目忽略，老客户端兼容）。显式 `domain=recovery` 由 `backup/BackupMigration.kt` 另带 `kept/` 下的全部已留档文件和 `legadoq-migration.json` 清单，校验后暂存 ZIP 再发送；响应流结束时清理临时文件。导入在写入前校验精确路径、清单、实际大小、留档哈希和源证据冲突索引；根原生域与历史留档分开读取，不自动激活历史书源或套用设置。这不是完整数据库、Android 备份或同一时刻的全域一致快照；容量和恢复边界见 `product/docs/import-conflict-policy.md`。

书源冲突留档由 `backup/BackupSourceVersions.kt` 与 `data/SourceVersions.kt` 承接，提供三个同源 POST：`/api/backup/source-versions/list` 按标准化 ID 分组分页列出版本，`/api/backup/source-versions/preview` 只读预测全部关联书籍、缓存与可选别名关联，`/api/backup/source-versions/activate` 在确认后启用。规则按同一标准化 ID **全局替换**，并非只对勾选书籍生效；保留当前启停、排序、缓存、登录与脚本状态，旧缓存不自动联网重抓；旧规则的体检结论与健康分档会清除。别名关联默认不选，仅接受留档证明的原始别名与精确书籍 URL；显式选择后保全迁移书架、阅读进度、笔记、阅读记录及缓存，目标已有冲突记录时拒绝，不做覆盖合并或整源登录状态迁移。

版本预览令牌绑定留档、所选规则、关联选择及相关本机记录；确认时在写锁内重新计算，源、书架、进度或相关关联记录变化以及旧请求重放返回 409，要求重新预览。缓存任务通过 job gate 与版本启用互斥，并在写入前复查相关书源的活动缓存状态。启用前强制创建并校验完整数据库快照，失败不改库；规则与显式关联共用事务。恢复需到「启动快照（回滚点）」选择返回的快照并排定恢复，重启后执行整库回滚，其后新增改动也会回退，不是单书撤销。

手动 WebDAV 由 `http/BackupWebDavRoutes.kt` 装配三个同源 POST，`backup/BackupWebDav.kt` 复用 guarded/pinned 客户端，仅访问公网 HTTPS 且不跟随重定向。上传采用唯一名及不覆盖条件，GET 回读核对大小与 SHA-256 后才报告成功；拉取验证后仅进入既有预览确认流程。凭据不持久化，ZIP 上限 64 MiB，目录 XML 限读并禁用外部实体，正文停滞另有流关闭截止。当前没有 NAS 私网例外、自动恢复或双向同步协议；受控 HTTP 与浏览器模拟验收边界见 facts.md §25。

---

## 5. 数据层

### 5.1 连接模型（`data/Database.kt`）

```kotlin
SQLiteConfig: WAL · synchronous=NORMAL · busy_timeout=10000 · foreign_keys=on

write(block)  = writeLock.withLock { block(writeConnection) }     // 全局单写
connect(block) = readPool.poll() ?: newConnection                 // 读池，上限 AppConfig.dbPoolSize
                 ├ 成功：归还池
                 └ SQLException：丢弃连接，换新连接重试一次（WAL 下偶发 SQLITE_BUSY/句柄失效）
close()       = 关写连接 + 清空池 + 关掉所有曾创建的连接（Windows 下文件句柄残留会让临时库删不掉）
```

**为什么单写**：SQLite 同一时刻只允许一个写者；本项目有「流式搜索（长读）+ 阅读进度写入（频繁写）+ 缓存任务（批量写）」三条并发路径，放开多写必然撞 `SQLITE_BUSY`。用一个 `ReentrantLock` 把写串行化，配合 `busy_timeout` 兜住跨进程/其它连接的瞬时竞争。

### 5.2 21 张表（按用途分组）

| 组 | 表 |
|---|---|
| 书源 | `source`（payload 存整份 JSON）、`source_login_state`、`cookie`、`source_health`（体检结论，搜索按它排序） |
| 书架与阅读 | `book_shelf`（含 `toc_rule`、`group_id`）、`book_shelf_tombstone`（用户删过这本书，备份导入据此不复活）、`book_group`、`reading_progress`、`reading_log`、`book_note` |
| 内容缓存 | `book_content_cache`（正文，含 `chapter_index`）、`book_content_process`（AI 覆盖正文）、`book_cache_status`（缓存状态机）、`book_toc_cache`（目录 JSON）、`cover_cache` |
| 规则 | `replace_rule`、`script_cache` |
| 订阅 | `source_subscription`、`rss_source` |
| 运维 | `log_entry`、`app_meta` |

**迁移策略**：库版本号存在 `pragma user_version`，由 `data/SchemaVersion.kt` 统一管理。启动顺序固定为「`Schema.createTables`（幂等建表）→ 迁移前快照 → `SchemaVersion.migrate`（一笔事务）」。版本 0 是「建表 + 历史补列跑完之前的形状」，现有库与全新库都从 0 出发：基线迁移（v0 → v1）把历史上散落的六段补列（`migrateReadingProgress` / `migrateBookshelf` / `migrateSourceTable` / `migrateLegacyCookieJars` / `migrateBookNote` / `migrateBookContentCache`）各跑一遍，跑完把版本回填成 1。之后每加一步迁移就把 `SchemaVersion.TARGET` 加一并注册 `版本号 to 动作`，**迁移动作与版本号同事务落盘**：任一步抛错整步回滚、版本不变、启动失败（不允许带病运行）。库版本高于程序支持的版本时直接拒绝启动（防程序降级后按旧代码解释新库）。增量原则不变：老库只加列、不改列、不删表（除已废弃的 `app_user` / `session`）；需要回填的迁移（如 `chapter_index`）在同一事务内按目录 JSON 回填一次。判据见 `data/SchemaVersionTest.kt`（全新库 / 已最新 / 逐级升级 / 中途失败可重试 / 万级数据 / 版本超前拒启）。

**缓存状态机**（`book_cache_status.state`）：`idle` → 缓存中 → `ready` / `failed`；`cached_chapters` / `total_chapters` 驱动界面进度条。

---

## 6. 阅读域（核心）

### 6.1 逻辑位置模型

页码不是事实，**字符位置才是**：

| 表 | 字段 | 含义 |
|---|---|---|
| `reading_progress` | `chapter_url` `chapter_index` `char_offset` `paragraph_anchor` `position_version` `position_checksum` `scroll_position` | 读到哪：章节 + 章内字符偏移 + 段落锚点 + 编码版本 + 保存时的内容校验值 |
| `book_note` | 同上位置字段 + `start_offset` `end_offset` `excerpt` `bookmark` | 划线/笔记/书签绑在**文本**上，不绑页码或像素 |

`position_checksum` 是「内容漂移检测」：正文变了，偏移可能失效，前端据此决定要不要重新定位。

### 6.2 章节窗口

`ReadingRepository.chapterWindow(sourceId, bookUrl, chapterIndex, before = 1, after = 1) → List<ChapterWindowEntry>`

- 按**章号区间**切（`chapter.index in from..to`），不按目录数组下标 —— 目录里有卷分组行，两者共用 index。
- 区间天然夹在两端，第一章要「前一章」不会绕回书尾。
- `cached` 取 `book_content_cache`，是「能不能离线读」的唯一判据。
- `anchor` 恒为 `null`：`paragraphAnchor` 前端只透传、从不生成，后端不发明编码；等 P3 锚点格式定下来再接。
- 无目录缓存返回空列表，不编假章节。

前端侧的窗口是另一件事：`ReaderScreen` 用 `flowHead + 当前章 + flowTail` 组 DOM 段，`readerFlow.ts` 的 `PageSpan[]` 记录每段占几页，`sectionAtPage` / `pageWindowShift` 把全局页码映射回具体章。

### 6.3 分页引擎（前端，自研）

**分页事实只有一份：浏览器排版 + DOM 量栏。** 正文由 CSS 分栏（`.reader-paginated-*`，`column-fill: auto`）铺满多栏，`usePaginationMeasurement.ts` 读一次 DOM 得出「每章占几栏、起始栏号」，再折算成页。

```
窗口 3 章挂进 .reader-page-chapter
   ▼
第 1 遍：Range.getClientRects() 数每章栏数（左缘按 stride 分桶，吃掉首行缩进的双左缘）
第 2 遍：再量每章起始栏（对齐闸门按量出来的值判，不按算术）
   ▼
pageSpans（章节 → 页区间） + pageFillers（双栏奇偶垫白）→ pageCount
```

- 不另造排版模型：字体、字号、字距、`text-indent`、图片高度都交给浏览器，量出来的就是屏幕上真实的页。
- 位置恢复用**语义位置**（章节 + 字符偏移 + 内容 checksum），不靠页码缓存 —— 改字号/字体后先按偏移找回所在段，再落到对应栏。
- 成本只在换章 / 改排版 / 窗口尺寸变化时付一次：本机真实库 715 章实测，3 章窗口中位 1.6 ms、p99 4.6 ms，极端三章巨章 18 ms（数据见 `docs/research/研究-typeset分页簇去留-2026-11-15.md`）。

### 6.4 一条开书链路

```
书架点击
  → GET /api/books/details        （详情：书名/作者/封面/简介）
  → GET /api/books/toc            （目录，落 book_toc_cache）
  → GET /api/reading-progress     （逻辑位置：章 + 字符偏移）
  → GET /api/books/content?chapterUrl=…   （正文；命中 book_content_cache 直接回，
                                            否则走书源规则抓取并顺手写缓存）
  → 前端挂 CSS 分栏 + DOM 量栏（`usePaginationMeasurement`）
  → 渲染当前章 + 前后各一章窗口
  → 阅读中滚动/翻页 → 更新 pageIndex → 节流上报 PUT /api/reading-progress（逻辑位置；If-Match=上次返回的 positionEpoch 做乐观锁）
```

### 6.5 本书检索

`searchBookContent(sourceId, bookUrl, query)` 只在 `book_content_cache` 里按 `LIKE`（转义 `%`/`_`）查**已缓存章节**，返回 `BookSearchHit(chapterUrl, chapterIndex, title, snippet)`。没缓存的章节搜不到，调用方要提示「仅检索已缓存章节」。

---

### 6.6 设计内核（`web/src/ui/`，2026-11-12）

配色、动效与材质原先只存在于 `styles.css`（6,600 行）里的字面值。`ui/` 把它们提成**可计算、
可测试、可替换**的一层，与 `lib/` `components/` 同属 shared：

| 组 | 文件 | 职责 |
|---|---|---|
| `color/` | `scheme.ts` `legacy.ts` `seed.ts` `seed.dom.ts` | seed → 38 个 M3 角色（`@material/material-color-utilities`，tonalSpot）；角色 → **现有 16 个皮肤令牌**（`--canvas`…`--shadow`）；封面像素 → seed（量化 + 过滤灰阶） |
| `motion/` | `spring.ts` | 五档弹簧解析解（k/ζ/m）→ CSS `linear()` 采样；同一套函数喂 CSS 与 JS，避免两套曲线 |
| `material/` | `glass.ts` `glass.css` | Liquid Glass 参数化：两层 blur + 混色 + 轮廓光；无 `backdrop-filter` 与「减少透明度」都降级成不透明面 |
| `theme/` | `store.ts` `apply.ts` | 状态（external store，照 `brandStore` 形状）与 DOM 落地：一个 `<style id="legado-dynamic-theme">` 幂等改写 |

**三条硬规则**：

1. **不新增第 17 个令牌**。颜色只翻译回旧 16 个，`styles.css` 一行不用改就能跟着封面换色 ——
   否则 6,600 行里的每个 `var(--accent)` 都要一次性改，风险与收益不成比例。
2. **覆盖层选择器写死 `html.theme-dynamic`（0,1,1）**，不是 `.theme-dynamic`（0,1,0）。
   后者与内置七套 `.theme-*` 平手，胜负取决于样式表先后 —— 而用户自定义皮肤是运行时追加的，
   同一份代码会在「先开阅读器」与「先改皮肤」两种顺序下配出不同颜色。
3. **`ui/**` 不许 import `features/` `components/` `app/` `plugins/` `lib/`**。地基一旦依赖业务，
   就无法单独替换或删除。判据：`DesignKernelTheme.test.ts`（门面导出 / 状态机 / 分层 / DOM 缺席时静默）。

浏览器 API 只允许出现在 `seed.dom.ts` 与 `apply.ts`；其余全是纯函数，裸 node 里能跑。

---

## 7. AI 网关（已归档）

AI 网关、`/api/agent/*` 路由与前端 AI 面板已于 2026-11-17 移出构建，并于 2026-12-21 从仓库当前树归档到仓外。
当前架构不包含 AI 子系统；处置依据见
[`experimental-ai-retirement-2026-12-21.md`](archive/experimental-ai-retirement-2026-12-21.md)。

---

## 8. 安全模型

### 8.1 同源写门（`http/Guard.kt`）

**全局 Ktor 插件** `SameOriginWriteGate`，在 `onCall` 里拦所有非安全方法：

```
GET/HEAD/OPTIONS → 放行
当前注册路由的只读 POST 白名单（替换规则预览）→ 放行
自己管来源策略的路由（/api/sources/{id}/login-cookie）→ 放行，交给路由自己判
无 Origin → 放行（curl / 脚本 / 非浏览器客户端）
Origin 指向服务自己（按 ServerIdentity，不按 Host 头）→ 放行
否则 → 403 cross_origin + 留痕日志
```

为什么按 `ServerIdentity` 而不是 `Host`：DNS 重绑定场景下 `Origin` 与 `Host` 会同时变成攻击域名，互比必然相等。

> 历史遗留：部分路由里仍留着 `requireSameOriginWrite()` 的二次检查。它是幂等的、无害，但已经不是防线本身 —— 新路由**不需要**再调它。

### 8.2 可选访问令牌（`http/AccessTokenGate.kt`）

`LEGADO_ACCESS_TOKEN` 未设时是空操作，保持本机历史行为；设置后，来源不是回环的请求必须带 `Authorization: Bearer <token>` 或 `?token=<token>`。令牌只从环境变量读取，不落盘、不进日志；比较用常量时间。回环请求仍由同源写门保护，不要求浏览器携带令牌。

### 8.3 出站 SSRF 闸门（`ops/NetworkSecurity.kt`）

受控出站经 `ops/PinnedProxy.kt` 回环代理：解析一次 → 校验 → 连接同一个已校验地址（连接级 IP 固定，关闭 DNS 重绑定 TOCTOU 窗口，P0-2）。`resolveAndValidateSafeHttpTarget(uri)`：协议必须是 http(s) → 解析域名（带 5 分钟 DNS 缓存）→ 逐个 IP 判：

- JDK 内建：anyLocal / loopback / linkLocal / siteLocal / `169.254.169.254`
- 补洞：`0/8`、`100.64/10`（CGNAT）、`198.18/15`、`224/4` 组播、`240/4` 保留、IPv6 `fc00::/7` ULA、`ff00::/8`、`2001:db8::/32`

CONNECT 从读请求头到隧道转发持续使用同一缓冲输入流，保留读头时预读的二进制首包；2026-11-28 新增本机同次写入回归，修复前超时。代理 `close()` 的活跃连接回收与完整取消退出仍待独立验证，见 facts.md §29。

异常分两类：`BlockedAddressException`（客户端可修 → 4xx）与 `UnreachableTargetException`（网络/上游问题 → 502）。

**调用点**：书源抓取、封面、媒体代理、订阅、AI 外呼、登录页走 `NetworkSecurity`；自定义 TTS 走 `ops/CustomTtsClient.kt`（独立签发点：**有意**放行本机/RFC1918/ULA，但逐跳拦截 `169.254/16`、`fe80::/10`、CGNAT、组播/保留段）。跨站风险由写门兜住。

自定义 TTS 的附加请求头按跳转同源判定：**scheme / host / 端口任一变化即视为跨源，重建请求时不再重放用户配置的头**（`Authorization`、`Cookie`、`X-Api-Key` 等通常就是第三方服务的 key），避免上游用一个 302 把凭据带到用户没配置过的主机；同源跳转（含默认端口归一化）照常保留。跟跳方法同时按 RFC 9110 §15.4 归一：`303` 一律 GET，`301`/`302` 把 POST 降为 GET（不带 body），`307`/`308` 原样保留方法与 body——否则上游 302/303 到静态文件或 CDN 时会被 405 或重复合成。

### 8.4 边界与开关

- 默认只绑回环；非回环绑定必须 `LEGADO_ALLOW_EXTERNAL_BIND=1` 显式放行（启动闸门 `requireLoopbackBind`），否则拒绝启动。
- 插件系统已于 2026-10-26 整体移除：没有 `plugin/` 包、没有 jar 扫描开关。AI 代码已归档，当前构建不注册。

---

## 9. 并发与性能

| 场景 | 机制 |
|---|---|
| 数据库写 | 全局单写锁（`ReentrantLock`）+ WAL + `busy_timeout=10s` |
| 数据库读 | 连接池（`ConcurrentLinkedQueue`，上限可配）；`SQLException` 换连接重试一次 |
| 整书缓存 | 协程 + `Semaphore(CACHE_CONCURRENCY)` 限并发，分批 + 批间节流，断点续传（跳过已缓存 URL） |
| 书源体检 | 有界并发，逐跳 `isCancelled` 检查，支持 AbortSignal 取消 |
| 搜索 | 流式（WebSocket `/api/search/stream`）、有界并发和单源超时包装，按健康/权重/耗时排序；POST/WS 共用整批预算，WS 截止返回部分结果与明确提示；取消中断等待并关闭规则 HTTP 响应体，第三方代码仍受其可中断能力限制 |
| 前端排版 | Web Worker 计算 + IndexedDB 缓存，主线程不阻塞 |
| 日志 | 按 5000 行滚动淘汰，避免无限膨胀 |
| 数据库文件 | 启动按 freelist 比例（>25%）决定是否 `VACUUM`，压完 `pragma optimize` |

---

## 10. 构建与发布

- **构建**：Gradle（Kotlin JVM）。依赖版本统一在 `gradle/libs.versions.toml`（Version Catalog）；`product/app/build.gradle` 是**版本真源**，`jar` task 写 manifest（`Implementation-Version`），发行版 `/healthz` 才报得出真实版本（开发态 `gradlew :app:run` 跑 classes 目录，显示 `dev` 属正常）。
- **前端**：Vite 构建产物打进 jar 的静态资源；`StaticWeb.kt` 提供 SPA 壳。
- **脚本**：`product/scripts/tasks.mjs`（build/test 编排）、`gen-api-reference.mjs`（文档生成与校验）、`changelog.mjs`（提交后自动起草日志）、`version-check.mjs`（版本单一来源）、`install-hooks.mjs`（装 git 钩子）。
- **门禁**：`ci.yml`（后端测试 / 前端类型检查与构建 / 版本一致性）、`version-gate.yml`（PR 要求代码变更带 CHANGELOG 或版本；Tag 与版本一致）、`contract.yml`。
- **发布**：`build-jar.yml`（⚠️ 目前在 master 每次非 PR push 都会发 Release，属已知缺口）、Dockerfile。
- **版本治理**：`CHANGELOG.md` 每个版本一条，小节顺序固定「新增 → 变更 → 修复 → 移除」；同名小节全文件唯一；判据在 `web/test/Changelog.test.ts`。

---

## 11. 测试策略

| 层 | 位置 | 做法 |
|---|---|---|
| 纯函数单测 | `product/app/src/test/kotlin` | 规则解析、版本比较、Cookie 解析、逻辑位置 |
| 数据面 / Repository | 同上 | 临时 SQLite 文件当库，真建表真读写 |
| HTTP 层 | 同上 | `testApplication { application { legadoApplication(config) } }`，真起服务断言**状态码 + 文案** |
| 前端单测 | `product/web/test` | `node:test` + tsx，纯函数与组件行为 |
| 真浏览器门禁 | `product/tools/verify/*.mjs` | 阅读排版、笔记、备份、缓存、书源链路等端到端 |

**一条被反复使用的纪律：反向对照**。写判据时要问「把被测实现改坏，这条会红吗」——例如「把搜索改成只搜标题必须被逮住」「撤掉路由修复必须报 404」。没有反向验证过的判据不算数。

历史快照（2026-11-12）：后端 **1,103** 项、Web **1,126** 项，全绿。2026-11-13 模型拆分后的后端实跑为 **1,165 项全绿（152 个 suite）**，Web **1,157 项全绿（146 个文件）**，`tsc -b` 通过；详见 `docs/STATUS.md`。

---

## 12. 扩展点清单（新增东西往哪放）

| 要做的事 | 落点 | 必须同步 |
|---|---|---|
| 新端点 | `http/<域>Routes.kt` + `Routes.kt` 挂载 | `agent-api.json`、`ApiCatalog.test.ts` 计数、`docs/API-REFERENCE.md` |
| 新表/新列 | `data/Database.kt` 建表 + `migrate*` | 老库迁移必须只加不改 |
| 新业务查询 | `data/*.kt`（表级）→ `reading/ReadingRepository`（组合） | 不许 Route 拼 SQL |
| 新设置项 | `web/src/features/settings/settingsSections.ts` | `SettingsSections.test.ts`（动作数从 actions 派生，不写死） |
| 新前端页面 | `web/src/features/<域>/` + `app/pages.tsx` | 路由与导航：`lib/nav.ts` + `app/pages.tsx` |
| 新颜色 / 新主题来源 | `web/src/ui/color/` + `web/src/ui/theme/apply.ts` | 输出**只喂现有 16 个皮肤令牌**（`--canvas`…`--shadow`），不新增第 17 个；`ui/index.ts` 门面同步 |
| 新动效曲线 | `web/src/ui/motion/spring.ts` 的 `SPRINGS` | `styles.css` 末尾那份 `--spring-*` 兜底要同名同步；`DesignMotionSpring.test.ts` 钉住 |
| 新玻璃/材质 | `web/src/ui/material/glass.css`（参数走 `--lg-*`） | 每个 `var()` 必须带回落；`@supports` 与 `prefers-reduced-transparency` 两条降级不许删 |

---

## 13. 已知架构缺口

> 状态按**代码现状**写，不按计划写。版本号一律不写在这里 —— 版本只有一个真源
>（`product/app/build.gradle`），对外以 `/api/catalog` 为准；写在散文里的数字必然滞后。

| # | 缺口 | 状态 |
|---|---|---|
| 1 | 收口只做了书架与书源两域 | **部分完成**：`BookshelfRepository` / `SourceRepository` 已承接两域的清单、增删改、分组、批量、换源与体检；订阅与缓存在 0.2.36 核查后判定**不值得**再包一层 —— 业务已在 `SubscriptionService` 与 `BookshelfRepository` 里，再包就是纯转发 |
| 2 | `/api/catalog` 与运行时注册不绑定 | **未解**：静态 JSON + 源码扫描，模块漏挂载不会红 |
| 3 | 无统一出站客户端层 | **已撤销（0.2.36 删除）**：`http/HttpClients.kt` 是零调用方的薄封装，却写着「所有外部请求必须经过这里」。真正在用的是 `http/NetworkSecurity`，各调用点直接建客户端、闸门在解析期生效。要真做统一层，得先有「业务代码不许出现裸 `newHttpClient`」的判据，而不是先写一个没人用的类 |
| 4 | 可观测性薄 | **进行中**：Metrics 已暴露到 `/api/diagnostics`，持续增强 |
| 5 | `0.0.0.0` 未在代码层禁止 | **已解**：启动期 `requireLoopbackBind()` 拒绝非回环绑定 |
| 6 | 发布链路 | **未解**：`build-jar.yml` 触发面过宽、未签名、无 Secrets 注入 |
| 7 | 前端阅读器单文件过大 | **部分完成**：`ReaderBody` / `ReaderChrome` / `ReaderOverlays`、6 个 `useReader*` hook 与纯函数目录已拆出；`ReaderScreen.tsx` 仍有 **2,346 行**，剩下跨模块状态编排与交互接线 |
| 8 | 用户侧仍依赖 Node | **已解决**：`npm start` → `start.mjs` 负责端口/数据目录/开浏览器；`DesktopLauncher.kt` + jpackage + jlink 出免 Java 的 Windows 便携包（`product/scripts/package-desktop.mjs`，CI 的 `desktop` job 负责打包）。剩余缺口是安装器/自动更新/卸载，见 `product/docs/deploy.md` |
| 9 | 备份导出侧无格式 manifest | **2026-12-23 收口（已提交）**：全量导出写根级 `legadoq-manifest.json`（导出器身份 / 库 `pragma user_version` / 各模块"语义键 → 条目 + 条数"），导入侧解析后预览给版本声明告警，识别失败不阻断（老客户端兼容）；证据 `BackupMigrationTest` / `BackupExportRoundTripTest` 160 项 0 失败，设计见 `docs/research/设计-备份导出manifest-2026-12-23.md` |
| 10 | 请求级失败归因无模型 | **2026-12-23 收口（已提交）**：`rules/RequestFailure.kt` 8 类归因枚举（各带可重试位）+ 线程级 tracker，`RuleHttp` 七个落点；`RuleRequestFailureTest` 8 项（无网络注入）0 失败；`LOGIN_REQUIRED`/`SITE_CHANGED` 枚举位已就位、识别面待补 |
| 11 | 进度写入旧路径残留 | **2026-12-23 收口（已提交）**：`ReadingRepository` 不再转发无条件 `saveProgress`，唯一生产调用点走 `saveProgressChecked(expectedEpoch=null, mode="off")`（语义等价）；表级扩展函数保留供 `mode=off` 与测试数据准备，审计见 `docs/research/审计-缺口D-saveProgress旧路径清点-2026-12-23.md` |

> 关于 #3 和 #7 的说明：这两项曾被记为「已完成」，但对照代码不成立 ——
> `HttpClients` 零调用方（0.2.36 已删，不再假装有这一层）；`ReaderScreen` 的拆分版本引用了
> 不存在的 `ReaderSettings`/`Chapter` 字段（54 处类型错误），已回退到可编译的实现。
> **「写了文件」不等于「做完了」**，判据分别是「调用方真的在用」和「`tsc` 通过且行为不变」。

---

## 模块边界（并入自原 product/docs/architecture.md）

没有账号、密码、登录页、会话。**绑定地址就是身份**：默认只监听回环，所以手机连不上是设计如此；
把 `LEGADO_HOST` 改成 `0.0.0.0` 等于把整个库交给局域网，此时写操作只剩同源闸门挡着
（它防的是"随便一个网页驱动你的浏览器改你的库"，不防同网段设备直连）。

## 2. 服务端模块

| 层 | 文件 | 负责什么 | 边界 |
| :--- | :--- | :--- | :--- |
| 入口与装配 | `Application.kt`、`ServerConfig.kt`、`DesktopLauncher.kt` | Ktor 特性装配、路由注册、启动后台任务 | 端口就绪**不等**订阅同步 / 缓存续跑 / 封面回收，它们挂在 `ApplicationStarted` 之后 |
| 路由 | `http/Routes.kt` 装配点 + `http/<域>Routes.kt`（17 个域文件，0.8.2 起拆出） | 全部 `/api/*` 与 WebSocket | 装配点只构造依赖并逐个挂载；`SystemRoutes` 也已是独立文件；响应体一律 `@Serializable data class`；`Map<String, Any>` 在 Ktor 这边直接 500 |
| 数据 | `data/Database.kt` 领域门面 + `data/<领域>.kt`（18 个）+ `:core:data/DatabaseEngine.kt` | 核心模块负责连接池、单写事务、建表、快照与碎片回收；`app` 负责业务数据面、版本迁移和端口适配 | `initialize {}` 是迁移注入 seam，核心模块不得 import 宿主包。源清单在库层缓存，写路径统一失效；数据面写成同包扩展函数，调用点 `database.foo()` 不变 |
| 规则引擎 | `rules/RuleSplit.kt`、`rules/RuleValue.kt`、`rules/RuleRunner.kt`、`rules/JsSandbox.kt` | 把 Legado 的取值语法求值成值 | 沙箱**不开真实 Java 反射**：`JavaImporter` 是安全空替身；`{{}}` 模板展开后早退，不再被当选择器二次求值 |
| 内容管道 | `content/ContentProcessor.kt`、`content/LooseJson.kt` | 正文净化、脏 JSON 兜底 | 净化在落库**之前**执行，离线缓存与朗读因此自动拿到干净文本 |
| 缓存 | `cache/BookCacheService.kt`、`cache/CoverCache.kt`、`book_*_cache` 表 | 整书离线、封面代理与落盘 | 封面边读边限大小、落盘原子化；正文缓存有 SQLite 层，改章节逻辑时别读已缓存的那一章 |
| 朗读 | `tts/EdgeTtsService.kt`、`tts/TtsSessionService.kt` | Edge-TTS 合成与会话级连续流 | 音频流是 `MutableSharedFlow` 广播，不是单消费者 Channel；一条连接断开不销毁全局会话 |
| 非文本与本地书 | `localbook/LocalBookParser.kt`、`localbook/TxtTocRule.kt` | TXT / EPUB 解析入库、分章规则表与打分 | 本地书走虚拟书源 `loc_book` + `local://<id>`，与网络书同一套表，不另开接口；解压有上限 |
| 备份 | `backup/BackupImporter.kt`、`backup/LegacyBackup.kt` | 手机备份包按需流式读取 | 纯内存流式，不落盘；没有原生归宿的个性化条目原样收下（`KEEP_NAMES`），不整包拒收 |
| 体检与登录 | `source/SourceHealth.kt`、`source/WebViewProxy.kt`、`source/ExternalBrowserLogin.kt`、`source/SourceDebugger.kt` | 分档体检、内置浏览器代理、凭据回捞 | 体检**在读到 searchUrl 为空时就定档**，一次请求都不发 |
| 守护与日志 | `http/Guard.kt`、`http/BodyLimit.kt`、`ops/LogService.kt`、`ops/LogRedaction.kt`、`ops/UpdateCheck.kt` | 同源闸门、请求体两道闸（声明 + 流式）、日志落库（凭据在出口擦除）、检查更新 | 闸门比的是 `ServerIdentity`（绑定 host/port/回环/私有 IP 字面量），不是 Origin 与 Host 互比 |

## 3. 数据模型

库文件默认 `$LEGADO_DATA_DIR/legado.sqlite`（WAL，所以同级还有 `-wal` / `-shm`）。代码会建 21 张表，按归属分六组：

- **书源与凭据**：`source`（整份书源 JSON 存 `payload`）、`source_login_state`、`cookie`、`source_health`（体检结论）。
- **书架与进度**：`book_shelf`、`book_shelf_tombstone`（用户删过这本书，备份导入据此不复活）、`book_group`、`reading_progress`、`reading_log`。
- **阅读标记**：`book_note`（划线 / 备注）。
- **缓存**：`book_toc_cache`、`book_content_cache`、`book_content_process`（AI 覆盖正文）、`book_cache_status`；封面字节走 `cover_cache` + 磁盘文件。
- **内容与规则**：`replace_rule`、`script_cache`、`source_subscription`、`rss_source`。
- **诊断与元数据**：`log_entry`（含 `repeat_count` 合并同类、`host` 让界面说得出哪个站在失败）、`app_meta`。

> 注意"代码建的表"与"磁盘上的表"不是一回事：`:core:data/Schema.kt` 只建不删，早年版留下又已停用的表
> （如书签功能 0.6.12 移除后遗留的 `book_mark`）仍会躺在老库里。数表数量要用
> `sqlite_master` 查实际库，别按本文当断言；代码里的权威清单是 `:core:data/Schema.kt` 的
> `create table if not exists`（当前 21 条）。

**不在库里的两类东西**：TXT 分章规则是"随包 `app/src/main/resources/assets/txtTocRule.json` ∪ 本机覆盖文件"；
备份包里"原样收下"的条目只是文件（`data/backup_kept/`），不给它们建表。

## 4. 一条开书链路

```
导入书源 ─▶ 搜索 ─▶ 详情 ─▶ 目录 ─▶ 正文 ─▶ 净化 ─▶ 缓存/离线 ─▶ 翻页与进度 ─▶ 朗读
```

| 步 | 端点 | 关键实现 | 为什么长这样 |
| :--- | :--- | :--- | :--- |
| 导入 | `POST /api/sources/import` | `http/SourcesRoutes.kt` + 前端 `features/source-editor/bookSourceFields.ts` | 兼容 BOM、`{data｜sources｜bookSources: []}` 外层包装，以及中文自定义标识 |
| 搜索 | `webSocket /api/search/stream` | 单源超时只记该源失败；整批截止保留部分结果，cancel/断连停止排队任务；`SearchHttpCancellationTest` 用受控 HTTP 检查头等待与体读取退出 | 边搜边出；前端判重表常驻（`lib/searchStore.ts`），截止提示、停止/重搜旧包隔离与异常断连进度有回归 |
| 详情 | `POST /api/books/details` | `RuleRunner.details` | 只请求主书源；候补源按需再取 |
| 目录 | `POST /api/books/chapters` | `book_toc_cache` | 命中缓存直接回，几千章不再重抓 |
| 正文 | `POST /api/books/content` | `RuleRunner.contentPage` + `ContentProcessor` | 命中本机离线分片优先直出；媒体型章节走 `mediaUrl` 分流 |
| 离线 | `POST /api/bookshelf/cache` | `BookCacheService` | 4 并发切片、可中断可续；漫画顺带把每话的图抓进图片缓存 |
| 进度 | `PUT /api/reading-progress` | 前端 `saveProgress` + 离线队列 | 断网时写入本地队列，`online` 后静默补发；导入备份带防回退守卫 |
| 朗读 | `POST /api/tts/session` → `/chunks` → `/audio` 与 `/events` | `TtsSessionService` | 首帧垫静音、`X-Accel-Buffering: no` 穿反代缓冲；单句时长随事件下发 |

## 5. 前端模块

入口是 `product/web/src/main.tsx`（应用状态、hash 路由与全局快捷键；页面渲染在 `app/pages.tsx`）。

- **外壳与导航**：一级目的地由 `lib/nav.ts` + `lib/pageMeta.ts` 的 `PAGES` 驱动，同时喂顶栏（`app/AppHeader.tsx`）、数字键、`Alt+←/→` 与 hash 解析；`app/pages.tsx` 只决定每页渲染什么。加一页改这两处，不再改 `main.tsx` 的三元链。规则 / 备份 / 更新日志 / 关于是悬浮层（`AppModal` / `PageDialog`），不占路由。
- **阅读器**：`features/reader/ReaderScreen.tsx` 只做编排；几何与翻页算术在 `features/reader/content/readerFlow.ts`、手势在 `features/reader/interaction/readerInteractions.ts`、点击区域在 `features/reader/interaction/tapZones.ts` + `TapZoneEditor.tsx`。目录虚拟列表是 `features/reader/VirtualChapterList.tsx`，朗读集群是 `features/reader/tts/useReaderTts.ts`，图片预热与正文切段在 `features/reader/content/`，传书合同在 `lib/openBook.ts`。段评浮层是 `features/reader/reviews/ChapterReviewsDialog.tsx`（只读详情层，地址从书源 `ruleReview` 读、数据走 `POST /api/books/reviews`）。分页测量、章节加载、缓存状态、笔记、翻页动画、跳转原语各自是 `useReader*` hook。
- **设置与本机存储**：`features/reader/settingsPanel/readerSettings.ts`（唯一那份阅读偏好）、`lib/offlineStorage.ts`（IndexedDB：正文分片 + 书架快照 + 离线进度队列）。
- **浮层**：所有弹窗共用 `.dialog-shell` + `.overlay-backdrop` + `.overlay-close` 一档几何；嵌套弹层的 Tab 由 `lib/useFocusTrap.ts` 的模块级栈按打开顺序接管。
- **错误边界**：`components/ErrorBoundary.tsx` 包根与阅读器；某一块炸了不能把整棵树带走。

## 6. 验证面

| 档 | 命令 | 覆盖 | 注意 |
| :--- | :--- | :--- | :--- |
| 单测与静态判据 | `npm --prefix product/web test`、`./gradlew :app:test`（在 `product/` 下） | 纯算式、组件静态渲染、规则求值、库层 | 后端与前端当前均为 0 失败；判回归比失败集合，不比数量 |
| 真浏览器门禁 | `node product/tools/verify/<name>-check.mjs` | 版面、图层、交互、端到端链路，全部现量 | 一律串行跑；判据等条件不 `sleep`；探针带本轮 STAMP 并自清 |
| 部署后 | `node product/tools/verify/selfcheck.mjs`、`version-check.mjs` | 搜索→详情→目录→正文→净化，以及版本号一致 | jar 必须在 `web/dist` 之后打，否则烤进旧 bundle |

## 7. 改动边界

- 后端与规则引擎：`product/app/`
- 内置 Web UI：`product/web/`
- 文档：`docs/`（总览/研究/日志）与 `product/docs/`（产品手册）
- 版本号唯一来源：`product/app/build.gradle`

**2026-12-25 官方命名恢复（owner 决定：有官方对照的数据面文件跟官方 `data/dao` 命名走）**：上表「现文件」列中以下 8 处已改回官方名（纯 `git mv`，函数、SQL、行为未动；官方 `CacheDao` 是 `caches` 键值运行缓存，非正文缓存，故正文缓存文件**不**叫 `CacheDao`，保留 `BookContentCache.kt`）：

| 上表「现文件」旧写法 | 2026-12-25 起实际文件（对齐官方 `330e606` `data/dao/`） |
|---|---|
| `data/Bookshelf.kt` | `data/BookDao.kt` |
| `data/BookGroups.kt` | `data/BookGroupDao.kt` |
| `data/BookSources.kt` | `data/BookSourceDao.kt` |
| `data/RssSources.kt` | `data/RssSourceDao.kt` |
| `data/ReplaceRules.kt` | `data/ReplaceRuleDao.kt` |
| `data/Cookies.kt` | `data/CookieDao.kt` |
| `data/BookTocCache.kt`（目录缓存/章引用重映射） | `data/BookChapterDao.kt` |
| `data/BookContentCache.kt`（正文/本地书缓存） | 不变（无官方对等） |

无官方对等的文件保持原名：`Reading.kt`、`ScriptCache.kt`、`SourceHealthResults.kt`、`SourceVersions.kt`、`Subscriptions.kt`、`BackupImport.kt`、`BookUrlImport.kt`、`LibraryRestore.kt`、`Logs.kt`、`SourceLoginState.kt`。
验证（2026-12-25 实跑）：`:app:compileKotlin/:app:compileTestKotlin` exit 0；web `HealthTagVocabulary`/`SourceOrder`/`SearchJump` 14/14；`:app:test TocCacheTest+ArchitectureBoundaryTest+ContentCacheEvictionTest+ChapterIndexPolicyTest` BUILD SUCCESSFUL；web `tsc -b` exit 0。全量 `npm run pr` 留待并行会话 17 个未提交文件收口后统一跑。
