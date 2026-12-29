# 当前结构与成果

> **当前研发真值（2026-12-28，T0 已完成）**：阶段、任务、证据、风险与决策以仓外 DevHub（`E:\devhub`，库 `E:\devhub\data\devhub.db`；本机当前 `http://127.0.0.1:1236`）为准。**T0 基线/门禁/唯一管理真值收口已完成**；当前没有进行中的任务，**T1 已登记为下一个任务，等待批准后开始**，T1–T3 均未开始。本页以下文字全部是阶段快照，**不再作为“当前任务是什么、是否完成”的依据**；若本页与 DevHub 冲突，以 DevHub 为准。本页不另维护任务清单。

> 规模数字采集于 **2026-11-13 04:00**，是当时干净工作树的快照；本轮模型拆分后源码文件数已变化，测试状态见下方质量门禁。
> 更细的命令与时间戳见 `product/docs/restructure/facts.md`。facts.md 是**带日期的快照**，用于复现当时的数字；
> 当前版本 / 构建号以 `product/app/build.gradle` 与 `/healthz` 为准；版本门禁从 `product/` 执行 `npm run version:check`。
>
> **当前口径（2026-12-21 22:00）**：仓库版本 **0.5.0 / build 59**（未发新版）｜ 活跃分支 `main` ｜ 远端 `linqinqiu/legadoQ`。`main` 已收口为单线（`56b49096`，领先 `origin/main` 22 个提交、尚未推送）；此前主工作树里未提交的并行改动已随 `codex/consolidate-20261221` 收口进入 `main`，不再单独计为未提交现状。本轮落进 `main` 的三件事：① 数据层启动顺序——先消费待恢复标记再开日志库（`80e7eb26`；定向 `DataLayerStartupTest` 2/2、`DbSnapshotTest` 8/8 通过）；② 版本发布前强制执行真浏览器全量门禁（`56b49096`；`build-jar.yml` 的 `gates` job 调 `gates.yml`、`full: true`，`release` 直接依赖它；main 滚动构建与 PR 不跑全量）；③ 状态口径刷新（本次）。2026-12-21 实跑：`gate-manifest-check` PASS（`tools/verify` 69 个脚本全部登记：66 个无参 full 项 + 3 个 manual 探针）、`delivery-check` SELF TEST **37/37**、`test:scripts` **33/33**、`action-pins-check` **7/7**、`changelog:check` 与 `version:check` 通过。**本轮未重跑后端/前端全量**：最近一次带日期的全量仍是 2026-12-05（后端 1,318 项/176 suite、前端 1,457 项，见 §8）；2026-12-16 另有后端 `:app:test` 1,415 条 0 失败（需 `LEGADO_TEST_TMP`，见 `product/docs/facts/runtime.md`）。当前没有运行中的 1234 实例（`/healthz` 不可达），`product/app/build/libs/legado-0.5.0-all.jar` 是 2026-12-20 07:44 的产物、早于当前 HEAD，不代表现状。
> **历史快照（2026-11-30）**：非 HTTP 书源体检、内容身份 v2/v3 迁移、目录 `formatJs`、阅读器刷新手势、目录刷新地址链路与桌面便携包说明已进入 `main`；最新提交、CI 与运行版本分别以 `git log`、GitHub Actions 和 `/healthz` 为准。2026-11-30 目录刷新地址链路全量验收：后端 **1,209 项 / 169 suite**（6 跳过），前端 **1,196 项 / 154 文件**，两项类型检查与 33 项脚本测试通过；隔离 fatJar 浏览器验收 **17 项通过**，其目录与正文响应为夹具数据，不等同真实上游端到端验收。2026-11-28 的 **1,157 / 1,188 项**保留为历史快照。当轮 dist 与 fatJar 的 40 个静态文件一致；为避免改动日常实例，构建跳过 1234 活实例检查，本轮未重启日常服务。
> 历史隔离验收仍按原日期使用：11-28 备份浏览器 **73 项**，11-27 真实手机备份样本 **81 项**。真实供应商账号、NAS 私网、手机 App 恢复和桌面发行包尚未验收；WebDAV 浏览器远端响应仍为模拟。历史书源版本可预览后全局启用，支持显式别名书籍保全关联及强制安全快照；见 facts.md §24–26。
> 上游核对固定 MD3 与 Luoyacheng 提交，CONNECT 同次写入首包丢失已用修复前超时、修复后通过验证并进入运行 jar；活跃连接关闭/half-close 回收已由 PinnedProxy 的 active 集合 + 单向 EOF 尾响应宽限 + 定时回收修复并通过 12 项判据（含 3 项新增，见 facts.md §31），2026-11-29 重打 fatJar 并重启 1234 后已进入运行 jar（`/healthz sha=daad338`）；非 BMP URL 编码已由 `2b809caa` 修复（逐 `Char` 改按码点编码，`RuleUrlSupportTest` 三条判据实测 BUILD SUCCESSFUL），不再是候选，见 facts.md §33。
> 本文只写**现在真实具备的能力**，规划中的东西放在最后「已知缺口」一节，且明确标注是缺口。

---

## 1. 仓库形态

`E:\legado` 本身就是 git 仓库（origin = `linqinqiu/legadoQ`），不再分内外两层：

| 路径 | 是什么 |
|---|---|
| `product/` | **唯一能跑的产品**：Kotlin/Ktor 后端 + 内置 Web UI + 桌面壳 + 打包脚本 |
| `docs/` | 总览、API 参考、目录规划、研究笔记与实测记录 |
| `VERSION` / `package.json` | 安装根版本封条与 npm 入口（`npm start` → `product/start.mjs`） |
| `E:\legado-out\`（仓库外） | 历史发行产物与备份的出库根目录（2026-11-11 移出仓库，符合 STRUCTURE「产物出库」）；当前 `legado-releases/` 子目录不存在 |

版本号真源是 `product/app/build.gradle`；其余版本抄本由 `cd product && npm run version:check` 钉住一致。

---

## 2. 后端结构（Kotlin / Ktor 3.4.3，JDK 17）

**规模**（2026-11-11 22:00，HEAD `9564e26` 实跑）：后端 139 个源文件 / 35,470 行，142 个测试文件 / 1,110 项 `@Test`（实跑 1,109 完成、6 跳过、0 失败）；前端 202 个 `.ts/.tsx` / 38,361 行，134 个测试文件 / 1,056 项测试。

### 2.1 包职责

| 包 | 职责 |
|---|---|
| `http/` | 路由与 HTTP 边界：15 个 `*Routes.kt` 域模块 + `Routes.kt` 只做域声明；系统域（目录/服务/日志/诊断/关于/更新日志）独立成 `http/system/SystemRoutes.kt`；`Guard.kt`（同源写门）、`RouteCatalog.kt`（端点目录） |
| `AppContainer.kt` | 应用组合根：创建并持有数据库、规则引擎、缓存、订阅、TTS、浏览器登录、备份与反馈依赖；统一后台任务启动和幂等关闭，路由只接收容器 |
| `data/` | 表级数据面，全部写成 `Database` 的扩展函数；`Database.kt` 是领域门面并委托 `:core:data`。业务版本迁移在 `data/SchemaVersion.kt`，历史补列在 `data/db/Migration.kt`，Cookie 工具在 `data/db/CookieUtil.kt` |
| `reading/` | 阅读域收口 `ReadingRepository`：进度 / 阅读记录 / 笔记划线书签 / 本书检索 / 章节窗口 |
| `rules/` | 书源规则引擎（Rhino 沙箱、正文/目录/搜索规则、loginUi V1/V2 渲染与动作）；`RuleRunner` 的取值/HTTP/登录段已拆成 `RuleHttp`/`RuleValue`/`RuleLogin` 等同包扩展文件。**`RuleProcessor` 扩展点已于 2026-11-21 整删**（`3650952`：产品内零处理器、包外 import 0，机制空转），不要再照 0.2.34 的说法找它 |
| `source/` | 书源模型与登录链路（真浏览器登录、跨域凭据抓取、Cookie 罐） |
| `cache/` | 正文缓存、封面缓存、缓存任务调度 |
| `localbook/` | 本地书解析（TXT 分章 / EPUB） |
| `content/` | 正文净化与标题处理 |
| `subscription/` | 书源订阅、RSS |
| `tts/` | Edge TTS 与朗读会话 |
| `ops/` | 应用运维：`ProxyHeaders.kt`（反代头）、`ServerIdentity.kt`、`LogService.kt`、`UpdateCheck.kt`、`UiPrefsStore.kt`；出站 SSRF 闸门、连接级 IP 固定、受保护 HTTP 客户端与指标已迁至 `:core:ops` |
| `backup/` | 备份包导入（zip 与裸 JSON，兼容兄弟项目扩展条目），支持只读预览、按模块确认、书架与进度分别选择冲突策略及处理预测，提交前检查文件/策略/相关行变化；默认保留本机信息，只接受明确较新的进度，凭据默认不选。冲突书源强制保存原始版本与书架引用，可单独下载；历史版本可预览后按同一标准化 ID 全局启用，显式选择别名书籍后保全关联进度等记录，确认前强制整库快照，变化返回 409。保留启停/排序/缓存/登录/脚本状态，旧缓存不重抓，旧体检结论清除；留档失败回滚数据库导入。默认导出仅六原生域，外加根级 `legadoq-manifest.json`（导出器身份 / 库 schema / 各模块条数，2026-12-23 新增；导入侧认识即预览提示版本声明）；显式迁移包另带全部留档和大小/哈希清单，恢复前校验、不自动激活版本或套用设置。包内未承接的配置条目（包里有、既没进库也没留档的 json/xml）一律计入结果的「未承接」列表，不静默丢弃。数据库快照可排定下次启动整库恢复 |
| `:core:model` | 纯请求 / 响应 DTO，按系统、书源、发现、阅读、书架、替换规则、备份、反馈拆为八个同包文件；不依赖其他领域实现（G5 已零基线） |
| `:core:data` | SQLite 连接池、单写事务、建表、启动快照与碎片回收；`DatabaseEngine.initialize {}` 接收 `app` 注入的业务迁移，核心模块不反向依赖宿主 |

桌面壳 `DesktopLauncher.kt` 负责窗口、启动画面、托盘与安装目录解析。插件装载机制已整体移除（代码里没有 `plugin/` 包），保留的是工具 / 协议 / 连接选择策略三类**运行时注册表**扩展点。

### 2.2 端点分布（160 条 / 19 组）

| 组 | 条数 | 组 | 条数 |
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

契约由 `resources/agent-api.json` 描述，`FrameworkContractTest`、`web/test/ApiCatalog.test.ts` 与源码双向核对；`npm run docs:api-check` 校验 `docs/API-REFERENCE.md` 一致。

### 2.3 数据层（SQLite，代码建 21 张表）

`source` `source_login_state` `cookie` `book_shelf` `book_shelf_tombstone` `book_group` `reading_progress` `reading_log` `book_note` `book_content_cache` `book_content_process` `book_cache_status` `book_toc_cache` `cover_cache` `replace_rule` `source_subscription` `rss_source` `log_entry` `source_health` `script_cache` `app_meta`

（另有 `app` 侧四张：`work` `content_item` `source_entry` `local_asset`，由 `data/ContentIdentityMigration.kt:20` 建 —— 2026-12-09 实测合计 25；上面 21 张仍是 `:core:data` `Schema.kt` 的真源，判据见 `web/test/SchemaTableCount.test.ts`。）

（分章规则不是独立表：`book_shelf.toc_rule` 记住这本书用哪条规则切的章。AI 连接、会话与技能走文件存储，不进库。**代码建的表 ≠ 磁盘上的表**：2026-11-09 实测这台机器 24 张 = 代码建 20 + 遗留 `book_mark`（0.6.12 移除书签后没删表）+ `sqlite_sequence` / `sqlite_stat1` / `sqlite_stat4` 三张内部表。数表数量要用 `sqlite_master` 实测。）

写入走**单写连接 + 全局锁**（WAL + `busy_timeout` + 失败重连），避免流式搜索与进度写入并发撞 `SQLITE_BUSY`。启动时按碎片率决定是否 `VACUUM`。

---

## 3. 前端结构（TypeScript / React 19）

**规模**：254 个 ts/tsx / 41,945 行（`src/`，2026-12-09 实测），215 个测试文件 / 1,457 项（项数 2026-12-05）。

| 目录 | 内容 |
|---|---|
| `app/` | 应用外壳：`AppHeader`（顶栏、版本芯片、功能菜单）、`pages.tsx`（页面注册表） |
| `features/reader/` | **72 个文件**（含 `settingsPanel/` `dict/` `content/` `dialogs/` `interaction/` `notes/` `tts/` 等子目录）：阅读器主体、目录虚拟列表、笔记/标注、TTS、分页（CSS 分栏 + DOM 量栏）、翻页动画、手势/快捷键 |
| `features/bookshelf/` | 书架页（`ShelfPage`）与书库页（`LibraryPage`）+ 封面、空态引导、拖拽排序、布局与自定义顺序 |
| `features/explore/` | 发现页：按书源 `exploreUrl` 分栏浏览 |
| `features/source-editor/` | 书源页 + 编辑器面板、字段表单、健康体检、登录浮层、换源弹窗、订阅面板 |
| `features/settings/` | 设置页 + 分区表（数据权威源 `settingsSections.ts`）、Cookie、壁纸分区 |
| `features/rss/` | RSS 页与文章阅读 |
| `plugins/` | 产品自带页面级功能：`about` `backup` `changelog` `reading-log` `source-health` |
| `lib/api/` | 按域拆分的 API 客户端：`client.ts` + `types.ts` + `domains/*`；`lib/api.ts` 保留旧 `api` 对象形状作兼容层 |
| `lib/` 其余 | 品牌 store、导航、离线存储、拖拽排序、字号/字体库、命名忙碌源与反馈令牌等；`sourceCatalog` 统一持有书源全量清单、请求合流、缓存、失效与乐观排序 |
| `components/` | 通用弹层与控件（ContextMenu、Select、Toast、各类 Modal），22 个文件 |

**页面与业务的边界**：**没有 `pages/` 目录了** —— 路由级页面直接住在它自己的域里
（`features/bookshelf/ShelfPage.tsx`、`plugins/about/AboutPage.tsx`），注册表是 `app/pages.tsx`；
业务实现在同域的其余文件里。`lib/api.ts` 是兼容层，新代码按域引用
（`lib/api/domains/*` 或 `lib/api` 的类型），旧的 `api.xxx` 写法继续可用。

**阅读器三个地基**：逻辑位置模型（章节 + 字符偏移 + 段落锚点 + 校验值，页码只作派生显示）；分页引擎（字体/字号/行距/边距/窗口精确分页，Worker 计算，IndexedDB 缓存，改字号靠锚点原地重量）；章节窗口（前接章 + 当前章 + 后接章，后端 `chapterWindow()` 已实现）。

---

## 4. 安全模型

这台服务**默认不设身份**（无账号、无会话）；显式设置 `LEGADO_ACCESS_TOKEN` 后，非回环访问需带该 token（S3-B，见第 7 条）。安全边界靠七条：

1. **只绑回环**：默认 `127.0.0.1:1234`，不对外监听。
2. **同源写门（全局 Ktor 插件）**：所有 `POST/PUT/PATCH/DELETE` 统一拦截，`Origin` 必须是服务自己；不带 `Origin` 的本机客户端放行。两类显式例外：只读 POST 白名单、书源登录 Cookie 同步（自己判来源）。
3. **出站 SSRF 闸门**：`NetworkSecurity` 对目标域名解析后逐 IP 判内网/回环/链路本地/CGNAT/组播/保留段；已覆盖书源抓取、封面、媒体代理、订阅、AI 外呼、登录页。自定义 TTS 走独立签发点 `CustomTtsClient`：有意放行本机/RFC1918/ULA，但逐跳拦截链路本地、云元数据、CGNAT、组播/保留段；跳转同源判定按 `scheme/host/端口`，**跨源不再重放用户自定义头**（`Authorization`/`Cookie`/`X-Api-Key` 等），且跟跳方法按 RFC 9110 归一（`303` 与 `301/302` 的 POST 降为 GET，`307/308` 保留方法与 body）。
4. **一个默认关闭的开关**：AI 接内网/回环 baseURL 默认拒绝（`LEGADO_AI_ALLOW_LOOPBACK_BASEURL=1` 才放行，且仍硬拒打回服务自己）。
   （历史上还有一个 `LEGADO_PLUGIN_JAR_SCAN` 开关控制插件 jar 装载 —— **插件装载机制已整体移除**，该环境变量在代码里已不存在，不要再按它配置。）

5. **日志出口脱敏**：`ops/LogRedaction` 在 `LogService` 落库/写文件/打 stdout **之前**按敏感键名擦除凭据——查询串里的 `token`/`key`/`sign`/`password`/`session`/`code` 等、`Authorization`/`Cookie`/`X-Api-Key` 头、裸 `Bearer`/`Basic`、URL 里的 `user:pass@`；`GET /api/logs` 读到的也是擦过的版本，`host`/`path`/`page` 等排障字段原样保留。
6. **请求体上限（两道闸）**：`http/BodyLimits` 是单一真源（JSON 8MB / 备份 64MB / 图标 5MB）。全局插件 `RequestBodyLimit` 在 `onCall` 阶段按 `Content-Length` 拦写请求（POST/PUT/PATCH），超限抛 `PayloadTooLargeException` → `StatusPages` 转 413（`body_too_large`/`backup_too_large`/`icon_too_large`），body 一个字节都不读；multipart 的备份导入与品牌图标上传另走 `readBounded` 边读边判，超限在读取过程中即中止并 dispose，不留临时文件。chunked（无声明长度）由 receive pipeline 的 BeforeReceive hook 边读边计，超限在读取过程中即抛 413（S2c 已实施）。
7. **可选访问令牌（S3-B）**：`LEGADO_ACCESS_TOKEN` 未设时服务完全不设身份，行为与历史版本逐字节一致（全量判据证明）。设了之后：来源 IP 非回环（`call.request.local.remoteHost`，经 `ServerConfig.isLoopbackRemote`）的请求必须带 `Authorization: Bearer <token>` 或 `?token=<token>`，缺/错回 401 `unauthorized`；回环来源（本机界面、容器内自连）豁免。鉴权闸是全局插件 `AccessTokenGate`，token 缺失时整体 no-op、不读任何请求头，保证零变化。前端 `lib/api/client.ts` 唯一 fetch 处注入 Bearer，`lib/accessToken.ts` 负责存/取/拼 `?token=`；EventSource（书源调试、TTS 流）与 WebSocket（搜索流）不能自定义头，走 `?token=`（S1 会打码，不落日志）；缺 token 时 `AccessTokenPrompt` 弹输入框、保存后整页 reload。只认环境变量、不自动生成、不落盘（容器部署把 token 写进 compose）；Docker 内服务看到的 remoteHost 是网桥 IP，故宿主经 `127.0.0.1:8080` 映射访问仍会被要求 token——正是该开鉴权的场景。

---

## 5. 质量门禁

| 门禁 | 命令 | 现状 |
|---|---|---|
| 后端测试 | 在 `product/` 执行 `./gradlew.bat :app:test --no-daemon --max-workers=1` | **1,209 项 / 169 suite / 0 失败 / 0 错误 / 6 跳过**（2026-11-30 全量实测，10m11s；XML 求和），含目录 `formatJs`、目录刷新地址链路、搜索截止/取消、CONNECT 首包、历史书源版本、备份/WebDAV 回归。本轮未复跑 `:core:data:test`；较早的定向结果不与全量加总。**此行为 2026-11-30 历史快照；当前全量为 2026-12-23：1,486 项 / 197 文件 / 0 失败 / 0 错误 / 1 跳过**（`gradlew :app:test` 3m9s，XML 求和；跳过为 `CompatRssReplayTest` 未设 `LEGADO_RSS_SAMPLES` 的假设跳过）；更早全量 2026-12-05 的 1,318 项 / 176 suite 见 §8，2026-12-16 的 1,415 条 0 失败见 `product/docs/facts/runtime.md` |
| 路由组挂载 | `cd product && ./gradlew :app:test --tests '*RouteMountTest'` | 每个 `*Routes.kt` 的入口函数必须在 `Routes.kt` 的 `apiRoutes` 里挂载；反向也不许留没有文件的调用 |
| Web 测试 | `npm.cmd --prefix product/web test` | **1,457 项 / 0 失败**（2026-12-05 全量，见 facts.md §34.1；2026-11-30 的 1,196 项 / 154 个文件 / 17,484.899 ms 保留为历史），含目录刷新 API 契约、历史版本入口、预览/确认状态、别名默认不选与 API 回归；保留 WebDAV、迁移、搜索及订阅回归 |
| 类型检查 | `npm.cmd --prefix product/web run check` / `run check:test` | 两项均通过（2026-11-30）；应用 `tsc -b` 与测试类型分别执行 |
| 交付契约与工具脚本 | `node tools/verify/delivery-check.mjs` / `npm.cmd --prefix product run test:scripts` | **SELF TEST 37/37、交付契约 PASS、脚本用例 33/33（2026-12-21 实跑）**；CI 的 quality job 跑 5 条契约命令（`docs:api-check` / `changelog:check` / `version:check` / `delivery-check` / `test:scripts`）；版本发布的 `release` job 另需 `gates`（真浏览器全量）通过 |
| 覆盖率 | `:app:jacocoTestReport` / `web: test:coverage` | 后端行 **76.16%**（11,506/15,108；2026-11-28 随全量 `:app:test` 产出的 `jacocoTestReport`）；前端行 **63.51%**（2026-11-09 快照，本轮未重跑 `npm run coverage`） |
| 端点文档一致 | `cd product && npm run docs:api-check` | 通过：160 条端点、19 个分组与文档一致；备份组 12 条 |
| 更新日志 | `cd product && npm run changelog:check` | 2026-11-30 已补记目录刷新保存新地址、失败不再回落旧正文缓存；历史全量门禁与检查边界见 facts.md §30，当前结果以 `changelog:check` 与 CI 为准 |
| 版本单一来源 | `cd product && npm run version:check` | 通过：8 处版本均为 **0.5.0**，build **59**（2026-12-21 实跑） |
| 真浏览器门禁 | `product/tools/verify/*-check.mjs` + `gate-manifest-check.mjs` | **69** 个进清单脚本：**66** 个无参 full 项（`gate-manifest-check.mjs --list` 输出，含 65 个 `*-check.mjs` 与 `selfcheck.mjs`）+ **3** 个 manual 探针（`backup-real-sample-check.mjs`、`cache-range-check.mjs`、`shelf-remove-offline-check.mjs`，需真实样本或专用隔离实例，不进无参红线）；清单为 `product/tools/verify/gate-manifest.json`（目录内 `*-check.mjs` 文件共 68 个，`tools/verify` 下 `.mjs` 共 97 个，其余为夹具/工具）。`gates.yml` 的 full job 按 `--list` 逐个跑；`gate-manifest-check` 2026-12-21 PASS |
| 目录刷新隔离浏览器验收（2026-11-30） | 隔离 fatJar + 本机无头 Chromium + 合成书源/书架 | **17 项通过**；普通 `Chapter[]` 与 force `{chapters,tocUrl}` 请求、新目录地址与章节同步、当前章 URL 保持、正文重取、sessionStorage 恢复、502 失败不破坏已同步状态均通过；40 静态文件 SHA-256 对齐，0 页面异常，临时目录已清理。目录与正文响应为浏览器层夹具，不等同真实上游端到端验收 |
| 备份隔离浏览器验收（2026-11-28） | `npm.cmd --prefix product run verify:backup-preview-ui` | 最新 fatJar **73 项通过**；真实版本列表/预览/启用、规则与书籍状态保全、verified 安全快照、留档字节不变、重放拒绝及 390px 按钮可达；保留此前备份/WebDAV 流程。40 静态文件 SHA-256 对齐，0 页面异常，临时目录已清理。WebDAV 远端响应模拟，不等同供应商账号验收 |
| 真实手机备份隔离验收（2026-11-27） | `npm.cmd --prefix product run verify:backup-real-sample -- '<样本路径>'` | **81 项通过**；三个空临时库完成预览/导入/重复导入、六原生域往返及含留档迁移；12 项留档逐字节哈希一致，源证据内容、索引和复用检查通过；三服务无未处理异常，原包未变，临时目录已清理。不是手机 App 恢复验收 |
| 书源版本与备份定向测试（2026-11-28） | 十一个 suite 的完整命令见 facts.md §26 | **91 项 / 11 suite / 0 失败、错误或跳过**，`BUILD SUCCESSFUL in 9m 6s`；含版本服务 14、HTTP 5、别名保全/真实快照恢复、缓存互斥与既有备份/WebDAV 回归。首轮多 fork 内存不足失败，单 worker 重跑通过；后续 app 全量已通过，见 §30。此前 WebDAV 切点 102/15 的结果见 §25，不与全量加总 |

CI：`ci.yml`（后端测试 / 前端类型检查与构建 / 版本一致性）、`version-gate.yml`（PR 要求代码变更带 CHANGELOG 或版本、Tag 与版本一致）、`contract.yml`（契约 / 文档 / 结构）、`build-jar.yml`（`quality` 五条契约命令 → `build` → `desktop` → `release`；版本发布路径另先跑 `gates` job 调 `gates.yml`（`full: true`），`release` 的 `if` 要求它成功，仅 main 滚动构建/PR 允许 skipped）、`gates.yml`（真浏览器门禁：push main / PR 跑 smoke，`workflow_dispatch` / `workflow_call` 可传 `full: true` 跑全量；2026-12-21 起不再单独挂 `release: published`，避免发布后才拦截及与调用方同组互消）、`coverage.yml`、`docker.yml`、`prune-ghcr.yml`、`sca.yml`。

---

## 6. 近期交付

### 6.1 0.2.37（2026-11-09，历史交付）

- **修：旧库的「需要登录」标记从来没被回填过。** `migrateSourceTable` 里的 `LIKE` 模式多写了反斜杠，
  SQLite 又不把 `\` 当转义符，三条分支一条都匹配不上 —— 只有「从旧版本升上来」的库受影响，
  新写入的源由 `saveSource` 直接算。模式改成 `%"loginUrl"%`。
- 补判据：`MigrationTest` 9 项（四张表补列、旧 cookie_jar 折叠、正文缓存章号回填）、`CookieUtilTest` 6 项。

### 6.2 0.2.36（2026-11-09，历史交付）

- **新增：`/healthz` 与顶栏「我的」菜单显示代码修订号 `rev-xxxxxxx`。** 没发版、只在本地改时
  版本号不动，光看 `0.2.36` 分不清跑的是推上去那版还是刚编的这版；现在一条 curl 就能定性。
- 书源域的批量整理、体检编排、单源读写校验搬进 `data/SourceRepository.kt`，端点路径/数量/回包形状零改动。
- 删除 `http/HttpClients.kt`：零调用方，却写着「所有外部请求必须经过这里」。
- 界面外壳门禁 `ui-shell-check.mjs` 的 `SkinModal` 路径跟着文件搬家修正（此前一直 ENOENT 假绿）。

### 6.3 当前工作树整理（2026-11-13；仓库版本仍为 0.2.42 / build 55）

- 后端 DTO 从单一 `Models.kt` 按系统、书源、发现、阅读、书架、替换规则、备份拆为七个同包文件；133 个声明逐项对账，包名、类型名和调用接口保持不变。
- 更新模型导航、架构索引、产品目录说明、研究索引与 AI 协作速查；三项依赖旧源码路径的前端测试已改为读取领域文件。
- 本轮后端全量测试 1,165 项全绿（152 个 suite，0 失败 0 跳过）；前端 1,157 项全绿（146 个文件）；`tsc -b` 类型检查通过。此前一轮的 SQLite 临时文件占用与 Node `ENOMEM` 均为临时环境问题，复跑未再现。
- 更早的阅读记录窗口、焦点陷阱、请求客户端、性能采集器与阅读器拆分等条目来自 0.2.37 时期工作树记录；因当前提交和版本归属未在本轮逐项核实，不再列作当前未发布交付。
### 6.4 库版本号与有序迁移（2026-11-14；仓库版本仍为 0.2.42 / build 55）

- **新增：库有了版本号。** 此前 21 张表靠 `create table if not exists` 加六段幂等补列凑出来，没有版本号就无法回答「这个库是哪一版」，也没法安全地加一步不可幂等的迁移。现在版本存 `pragma user_version`（`data/SchemaVersion.kt`），`BASELINE = TARGET = 1`。
- **升级路径**：存量库与全新库都从 v0 出发 → 基线迁移把六段历史补列各跑一遍 → 回填 v1。老用户升级就是一次普通启动，不需要人工介入。
- **失败即阻启**：迁移动作与版本号在同一笔事务里，任一步抛错整步回滚、版本不变、启动失败并给出「停在 vN、已回滚、可重试」的错误；库版本高于程序支持的版本时直接拒绝启动（防程序降级后按旧代码解释新库）。
- **判据**：`data/SchemaVersionTest.kt` 8 项，按五类库逐个钉（全新 / 已最新 / 旧库逐级 / 中途失败可重试 / 万级数据），另加「版本超前拒启」与「基线一步补齐六段形状」。`MigrationTest` 原 9 项零回归。
- 详见 `docs/engineering/audit/PHASE2_PREFLIGHT_REPORT.md` §10.6；迁移策略段落已重写为现行实现（`docs/ARCHITECTURE.md` §5）。

### 6.5 沙箱与网络边界补测（2026-11-14；仓库版本仍为 0.2.42 / build 55）

- **只补判据，不改行为。** 第二阶段第 5 项的目标是「把已经防住的东西钉住」，所以这一轮生产代码一行没动。
- **沙箱宿主预算收口（审计 E 项）**：累计预算与单次预算本来就在实现里（`BoundedJs.chargeHostBytes` / `JsSandbox(hostByteBudget=…)`），缺的是审计要求的前置判据 —— 现在用 `JavaPackagesEntryBaselineTest` 反射枚举出 `JavaPackages` 真正暴露的东西（43 个类 / 98 个静态入口 / 13 个只能 new 的类），与基线精确比对。以后加一个入口却忘了记账，判据会先红。
- **网络边界负向判据**：`HttpSurfaceNegativeTest` 10 项 —— 书源登录 Cookie 同步的那个跨站口子必须只有一条路径宽（兄弟路由 `login-header` 跨站照样 403）；备份条目名 / 快照恢复名 / 封面 key / 本地书内嵌资源名这四类由客户端给的文件名都穿不出目录；错误响应里不许出现堆栈、异常类名与绝对路径。
- 判据有效性做过**变异验证**：临时去掉 `BackupStore.read` 的路径剥离、去掉 `CoverCache.file` 的 64 位 hex 校验，对应用例各红一次，改回后复绿（说明它们不是摆设）。
- 详见 `docs/engineering/audit/PHASE2_PREFLIGHT_REPORT.md` §10.7；判据清单见 `product/docs/rules-sandbox-audit.md` §4。

### 6.6 段评浮层（第三阶段「半成品收口」第一刀，2026-11-14）

- **阅读器里能看段评了（只读详情层）。** 入口两个：选中正文后浮层上的「段评」，以及正文右键菜单的「段评」；浮层列出这一章的段评条目（头像/昵称/徽章/正文/配图/音频/赞/回复数），取满一整页时给「再取一页」。
- **地址取的是书源的段评规则**：`ruleReview.reviewDetailUrl`（只配了 `reviewSummaryUrl` 的源退用它），不是当前章节地址——段评页往往跟章节页不是一个 URL。没配规则的源平静提示「这个书源没有段评」，**不当报错**：那是没有这个能力。
- **只做详情层**：统计层（段落徽章数）、回复层（子评论）与一切写操作（发帖/点赞/删除）明确不做，界面上也不摆对应按钮。
- **判据**：`web/test/ChapterReviews.test.ts` 12 项——错因收成人话（不念类名/JSON/堆栈）、分页推进（第 1 页替换后续追加、只认「取满一整页才可能还有」、失败不清空已读）、四种形态渲染（加载/失败可重试/空态平静/有数据含图文音）、选中浮层仍是 5 个动作 + 关闭、取数走既有 `POST /api/books/reviews`。
- 顺带把书源导入告警里那句「阅读器尚无段评浮层」改掉（`SourceCodec`），并同步 `product/docs/compatibility.md` 两处措辞。
- 验证：前端 1,169 项全绿 + `tsc -b`；`npm run build` 出包后重启，`/healthz` 的 ui 指纹与 `web/dist/index.html` 一致（index-DExmuwcc.js）；后端 `SourceValidateWarningsTest` / `ChapterReviewTest` / `ApiRoutesHttpTest` 定向全绿。

### 6.7 书源体检：补上「批量启停」里缺的「启」（第三阶段，2026-11-14）

- 核对结果是：状态过滤（关键字 + 六个分档 tab）、分档、逐条详细错误（`statusCode` / 耗时 / 失败原因）**早就有了**；缺的是批量动作的另一半 —— 只能「一键停用/删除连不上的」，**没法把体检通过但被停用的源一次打开**。真实场景恰恰是「以前一刀切停过一批，体检完发现大半其实好好的」。
- 新增「一键启用体检通过的 (N)」：只认 **`ok`（valid / slow）+ 当前停用 + 清单里查得到** 三条同时成立；待确认（零结果 / 受限 / 需登录 / 需渲染）与未配搜索那些一个都不碰，清单没刷新到位时也不猜。
- **停用现在也要确认**：可逆不等于可以随手点 —— 一次关掉几十上百个源会立刻收窄搜索面，确认框里给出数量与前三个名字（与删除那条同一套措辞，只是把结论写成「停用只是不参与搜索，之后可以再启用」）。
- 窄屏兜底：三个批量按钮在 `.health-actions-right` 里加了 `flex-wrap`，否则第三颗会被挤出可视区（看起来像没这功能）。
- 判据：`web/test/SourceHealthBatch.test.ts` 3 项 —— `previewNames` 措辞（三个名字 + 等共 N 个）、`healthyDisabledOf` 的三条边界（通过/停用/清单可查，逐个反例都验）、三种极端输入不抛不乱认。

### 6.8 README 定位强化：核过一遍，只改了两处（第三阶段，2026-11-14）

- **先核数字再看措辞**：AI 22 个端点 / 55 个内置工具 · 分章规则 26 条 · 字体 7 种 · 内置皮肤 7 套 · `tools/verify` 门禁 47 个 · 一级页 6 个（数字键 `1`–`6`）· 端点 165 条 —— 全部与代码一致，一个都不用改。
- **改的两处**：① 点击分区原来写「正文可以按任意行列划成格子」，那是旧形态；实测是**可拖的分隔虚线**模型（横竖线各最多 5 条，四套预设整套换，翻页与滚动各存一张表）。② 体检那段只说了「四类算坏 + 未配搜索」，补上「零结果 / 受限 / 需登录 / 需渲染是待确认档，不参与批量停删」与「体检通过但被停用的源可一键启用」。
- **顺带补的**：根 `README.md` 的功能表两行补上真实新增能力（阅读行：段评；书源行：体检分档 + 一键启停）。
- **链接**：`product/README.md` 与 `docs/README.md` 的相对链接用脚本逐条核过，无坏链。

### 6.9 「改过的设置不许回默认」补全：可自定义项全部跨端口留存（2026-11-14）

- **起因是一类错误，不是某个 bug**：localStorage 按 **origin（协议+主机+端口）** 隔离，界面里改一次端口就等于换了个站点 —— 之前存的一切都读不到。2026-11-12 已经为「壁纸 / 免责声明 / 阅读设置」建了服务端镜像（`/api/ui-prefs`），但**只覆盖了 3 个键**，其余用户改过的东西仍然会静默回到默认。
- **本轮把清单补全（非 AI）**：书架布局、搜索结果形态、书架排序、书源页左栏宽度、朗读条位置、书库搜索历史、「装到桌面」提示条已关 —— 七项全部纳入 `UI_PREF_STORAGE` 并在各自保存处调 `pushUiPref`。书架与搜索结果**各用各的键**（在书架上习惯看封面，不代表搜索时也想先看封面）。
- **刻意不收**：离线的正文与书架快照（设备态）、随书变化的动态主题（`ui/theme`，不是用户偏好）、AI 悬浮球与对话（属于 AI 模块，按用户口径先不动）。
- **新增一条防半途而废的判据**：「表里每个 key 都有人在保存时 push」—— 在表里加一行却忘了调 `pushUiPref`，表面上"已支持跨端口"，实际永远只有默认值。这条机器检查比注释可靠。
- 判据：`UiPrefs.test.ts` 从 5 项扩到 7 项（键表逐字一致扩到 10 个键 + 新增 push 反查）。

### 6.10 深研缺漏核查 + 缺口 A/B/D 落地（2026-12-23；随本次提交入库，仓库版本仍 0.5.0 / build 59）

- **缺漏核查**：`docs/research/legadoQ-深研缺漏核查-2026-12-23.md` 对照两份外部深研对话与仓库，坐实三个"未做"缺口：A 备份导出侧无格式 manifest、B 请求级失败归因无模型、D 进度写入旧路径残留；C（无定时任务系统）优先级放低，本轮未做。
- **缺口 A 落地**：全量导出在包内写根级 `legadoq-manifest.json`（导出器身份、导出时库 `pragma user_version`、各模块"语义键 → 条目名 + 条数"）；导入侧优先解析，包库 schema 比本机新时预览给版本声明告警；识别失败回落旧逻辑，老客户端把该条目当普通留档忽略。迁移包校验同步放行（备份 160 项 0 失败）。
- **缺口 B 落地**：`rules/RequestFailure.kt` 新增请求级 8 类归因枚举（IO/超时/HTTP 状态/重定向异常/规则执行/需登录/限流/站点变化，各带可重试位）+ 线程级 tracker；`RuleHttp` 七个落点归因；`RuleRequestFailureTest` 8 项（无网络注入）0 失败。`LOGIN_REQUIRED`/`SITE_CHANGED` 的枚举位已就位，识别面待补（现无现成信号可挂）。
- **缺口 D 落地**：`ReadingRepository` 不再转发无条件 `saveProgress`；唯一生产调用方改走 `saveProgressChecked(progress, expectedEpoch=null, mode="off")`（语义等价）；表级扩展函数保留供 `mode=off` 与测试数据准备（`ReadingRepositoryTest` 过）。
- **门禁现状**：后端全量 `:app:test` 1,486 项 / 0 失败 / 1 跳过；`npm run pr` 全绿：前端 1,792 项 / 0 失败 / 1 跳过，10/10 `:app:test` 通过。此前 9/10 红在 `SourceTextReads.test.ts` 基线 14→15，已随前端「旧书回包身份核对」改动（`staleBookWriteGuard`）落地把基线升到 15，门禁恢复全绿。
- **边界**：本次提交同时包含不属于三缺口的一批配套改动——备份侧承接上游 `bookmark.json` 导入段、书源体检 429 归 `rate_limited`、兼容样本台账 `product/docs/compat-samples.md`、全局指令文件补兼容基准条款、前端 `ReaderScreen` 系列与旧书回包身份核对。本文档只记三缺口与门禁数字，不替配套改动背书。

---

## 7. 已知缺口（按价值排）

| 缺口 | 现状 | 影响 |
|---|---|---|
| 搜索取消的真实源与上游代理验证 | WS 已接整批截止、部分结果提示、固定 worker 及停止/断连取消；受控 HTTP 已验证头等待中断、响应体关闭和迟到响应关闭 | 忽略中断的第三方代码仍可能延迟收尾；尚未证明 PinnedProxy 上游连接与代理线程立即退出，需用真实多跳/登录源补验 |
| 书源版本身份与手机完整迁移 | 历史版本列表/只读预览/显式启用与可选别名保全关联已通过最新后端 **91 项**定向及浏览器 **73 项**合成夹具验收；确认前强制 verified 快照，整库恢复另有关闭重开服务测试。2026-11-27 真实样本 **81 项**及 82 本书/进度、12 项留档哈希一致仍按此前日期使用，本轮未重跑真实样本 | 可执行身份仍以标准化 ID 为单位；样本中的 5,571 个 ID、1,126 个冲突组与 1,870 个被合并版本沿用此前样本口径。默认导入仍取最后一条，历史规则需单独预览启用，不提供同 ID 多版本同时执行；别名关联需明确选择且目标冲突时拒绝。默认六原生域导出不带历史留档，显式迁移包另带清单与留档；两者均不含封面、本地书、缓存或完整数据库，手机 App 恢复未验。完整包先解析再选域，普通留档仍在提交后保存，不承诺跨存储原子性或全域同一时刻快照 |
| WebDAV 真实服务与私网能力 | 手动公网 HTTPS 列目录、上传回读校验及拉取预览已实现；受控 HTTP 和模拟远端的真实浏览器流程已验 | 尚未用公网供应商账号验收；NAS 私网直连当前被网络守卫阻止。未来须设计限定 host/port 的能力并同时约束 pinned proxy，不能全局关闭 SSRF。连续双向同步还需离线编辑、删除和多端冲突协议 |
| ReaderScreen 未拆完 | 已拆出 TTS、目录（`ReaderCatalog`）、设置（`settingsPanel/`）、缓存状态与章节加载、笔记状态（`useReaderNotes`）、划线高亮（`NoteHighlights`）、正文画布（`ReaderBody`）、分页测量（`usePaginationMeasurement`）与跳转原语（`useReaderPositionJump`）；`ReaderScreen.tsx` 仍有 **2,491 行**（书签动作 `toggleBookmark` 已于 2026-12-02 抽到 `useReaderBookmark`），剩下的是跨模块状态编排与交互接线（段落点击 / 划词 / 翻页落点）；自动翻页与图片灯箱缩放已于 2026-12-03 补齐，阅读统计面板（`ReaderStatsDialog`，设置 › 其它）已于 2026-12-04 补齐（渲染路径仍由 `ReaderScreen` 编排） | 剩下这块是交互核心，拆它要先补交互判据，否则改坏了静态测试看不见 |
| 后端覆盖率偏低的大包 | 2026-11-23 覆盖率快照（随全量 `:app:test`）：整体行覆盖 **74.52%**，`tts` 已从 2026-11-09 的 **56.6%**（601 行）升到 **75.81%**（831 行）；`http` / `ai` 仍是最薄的两块（旧快照 49.3% / 65.8%，本轮未单独复核） | `tts` 的纯逻辑与路由层已补判据；剩下的缺口几乎都在真网络与 WS 协议路径上，要覆盖得先改设计（把端点做成可注入），不是补测试能解决的 |
| 书源宿主 API 与字段缺口 | `java.t2s`/`s2t`、`globalThis.environment` 与 `ruleToc.formatJs` **已实现**；formatJs 于 2026-11-29 对照上游固定提交 `330e606`，在目录最终顺序后逐章执行并撤销旧告警（`RuleRunnerTest` 9 项 + `SourceValidateWarningsTest` 1 项；直接返回值与章节属性按上游语义转换，内部批次容器与收集器对源脚本隔离，整批超时保留已完成章节）。`preUpdateJs` 36 / `webJs` 8 条仍只告警不执行（2026-11-13 快照计数）；`concurrentRate` 42 条自 2026-12-01 起真的执行（`rules/SourceConcurrentRate.kt`：固定窗口每源限速、等待有 10 秒预算、超预算点名报错，`SourceConcurrentRateTest` 11 条），体检不再对它告警 | 受影响的是具体源，不是整条链路；证据与后续处置见 `docs/research/研究-书源JS与字段缺口实测-2026-11-13.md` |
| 书源体检只看搜索 | 2026-12-01 加 `deep: true` 选项（默认关）：搜索成功且非空后，依次探详情 → 目录 → 首章正文，停在第一个失败环节，结论记 `partial` 并在 `error` 里点名环节；前端体检栏有「深度体检」勾选（`SourceHealthDeepCheckTest` 5 条 + `SourceHealthTest` 10 条回归） | 默认关是因为每源从 1 次请求变 4 次，整库体检耗时约 4 倍；`partial` 只说明「这一条读不了」，是鉴权、临时抖动还是规则失效仍需人判断，所以归「待确认」不参与批量停用 |
| 图标小尺寸清晰度 | 512 插画细分多，16–24px 仍糊；ICO 尺寸声明已修（按档渲染 16/24/32/48/64/128/256） | 任务栏/托盘辨识度（要根治得换扁平标记，待定） |
| 可观测性 | 解析/规则求值/出站抓取的分阶段耗时与失败率（`GET /api/diagnostics` 的 `stages`）在运行日志页「运行诊断」里展开（阶段名有中文词表，含 2026-12-01 的 `rate` 限速）；前端「界面性能」可在同一弹窗点「记录此刻」，快照持久化最近 8 份（localStorage，跨刷新保留），控制台 `__legadoPerf.report()` 仍在 | 后端指标只在进程内累计、重启清零，没有历史曲线与告警；前端快照要手动记录，不会自动捕捉偶发卡顿 |
| 发布链路 | 有打包脚本与手动发布，未做签名；2026-12-21 起 tag / release / 手动发版前先过 `gates.yml` 真浏览器全量（`release` 直接依赖，失败不发布），main 滚动构建与 PR 只跑 smoke | 产物未签名；全量门禁只覆盖 CI（ubuntu）能跑的 66 个无参脚本，3 个 manual 探针与真实账号仍靠人工补 |
| 插件 jar 装载 | **机制已整体移除**：`LEGADO_PLUGIN_JAR_SCAN` / `PluginJar` 在 `product/app/src`、`product/web/src` 源码中零引用（2026-12-21 `git grep` 复核）；§3 的 `product/web/src/plugins/` 是前端页面/插槽目录，不是可挂载 jar | 不再是开关；旧配置项即使存在也不生效 |

---

## 8. 一句话总结

后端是单进程、本地 SQLite 阅读服务，前端是 React 阅读器。对外版本、端点数与测试规模**不写死在这里**（每次都要手改，改漏就变成第二事实源）：

- 版本：`product/app/build.gradle` 的 `version`，运行中以 `/healthz` 为准；
- 端点：`product/app/src/main/resources/agent-api.json` 的 `count`（2026-12-28 核对时 0.5.0 / 160 条 / 19 组）；
- 测试与覆盖率：`product/docs/restructure/facts.md`（最近一次全量实测 2026-12-23：后端 **1,486 项 / 0 失败 / 1 跳过**，见 §41；更早 2026-12-05：后端 1,318 项 / 176 suite / 0 失败、前端 1,457 项 / 0 失败，见 §34.1）。

最新提交、CI 与运行版本分别以 `git log`、GitHub Actions 和 `/healthz` 为准。真实账号、NAS 私网、手机 App 恢复、搜索真实源仍待验。

## 9. 数字口径

本文保留的规模、覆盖率和旧测试数字来自 **2026-11-11 工作树**（含未提交改动），并在 2026-11-13 04:00 状态快照中沿用。以下命令记录该历史统计口径；本轮 2026-11-13 模型拆分后的运行结果以 §5 门禁表与 `docs/sessions/2026-11-13-models-and-workspace.md` 为准，不与旧统计混用：

```bash
# 后端源文件 / 行数
find product/app/src/main/kotlin/io/legado -name '*.kt' | wc -l
find product/app/src/main/kotlin/io/legado -name '*.kt' -exec cat {} + | wc -l

# 后端测试：静态计数与实际运行
grep -rho '@Test' product/app/src/test --include=*.kt | wc -l
cd product && ./gradlew :app:test --no-daemon

# 前端源文件 / 行数 / 测试文件
find product/web/src \( -name '*.ts' -o -name '*.tsx' \) | wc -l
find product/web/src \( -name '*.ts' -o -name '*.tsx' \) -exec cat {} + | wc -l
ls product/web/test/*.test.ts | wc -l
npm --prefix product/web test

# 真浏览器门禁脚本
ls product/tools/verify/*-check.mjs | wc -l
```

后端「实跑 1,109」取自 `product/app/build/test-results/test/*.xml` 的 `<testsuite tests="…">` 求和（6 跳过、0 失败）；静态 `@Test` 1,110 与实跑的差 1 是历史现象（有一条用例没有被任何测试类执行），不是失败。
