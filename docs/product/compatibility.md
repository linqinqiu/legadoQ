# 书源与格式兼容性说明

> 版本号已核对到 **0.3.0**（2026-11-22）；正文兼容性口径最后复核仍为 0.2.42 / 2026-11-14；目录 `formatJs` 兼容口径补充于 2026-11-29；字段级「配了也不执行」清单补充于 2026-12-08；查词（`dictRule`）口径补充于 2026-12-14；兼容基准角色分表于 2026-12-22（差异台账唯一权威；审计语料快照见 `docs/engineering/audit/COMPATIBILITY_MATRIX.md`，不回改本文口径）

这份回答三个问题：**导入一本别人写的书源，哪些字段真会被执行**、**和上游 Legado App 的行为差在哪**、
**哪些东西我们不内置也不实现**。每条都带「文件名 + 符号名」，**不写死行号**（行号随重构漂移，下次拆文件又会失效）；
判据不是"照抄上游文档"而是服务端代码本身。

## 1. 一句话边界

这是一个**独立实现**，不是 Legado 的 fork：代码全部自写，只把上游当作**规则语义的参照基准**（见 §5 归属）。
所以兼容性目标不是"和上游一模一样"，而是"**社区书源导入后能按作者意图跑出结果**"；跑不出来的地方在下面逐条写明。

### 1.1 兼容基准（唯一，2026-12-22 固定）

| 角色 | 仓库 | 固定提交 | 用途与边界 |
| :--- | :--- | :--- | :--- |
| **Android 语义基线（唯一）** | `LegadoTeam/legado`（`master`） | `330e606`（2026-11-01） | 书源、规则、数据与备份语义的唯一对照基准；官方兼容清单只引用它 |
| 历史兼容档案 | `CCSSNE/legado` | `da17bb2`（2026-04-27，Room v75） | 只用于旧版备份/旧 schema 的迁移与历史对照，**不是**基线 |
| 独立扩展档案 | `HapeLee/legado-with-MD3` | `97893ac`（2026-11-14，Room v135） | 标签高亮、智能分组、统计等 MD3 扩展能力单独记录，**不计入**官方兼容清单 |

- **官方兼容与分支扩展分表**：分支档案只有被单独立项评估、通过后才进入本仓扩展能力，不并入官方兼容列表。
- `gedoor/legado` 是本项目**来源署名**（README 与 `LICENSE` 的 upstream 都指它）；它现在只剩 `README.md` 与一张图，实体与规则代码已经不在那里，不再作为可对照实现。
- `hectorqin/reader` 不是基线：`master` 只剩一行 `deleted`，现行 `main` 是 Node/TS 重写、**不再有书源 / RSS / 发现这套模型** —— 它的接口设计值得看，数据模型不能当 legado 兼容的依据。
- `bookSourceExploreUrls`、`article`、`tocMode` 这三个字段名在任何一家导向实体里都不存在，谁写它们谁写错。

### 1.2 备份书签的有限兼容边界（2026-12-22）

官方备份格式与语义只对照 `LegadoTeam/legado` @ `330e606` 的 `bookmark.json`（`Bookmark` 实体，见 `app/src/main/java/io/legado/app/data/entities/Bookmark.kt`；`Backup.kt` 写 `bookmark.json`，`Restore.kt` 直接反序列化入库）。legadoQ 的处理边界：

- **书签内容始终留档**：ZIP 的 `bookmark.json` 按原文件保存；裸 JSON（根数组 / `{bookmark:[…]}` / `{bookmarks:[…]}`）按书签数组归一后保存到留档目录。本机映射失败或字段无落点也不会丢书签记录。
- **只按唯一书架匹配**：上游书签没有 `bookUrl/origin`，仅按 `bookName + bookAuthor` 精确匹配本机书架；找不到记 `bookmarksUnmatched`，同名同作者多本记 `bookmarksAmbiguous`，都不猜归属。
- **位置重锚而非照抄**：`chapterUrl` 取 `book_toc_cache`；用 `bookText` 在 `book_content_cache` 的正文中重锚到段落起点，`excerpt` 取该段。上游 `chapterPos` 含排版/标题坐标，**绝不**直接当本机正文偏移。
- **核验不了仍回填但标 stale**：无目录/正文缓存、正文不匹配或匹配不唯一时仍写入 `book_note`（`bookmark=1`、`note=content`、`created_at=time`），但 `startOffset=0`、`stale=1`、计入 `bookmarksStale`；`paragraph_anchor` 与 `position_checksum` 留空。
- **判重**：`(created_at, chapter_index)` 或 `(chapter_url, chapter_index, start_offset, end_offset, excerpt, note)` 任一命中即跳过，计入 `bookmarksDuplicates`。
- **扩展档案不混入**：缺少 `bookText` 的 MD3/兄弟项目扩展书签只留档、不导入、不报错（扩展字段不计入官方兼容）；官方形态记录的非对象/缺字段/负数 `time/chapterIndex/chapterPos` 记入导入 `errors`，不让整包失败。
- **验证边界**：目前只有按固定上游字段构造的样本测试，**未**用真实手机备份包做端到端恢复验证。

## 2. 导入兼容（书源 JSON 进得来吗）

| 事实 | 依据 |
| :--- | :--- |
| `bookSourceUrl` **只要求非空**，不强制 `http(s)://` —— 社区里大量融合书源用它当唯一标识（中文、自定义串都合法） | `source/SourceCodec.kt` 的 `parse()`（`bookSourceUrl` 非空校验） |
| 主键是**剥掉 `#` / `##` 注解后的域名**；带注解导入与不带注解导入落到同一条记录 | `source/SourceCodec.kt` 的 `normalizeSourceId`，前端同口径 `web/src/sources/bookSourceFields.ts` + `SourceEditorPanel.tsx` 的 `declaredSourceId` |
| **UTF-8 BOM 要先剥**，否则整份 JSON 解析失败 | `source/SourceCodec.kt` 的 `parse()` / `parseRss()`（`removePrefix("\uFEFF")`） |
| 外层包装认 `data` / `sources` / `bookSources` / 裸数组四种；单条坏 JSON 退到逐行解析 | `web/src/sources/sourceImport.ts`（前端侧），服务端另有一条同口径路径 |
| 一个源能存能改，靠的是**原样存 payload**而不是重新序列化模型 —— 未识别字段不会因为"我们没有这个属性"而丢 | `app/src/main/kotlin/io/legado/data/Database.kt` 的 `source` 表存 `payload`；编辑走 `SourceCodec` |

## 3. 执行期支持哪些规则写法

| 能力 | 依据 / 说明 |
| :--- | :--- |
| **CSS 选择器 + Jsoup**（列表、字段、属性、文本） | `rules/RuleRunner.kt`（`import org.jsoup.Jsoup`） |
| **JSON Path**（`$.data.list[*]` 这类），并且 JS 属性访问与 JsonPath 取值同一份数据形状 | `rules/RuleRunner.kt`（`import com.jayway.jsonpath.JsonPath`）、`toPlainJava()`（把 `JsonElement` 转普通 Java 结构，两种取法都能用） |
| **XPath** 规则（`@xpath:` 方言）走独立分支，不会被当成 CSS 猜；底层用第三方 `cn.wanghaomiao.xpath`（`JXDocument`） | `rules/RuleRunner.kt`（`import cn.wanghaomiao.xpath.JXDocument`）、`nodes()` / `isXpathRule()`。注释里写清了为什么必须先切：**xpath 的 `\|` 并集不能被当成 Legado 的 `\|\|` 备选来分** |
| **`@Json:` 前缀**按 JSONPath 读列表（对齐上游同名写法） | `rules/RuleRunner.kt` 的 `isJsonPrefixedRule()` / `nodes()` |
| **`\|\|` 备选规则**（一条规则写多个候选）在 XPath 与 `@Json:` 之后才分 | `rules/RuleRunner.kt` 的 `splitLegadoBranches()`（旧名 `splitLegadoAlternatives` 已改名） |
| `{{(page-1)*20}}` 这类翻页表达式：Rhino 里所有数字都是 double，必须**去掉 `.0` 尾**再拼进网址 | `rules/RuleRunner.kt` 的 `trimJsNumberFraction()` |
| **`<js>…</js>` 与 `@js:`** 由 Rhino 沙箱执行；列表规则里带 `<js>` 时必须**先过沙箱预处理**再交给选择器 | `rules/RuleRunner.kt` 的 `jsListNodes()` / `isJsRule()` |
| 沙箱支持**顶级 `return`** 的脚本（Rhino 直接执行会 `return not in function`）：整段包进匿名函数 | `rules/JsSandbox.kt` 的 `eval()` |
| **目录 `ruleToc.formatJs`** 在去重、倒序/正序和最终编号后逐章执行；提供 1-based `index`、当前 `title`、本章 `chapter` 对象（上游共有 `index` / `title` / `url` / `isVolume` / `isVip` 五个字段，服务端扩展 `updateTime`）与跨章保留的 `gInt=0`，直接返回值改标题，`chapter.url` 等原地修改回写，单章异常不阻断后续章节 | `rules/RuleRunner.kt` 的 `chapters()` / `formatTocChapters()`；上游基准 `LegadoTeam/legado` 固定提交 `330e606` 的 `BookChapterList.kt` |
| `Packages.*`、`new JavaImporter()` + `with(...)`、`importClass` / `importPackage` **按白名单提供真实可用的替身**（加解密、Base64、Hash、UUID、String/Arrays、okhttp3 等）；未列入白名单的类仍是 `undefined` | `rules/JavaPackages.kt` 的命名空间树与 `ImporterObject`；`rules/JsSandbox.kt` 的 `setClassShutter { false }` 仍是 RCE 底线，任何 Java 对象都不会穿进沙箱 |
| `java.ajaxAll` 有界并发抓取多个地址，按入参顺序返回响应对象；`cache` / `cacheFile` 按书源隔离 | `rules/JsSandbox.kt` 的 `createJavaBridge` / `createCacheBridge`；`.env` 与 `AppConfig.kt` 控制超时与缓存上限 |
| 单次书源 JS 执行有墙钟上限（默认 30s，`LEGADO_JS_TIMEOUT_MS`）：只拦失控脚本，合法规则毫秒级 | `.env.example` 尾部与 `AppConfig.kt` |
| 搜索地址读**顶层 `searchUrl`**，发现地址读**顶层 `exploreUrl`**；`ruleSearch.url` 全库皆空，**没有回退** | `source/SourceHealth.kt` 的 `probe()`（`searchUrl` / `exploreUrl` 顶层读取；空 searchUrl 单列定档，本机 5,574 个源里 652 个两者都空） |

## 4. 与上游 App 的行为差异（导入后"看着不对"通常是这几条）

| 差异 | 事实 | 影响 |
| :--- | :--- | :--- |
| **段评仅详情层只读** | `ruleReview` 详情层已执行：`rules/RuleRunner.kt` 的 `reviews()` 按 `detailListRule` 取列表、`detailContentRule` 按内容协议解析（S0/C-03，2026-11-12）；统计层（`reviewSummaryUrl`/段落徽章）、回复层（`reply*`）与发帖/点赞/删除等写操作仍**零执行** | 21 条字段照存照备份；服务端可通过 API 读取段评详情列表，**阅读器已有段评浮层**（选中正文 → 段评 / 正文右键 → 段评，第三阶段接入）；段落徽章数、子评论、互动操作仍未实现。前端表单保留全部字段是为了"改存不丢配置" |
| **查词（字典）只有接口，没有阅读器入口** | 上游 `dictRule` 语义已实现：`rules/RuleRunner.kt` 的 `dict()` 取 `dictRule` → 选中文字填进 `urlRule` 的 `{{key}}` → `showRule` 出词条，没配规则（或只配一半）返回 `null`；`http/SourcesRoutes.kt` 的 `post("/dict")` 暴露 `POST /api/sources/{id}/dict`，无规则时回 400 `no_dict_rule` | 服务端能查词，但阅读器还没有「选中文字 → 查词」的入口（选中浮层目前是段评/笔记/复制这几项），也没有词条面板与词表管理；`dictRule` 随书源 payload 原样存，备份里以 `dictRule.json` 独立 section 出现（可单独跳过），不丢配置 |
| **没有 Android WebView** | 架构决定是纯 JVM + Rhino 沙箱；`webView: true` 只作为体检的**提示**参与分档（`source/SourceHealth.kt` 的 `probe()` 里 `wantsWebView`） | 需要真浏览器执行 JS 过挑战的站点（部分 SPA、带风控的站）在服务端跑不通；这类源在界面上会被判成 `needs_webview`，**不算坏** |
| **两个字段仍零执行（2026-11-13 起校验即告警）** | `ruleToc.preUpdateJs`、`ruleContent.webJs` 在后端没有执行点（后者是 Android WebView 取正文的入口）。`ruleToc.formatJs` 已执行，见 §3；`concurrentRate` 自 2026-12-01 起已执行（`rules/RuleHttp.kt:297` 收取 → `rules/SourceConcurrentRate.kt` 固定窗口 + 有预算等待，判据 `SourceConcurrentRateTest`），不再属于缺口 | 编辑器「校验」（`POST /api/sources/validate` → `source/SourceCodec.kt` 的 `scanIncompatibilities`）与导入完成提示都会列出这些 warnings；导入按最终去重书源回传，errors 仍只表示解析失败。preUpdateJs 本机库非空 36 条（其中 32 条只想调 `java.refreshTocUrl`/`reGetBook`）；手动「刷新目录」会重取详情并保存新 `tocUrl`，覆盖这类轮换地址的典型意图，但 preUpdateJs 脚本本身仍不执行。webJs 8 条 |
| **登录是五条路，不是一条** | 上游只有一个登录 WebView；这里是：填表 / 内置反向代理浏览器 / 拉起真浏览器抓取 / 粘贴 Cookie / 书签回传（`web/src/sources/SourceLoginModal.tsx`） | 书签与真浏览器抓取靠服务端 Cookie jar 按域归桶，跨域 Origin 由 `http/SourcesRoutes.kt` 的 `allowCookieSyncOrigin` 判 |
| **单用户，可选访问令牌** | 没有账号、登录页或用户会话；同源写保护由 `http/Guard.kt` 的 `ServerIdentity` + `isSameOriginIdentity()` 承担（Origin 的主机**与端口**都要等于服务自己的绑定身份）。可选 `LEGADO_ACCESS_TOKEN` 由 `http/AccessTokenGate.kt` 独立检查非回环请求，支持 Bearer 头或 `?token=`，回环请求放行 | 默认只绑 `127.0.0.1`。非回环绑定必须显式放行；未配置令牌时，局域网访问者可读改整库。令牌不是多用户权限或只读模式；反向代理还须控制谁能访问 |
| **凭据按域共享** | 一台机器一个 Cookie 罐，同域的书源共用（`cookie` 表 + `source_login_state`） | 删一条凭据会影响同域其它源，界面上必须这样说明 |
| **TTS 只有两副引擎** | 浏览器 `speechSynthesis` 与服务端 Edge-TTS 会话流（外加自定义 HTTP 参数一档）；不实现上游其它 TTS 后端 | Edge-TTS 握手要带匹配的 `Sec-MS-GEC-Version` 与 `muid` Cookie，微软改协议时改 `LEGADO_EDGE_TTS_CHROMIUM_VERSION` 免重编译 |

## 4.1 与上游的差异台账（S0 逐条收口）

| 差异 | 事实 | 影响 |
| :--- | :--- | :--- |
| **URL 分页占位 `<1,2,3>`（已对齐上游，2026-11-12）** | 上游 `model/analyzeRule/AnalyzeUrl.kt` 的 `pagePattern = <(.*)>`：组内按逗号切、越界取**最后一个**、段内空白裁掉。服务端 `rules/RuleHttp.kt` 的 `renderUrl()` → `rules/RuleUrlSupport.kt` 的 `selectPageSegments()` 逐条同语义，且与 `{{page}}`、`{{(page-1)*20}}` 共存（先替字面量与 JS 表达式，最后展开翻页段）；搜索/发现/RSS 三条链路都带页码（首页 page=1）。「这一栏能不能翻页」由 `rules/PagingRule.kt` 判定，语义照上游 `supportsPageSelection`（AST 认自由变量 `page`，绝不执行源脚本） | 按上游语义写的源（`...&page=<(1,2,3)>`）与按 `{{page}}` 写的源**都能翻页**。判据：`PagingSegmentTest`（端到端拿真实请求地址：空首段/第 N 段/越界取末/裁空白/与 `<key>`、`{{page}}` 共存/搜索逗号段/上游用例原样复算）、`PagingDetectionTest`（判定表含"不执行源脚本"安全用例）。此前本行与导入告警声称"不支持/不解析"，属文档漂移，已随 S0/C-02 撤销 |
| **目录 `formatJs`（核心语义已对齐上游，2026-11-29）** | 对照 `LegadoTeam/legado` 固定提交 `330e606c4d57e08adc056ff8ab7a4132c784da9a` 的 `BookChapterList.kt`：在最终去重、排序、编号之后，对每个 `BookChapter` 执行 `eval(formatJs, bindings)`；bindings 每章覆盖 `index`（1-based）、`chapter`、`title`，`gInt=0` 跨章保留。服务端 `chapter` 暴露 `index` / `title` / `url` / `isVolume` / `isVip` 五个上游共有字段，并扩展 `updateTime`；上游其他 `BookChapter` 字段与方法不在本轮范围。非 `null` / `undefined` 的直接返回值写标题；章址等变化通过 `chapter` 原地赋值；单章失败记录后继续；整批触发沙箱上限时保留已完成章节，未完成章节回退原目录。脚本字符串经 JSON 编码后进入既有 Rhino 沙箱；内部批次容器与收集器不暴露给源脚本，属性转换在受限 JS 上下文内完成：String/Number 按 Java setter 语义转换，布尔字段只接受原始 boolean。服务端由 `RuleRunner.formatTocChapters()` 实现 | 依赖目录二次加工的 6 条本机库源不再被静默忽略；标题、章址修改和后续章节均保留。判据：`RuleRunnerTest` 九项（最终顺序、直接返回值按上游 Rhino 对象语义转字符串、跨章 `gInt`、原地修改与单章异常、重绑定 `chapter`、循环引用与自定义 `toJSON` 只回写已知字段且不丢章节、整批超时保留已完成章节、String/Number 包装对象按 Java setter 语义转换、内部批次容器与收集器隔离）+ `SourceValidateWarningsTest` 一项（不再误报不执行） |
| **RSS/Atom 无列表规则直解（已支持，2026-11-12）** | 曾把"有 `ruleArticles`"当作可列目的前提；现在 `ruleArticles` 缺失/空白时由 `rules/RssFeedParser.kt` 直解标准 feed：RSS 语义照上游 `model/rss/RssParserDefault.kt`（item 边界、title/link/pubDate，取图优先级 media:thumbnail → enclosure(image/) → description 首图 → content:encoded 首图，空标题不列），Atom entry 为**扩展**（上游默认解析器只认 RSS item；取 alternate link、published/updated、summary/content）；link/image 归一复用规则路径的 `absolute()` | 现成 RSS/Atom 订阅地址**无需写任何规则即可列目**；返回的不是 feed 才报"没有配置 ruleArticles，也不是标准 RSS/Atom feed"。判据：`RssFeedParserTest`（字段映射/取图优先级/实体解码/null 与空表之分）+ `RssSubscriptionTest`（引擎端到端：RSS/Atom/空 feed/非 feed 报错）。界面"只看能读的"筛选与徽章措辞已同步；静态 `hasListRule` 口径不变（仍表示"有显式列表规则"，默认折叠保守处理） |
| **段评详情层只读（已支持，2026-11-12）** | 对齐原版 gedoor 详情层（借鉴仓 MD3 已把段评 stub）：`RuleRunner.reviews()` 执行 `reviewDetailUrl` → `detailListRule` 取节点 → 逐项 id/avatar/name/badge/content；`detailContentRule` 是内容协议，按 JSON 解析 text/img/audio/time/likeCount/replyCount/replyToName，非 JSON 回落纯文本；空内容丢弃、avatar 归一、`-` 前缀倒序、缺 `detailListRule` 明确报因。端点 `POST /api/books/reviews`（契约 161→162）。统计徽章/回复层/翻页/写操作不在本刀范围 | 配了 `ruleReview.detailListRule` 的书源，服务端可**只读**取段评详情（`POST /api/books/reviews`，传入解析后的详情地址）；**阅读器已接入该 API**（2026-11-14：段评浮层 = `features/reader/reviews/`，入口在选中浮层与正文右键，地址从书源 `reviewDetailUrl`/`reviewSummaryUrl` 读，没配规则的源平静提示「这个书源没有段评」而不是报错）。判据：`ChapterReviewTest`（字段映射/内容协议 JSON 与回落/纯图保留/倒序/缺规则报因，7 项）+ `ApiRoutesHttpTest`（路由 400/404）。导入告警与 §4/§6 文案已同步 |

## 4.2 本轮对照上游源码新增的两条待裁决差异（2026-12-24）

> 取证方式：下载 `LegadoTeam/legado` @ `330e606c4d57e08adc056ff8ab7a4132c784da9a` 全仓到
> `tmp/legado-330e606c…/`，逐文件读实现（下表引用**文件 + 符号**，按本文纪律不写行号）。
> 两条都是"我们能跑、但不等于上游"，且都会影响用户能感知的行为，故进台账而非只写注释。

| 差异 | 事实（上游实现） | 影响与处置 |
| :--- | :--- | :--- |
| **注册域是 16 条启发式表，不是完整 PSL** | 上游 `utils/NetworkUtils.kt` 的 `getSubDomain()` / `getSubDomainOrNull()` 调 `okhttp3.internal.publicsuffix.PublicSuffixDatabase.getEffectiveTldPlusOne()`；Cookie 桶（`help/http/CookieStore.kt` 的 `saveCookie()` / `getCookie()`）与登录头同站判定（`model/analyzeRule/AnalyzeUrl.kt` 的 `isLoginHeaderSite()`）都建立在它上面。我们只有 `RegistrableDomain.kt` 里手抄的 16 条多段后缀表 | **凭据外发面**：`github.io`、`blogspot.com`、`s3.amazonaws.com` 这类在 PSL 里本身就是公共后缀的名字，会被折成共享后缀——`alice.github.io` 与 `bob.github.io` 进同一个 Cookie 桶、互相被当同站带登录头。本仓未依赖 okhttp（`libs.versions.toml` 里的 okhttp/media3/glide 只是 JS 桥白名单用的坐标，未被任何模块声明），拿不到那份数据。**待裁决**：是否随包一份 public suffix 列表（新增数据资产 + 许可标注）。现状已由 `RegistrableDomainTest` 的「未收录的多段公共后缀会被过度折叠」钉住，落地那天该判据转红提示改预期 |
| **书架分组是单值 ID，上游是位掩码多分组** | 上游 `data/entities/BookGroup.kt` 的 `groupId` 默认 `0b1`，`data/dao/BookGroupDao.kt` 的 `getUnusedId()` 按位移取未用位、`isInRules()` 要求 2 的幂、`canAddGroup` 是 `count(*) < 63`，`books.group` 列按位与匹配（一本书可属多组），另有 `-1…-6`、`-11` 等内置智能分组。我们 `data/BookGroups.kt` 的 `createBookGroup()` 用 `max(group_id) + 1` 取号，`book_shelf.group_id` 只能存一个组 | **B1 边界兼容已落地（R33，2026-12-26，owner 批准）**：① **导出**（`backup/BackupExporter.kt` 的 `groupMasksFor()`）把本机组号按稳定顺序换算成位掩码幂（1,2,4,8…，最多 62 位；超出写 0）再写 `bookGroup.json.groupId` 与 `bookshelf.json.group`，本机 `max+1` 号（3、5、6…）不再被上游拆成多组；② **导入**（`backup/BackupImporter.kt`）精确组号（单 bit 或老格式单值）仍按 `importBookGroupsOn()` 的组名映射落到本机组；多分组位掩码（如 `group=3`）映射到 ≥2 个本机组时**降级落未分组**并计入 `BackupImportSummary.groupMaskDowngraded`、配 warnings（Q4 口径 b，不再静默落 0）；负数组（内置智能分组）跳过并计入 `groupVirtualSkipped`；③ **换源保留分组**（`data/BookDao.kt` 的 `switchBookshelf()`）：旧实现漏写 `group_id`，换源后书掉回未分组；现在新行照抄旧行 `group_id`（对齐上游 `Book.migrateTo()` 语义），ON CONFLICT 更新也同步 `group_id`。**仍未支持的**（B2 多分组对齐，属 schema 语义 + 数据迁移，按 `AGENTS.md §四` 需另行批准）：一书多组（位掩码多 bit）、内置虚拟分组、分组元数据字段；**当前不得宣称与上游分组语义完全兼容**。判据：`SwitchSourceMigrationTest`「换源保留分组」+ `BackupImportTest`「多 bit 分组掩码降级计数」 |

### 4.2.1 真机样本执行结果（2026-10-01-V2425A，2026-12-24）

样本来自手机 Legado 2425 导出，登记与计数见 `compat-samples.md` §2 第 5–6 行；执行命令
`node tools/verify/backup-real-sample-check.mjs <样本>`，81 项判据全通过。三条**新事实**：

| 事实 | 证据 | 影响 |
| :--- | :--- | :--- |
| `durChapterPos` 是**首行字符索引**，不是百分比 | 上游 `data/entities/Book.kt` 该字段注释「当前阅读的进度(首行字符的索引位置)」；真机 82 本里 10 本取值 >100（最大 4482） | 我们 `char_offset` 与之同概念，往返逐值一致（判据「导出书架身份、元数据、进度、分组与样本一致」）。规格 §4 里「`charOffset` 是否比上游 `startText/startTextOffset` 更值」的这一半有了现场依据：**页内位置我们存对了**；该包里 `startText` / `startTextOffset` 82/82 全缺 |
| 该版本备份的 82 本**没有** `bookSourceType`，但有 **`type` 位掩码**；书架类型**未被承接** | 书架 82/82 无 `bookSourceType`、82/82 带 `type`（取值 8/24/64/80/264/776） | 别把「没掉书」当成类型兼容：现行导入 `BackupImporter.shelfOf()` 白名单逐字段读取，不读 `type`，`book_shelf` 也没有该列，音频书会按文本处理（见 `docs/engineering/audit/BACKUP_MATRIX.md` §3）。`LegacyBackup.toNewSourceJson()` 的 `bookSourceType=="AUDIO"→1` 只处理旧**书源**对象，与此处书架 `type` 无关，`toNewShelfJson()` 也不读它。本包 82 本全进、进度 82 条全采用只证明书架与进度未掉。 |
| 书源同 ID 去重减少 **1,870 条**（7,441 → 5,571 个 ID；1,126 组） | 样本导入计数 + 36 MB 恢复留档（12 个留档文件） | 冲突组内共 **2,996 条**原始书源版本（1,126 组）全部进留档；「同名/同址多版本书源」不是假想问题：归一化去重与版本留档必须保留，不能简化成"后者覆盖前者" |

真机包里还有**阅读统计**两个条目我们只留档、不承接：`readRecord.json` 632 行（按书 + 设备聚合，
累计约 34.4 小时）与 `readRecordDetail.json` 526 行（日期跨度 2026-05-28 → 2026-10-01，
该版本 `readWords` 全为 0）。字段是 `bookName/bookAuthor/deviceId/durChapterIndex/durChapterTitle/lastRead/readTime`，
**没有 `bookUrl` / `origin`**（与 `bookmark.json` 同一个坑）。按「书名 + 作者」能匹配到该包书架的只有
**61 / 632 行** —— 其余 571 行按「书名 + 作者」匹配不到该包书架（可能早已删除、改名或同书信息不同，未逐条核验）；即使实现导入也未必能全部落位。
结论：**要不要承接阅读统计**是产品判断（收益只有约一成行能落进统计页），不是兼容性缺口；
按 `AGENTS.md §四` 需先立项，再同时动 `backup/` 与 `data/reading_log` 两侧。

**该样本没有证明的**（别引用成"已支持"）：手机 App 反向恢复我们导出包的真机验证（只在服务端实例之间往返）；
书源订阅的导入或更新（样本 23 个条目里**没有** `sourceSub.json`，脚本只覆盖了空订阅不留历史留档）；
`bookmark.json` 承接（该包**不含**书签条目）；加密码备份（该包未加密）；本地书与封面文件；WebDAV 通道；
书架 `type` 位掩码（导入不承接，音频书类型仍是已知缺口）；
以及 §4.2 的两条待裁决差异 —— 尤其分组：该用户 `group` 只出现 0/1/8（**没有**跨组书籍），
所以本样本**测不出**分组位掩码错乱，风险仍在，不得因"样本通过"改口。

## 5. 归属、许可与随包数据（"哪些内容是我们的"）

| 内容 | 归属 | 依据 |
| :--- | :--- | :--- |
| `app/`、`web/` 全部代码 | **本项目自写**。上游是**语义参照**：规则 DSL 求值口径、`checkKeyWord` 体检方式、书源字段分组 | `README.md` 末段「不是 fork，代码全部自写」；语义参照基准 `LegadoTeam/legado`（固定提交见 §1.1；`gedoor/legado` 仅来源署名） |
| **LICENSE = GPL-3.0-or-later** | 继承自上游规则生态的许可口径，**不是可选项**：本项目读的是 Legado 书源格式，README/package.json 的 license 字段与 LICENSE 文件三处必须同号（由 `tools/verify/opensource-hygiene-check.mjs` 核） | `LICENSE`、`package.json` |
| 随包的 **26 条 TXT 分章规则**（`app/src/main/resources/assets/txtTocRule.json`） | **来自上游默认表**（不是我们写的），逐条按 Kotlin 侧语义对齐；用户自建的规则另存、可删 | `localbook/TxtTocRule.kt`（"内置那 26 条来自上游"）、`delete()`（随包那 26 条删不掉） |
| 备份包加解密口径 | **逐字照上游** `help/storage/BackupAES.kt`：`AES/ECB/PKCS5Padding`，密钥 = 密码 MD5 的**小写十六进制串前 16 个字符**的 ASCII 字节（不是 16 字节摘要） | `backup/BackupImporter.kt` 的 `BackupAes`（`keyOf` / `decryptBase64`） |
| 打分选规则口径 | 照抄上游 `TextFile.getTocRule()`：同一份正文逐条跑、只比命中条数、"多不出 N 条就不换"；我们额外补了"开头那一章被吞成前言"的排除 | `localbook/TxtTocRule.kt` 的 `getTocRule()` / `missesFirstHeading()`（开头章节漏判） |
| `hectorqin/reader` | **不得引入任何代码**（AGPL-3.0 的网络服务条款与本项目 GPL-3.0 不等价），只作交互参考 | `README.md` 末段参照表 |
| 第三方**依赖**（不是我们写的，许可证各异，构建时按坐标拉取） | Jsoup（HTML 选择）、`com.jayway.jsonpath`（JSONPath）、`cn.wanghaomiao.xpath`（XPath）、Rhino（JS 沙箱）、Ktor 3.4 + CIO、kotlinx-serialization、SQLite JDBC、Vite / React 19 / workbox | 坐标在 `app/build.gradle` 与 `web/package.json`；界面「关于」页另列一份给人看的名单（`web/src/pages/AboutPage.tsx` 的 `THIRD_PARTY` / `REFERENCED`） |
| 第三方**运行时服务**：Edge-TTS 走微软公开合成端点 | 属于外部服务调用，**仓库不含其代码**；握手版本可用环境变量改（微软改协议时免重编译） | `LEGADO_EDGE_TTS_CHROMIUM_VERSION`（见 `.env.example` 尾部） |
| 书源内容本身 | **仓库不含任何书源与书籍内容** | 实测：跟踪文件里出现的外部站点全是 `example.com` / `src1.com` 这类占位域（`git grep -o -E "https?://…"`），跑不出结果属于预期 |

## 6. 已知的"跑不通"，说清楚而不是藏起来

1. **需要执行 JS 过挑战/风控的站点**：服务端没有真浏览器，正文与目录都可能拿不到 → 体检给 `needs_webview`（§4 第一条），不是停用的理由。
2. **`ruleReview` 类书源的统计/回复/互动**：段评详情列表已只读支持（§4.1），但段落徽章数、子评论与发帖/点赞仍为空（§4）。
3. **依赖白名单外 Java 类的 `jsLib`**：`Packages` / `JavaImporter` 只提供声明的类，Java 反射被禁用；取不到的类表现为 `undefined`，通常是某个字段恒空而不是报错。
4. **顶层没配 `searchUrl` 的源**：只能当发现页用，界面单列「未配搜索」一档，**不计入"连不上"**，也不参与一键停用/删除；`bookSourceUrl` 不是 HTTP/HTTPS 的源仍实跑搜索，其他检查通过但源地址无法校验时单列「无法校验」（`uncheckable`），同样不进失效集合（`source/SourceHealth.kt` 的 `probe()`、`web/src/lib/sourceGrouping.ts`）。
5. **纯前端渲染的登录页**：内置反代浏览器帮不上（表单挂在框架里、或先要过挑战），要改填表或粘 Cookie。
6. **跨书源的"同一本书"身份**：只能是书名 + 作者，章节坐标只能是标题 —— 换源时 `sourceId + bookUrl` 两个都会变。这条目前只在前端有实现与判据，服务端侧没有对应实现。
7. **`java.t2s` / `java.s2t`（繁简转换）已实现**（2026-11-16）：表与前端「简繁转换」设置同一份（OpenCC，`tools/gen-script-dict.mjs` 生成 `rules/ScriptConvert.kt` 用的 `/dict/opencc.txt`），词组最长匹配 + s2t 收尾过台港字形表。此前为零实现：脚本调用直接失败，依赖它做繁简转换的正文/目录规则整章拿不到。2026-11-13 按本机 5,600 条源实测：30 / 7 条源使用（11 条在 `ruleContent` 正文级）；证据与计数口径见 `docs/research/研究-书源JS与字段缺口实测-2026-11-13.md`。
8. **备份导入仍有字段未保留**：书源 `customOrder` 与分组 `order` 已映射到 `sort_order`，本机已有排序优先保留；替换规则 `scopeSource` 布尔标记仍未保留（它控制上游书源导入时的 JSON 替换，不是 `scope` / `excludeScope` 的书源范围筛选）。字段级矩阵见 `docs/engineering/audit/BACKUP_MATRIX.md` §4。
9. **批量取正文（`ruleContent.contentBatch` / `maxBatchSize`）只透传、不执行**（2026-12-10 收口）：字段会原样进 JS（`source.ruleContent.contentBatch` 读得到），但服务端既不会拿一批章节去调脚本，也没有上游那个 `java.cacheContent(chapter, content)` 回存桥 —— 脚本里调它得到 `undefined`，依赖它的源会取不到正文。导入时会点名告警。上游是 2026-09-07 才引入（PR #1184），本机 7,441 条源里这两个字段目前 0 条。判据：`RuleRunnerExtendedTest`「contentBatch is passed through to JS but cacheContent is not implemented」与 `SourceCodecTest`「warns about contentBatch being passed through but never executed」。

### 6.1 字段级：配了也不执行

下面这些字段**能导入、能在编辑器里改、也原样存着**，但服务端没有任何读取点。语料数是 7,441 条真实书源里
该字段有非空值的源数（2026-12-08 实测，口径见 `docs/research/研究-书源字段全量对账-2026-12-08.md`）。

| 字段 | 语料 | 为什么不动 |
| --- | --- | --- |
| `enabledCookieJar` | 3,741 | Cookie 由 `RuleHttp` 的 Cookie 追踪统一处理，不按源区分；该开关不生效 |
| `respondTime` | 7,000 | 体检结果写在独立的 `source_health` 表（数据面 `data/SourceHealthResults.kt`），不回写书源 JSON |
| `downloadUrls` | 223 | 客户端「下载全本」规则，服务端没有下载队列（按章缓存是另一套语义；导入会告警） |
| `canReName` | 169 | 客户端允许重命名书名的开关（服务端不限制重命名，导入会告警） |
| `coverDecodeJs` | 1 | 无读取点 |
| `eventListener` | 1 | Android 生命周期钩子，服务端无对应阶段 |
| `customButton` | 1 | 客户端自定义按钮 |

另外两个字段**有意不读**，不算缺口：`variableComment`（给用户看的注释）与 `lastUpdateTime`（元数据）。

**已收口**（2026-12-09）：`enabledExplore`（181 源显式 `false`）不再属于本表——发现页源列表
（`BookSources.listExploreSourcesFromDb`）已加谓词 `coalesce(json_extract(payload, '$.enabledExplore'), 1) <> 0`
（缺省 true，与上游字段默认值一致），判据见 `DatabaseTest`「discovery listing skips sources with enabledExplore false」。
另 `downloadUrls` / `canReName` 两个客户端字段仍不执行，但导入时已逐条点名告警
（`SourceCodec.scanIncompatibilities`，判据 `SourceRepositoryTest`「导入回传客户端专属字段告警」）。
`bookUrlPattern` 已于 2026-12-20 收口：`POST /api/bookshelf/from-url` 按显式 `sourceId`、
URL 尾部 `,{"origin":...}` 参数、同站点启用书源、声明了非空且非 `NONE` 的 `bookUrlPattern`
启用书源的顺序匹配；正则按 Kotlin/JVM `Regex` 完整匹配，非法正则会给出告警并跳过。
匹配受字符读取预算约束：单条正则 25,000 次、整次匹配 100,000 次；
候选详情按书源顺序逐个尝试，首个成功即加入书架。匹配后、发起网络请求前先按
`sourceId + bookUrl` 复合书架身份查重，命中既有条目时直接返回且不抓取详情；
同一 `bookUrl` 挂在其他书源下仍是独立条目。细节见
`BookUrlSourceMatcher`、`BookUrlImportUseCase` 与 `BookUrlImportRoutes`。
`isPay`（23 源）也已不再属于本表：`RuleRunner.chaptersImpl` 按与 `isVip` 相同的布尔语义读取
（取不到 / `null` / `false` / `0` / `""` 都算非付费），并随章节 JSON 输出；目录元数据三件套
（`isVolume` / `isVip` / `isPay` / `updateTime`）的**规则取值**判据见 `CompatGoldenTest`
「toc 目录元数据：isVolume、isVip、isPay、updateTime 规则取值（L2）」。

### 6.2 `loginCheckJs` 的语义错位（2026-12-26 对照上游 330e606 坐实；R35 已落地 A + B 最小件）

对照 `LegadoTeam/legado` @ `330e606c4d57e08adc056ff8ab7a4132c784da9a`（非 README，`git show` 实取）：

- 上游把 `loginCheckJs` 当**响应改写器**，不是登录态探测：`model/webBook/WebBook.kt` 在取详情/目录/正文的同构六处里，每次拿到响应后 `analyzeUrl.evalJS(checkJs, strResponse) as StrResponse`，改写失败路径判 `code()==500` 即登录失效；脚本绑定来自 `model/analyzeRule/AnalyzeUrl.kt` 的 `evalJS`（`java/baseUrl/cookie/cache/page/key/speakText/book/source/result`）。官方默认源样例 `assets/defaultData/bookSources.json` 首行即 `var strRes = result`，靠 `java.connect` 刷新 token 后重新请求。
- 本地只有 `rules/RuleLogin.kt` 的 `checkLoginStatus` 读了 `loginCheckJs`，且**当作布尔判定**（`jsSandbox.eval(loginCheckJs, mapOf("sourceId","baseUrl"), …)`，缺 `result` 绑定）；官方样例首行 `var strRes = result` 会直接 `ReferenceError`，已登录源被误报「未登录」。
- 本地抓取链路（`rules/RuleRunner.kt` 的 `fetch`/`fetchUrl`/`chapters`/`content`）**没有** `loginCheckJs` 响应改写钩子：官方的「301/登录失效 → 刷新登录 → 重新请求」机制在服务端不生效。
- 语料影响面：7,441 条源里 67 条 `loginCheckJs` 非空（`docs/research/研究-书源字段全量对账-2026-12-08.md:50`）。

判定为**规则运行时语义**级差异，按 `docs/ai/01` 先出方案等批，暂不实施：

- **方案 A（对齐上游，推荐）**：在抓取链路每跳后以 `result`=该跳响应执行 `loginCheckJs`，`code()==500`/改写失败时刷新登录重请；正文/目录/搜索多链路、跨域、高风险，须批。
- **方案 B（最小）**：`checkLoginStatus` 补 `result` 绑定（对 `loginUrl`/`bookSourceUrl` 发一次探测请求作 `result`），让官方样例至少可跑；属「本地探测、上游无对等形态」的自研，须写明与上游语义差异。
- **落地（R35，2026-12-26，commit `8218b713`）**：A + B 最小件均已实现——`RuleRunner.fetchDetailed` 出口对配了 `loginCheckJs` 的源执行响应改写（`result` = 当次响应视图，返回响应对象则用其 body/status；改写后 `statusCode()==500` 执行一次 `login()` 后重发一次；`java.get/java.connect` 自递归由线程本地深度旗标挡住；未配的源零行为变更）；`checkLoginStatus` 探测响应绑 `result` 并认 500 为失效。回归 `LoginCheckRewriteTest` 6 例；详见 `docs/research/2026-12-26-R35-loginCheckJs改写器对齐实现.md`。未做真机登录源验证。

## 7. 想验证某条说法，跑这三条

```bash
# ① 某个字段服务端到底读不读
git grep -rn "<字段名>" app/src/main/kotlin | wc -l
# ② 体检档位是怎么定的（不发请求就定档的那一段）
grep -n "explore_only\|no_search" app/src/main/kotlin/io/legado/source/SourceHealth.kt
# ③ 前端判据（本文每条差异都有对应测试）
npx tsx web/test/run-all.ts
```

> **文件名注记（2026-12-25）**：本文上文按行号引用 `data/BookGroups.kt` 等旧平实名处，该文件已按官方 `data/dao` 命名恢复为 `data/BookGroupDao.kt`（同批恢复：`BookDao.kt`/`BookSourceDao.kt`/`RssSourceDao.kt`/`ReplaceRuleDao.kt`/`CookieDao.kt`/`BookChapterDao.kt`；`BookContentCache.kt` 无官方对等、不变）。历史行文不追改，按本注记换算。
