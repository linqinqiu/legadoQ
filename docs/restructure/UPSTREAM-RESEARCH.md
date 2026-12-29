# UPSTREAM-RESEARCH：Legado 上游仓库清单与架构复核（2026-12-29）

**审计人：** 统筹 Agent（原 A 研究 Agent 因 LLM 端点 524 中断，统筹接手并重新核验）
**方法：** GitHub API（元数据/Release/分支/comparison，16:45–17:xx 抓取，存 `work/api/`）+ ghproxy 克隆（12 仓全量或 depth=30）+ LICENSE 文件实读。**未编译、未运行测试。**

## 0. 相对前夜 03-生态索引的更正（必须替换旧结论）

| 项 | 前夜 03 | 今日核验（A 级） |
|---|---|---|
| **gedoor/legado 性质** | 「原版 Android 项目，规则/数据/阅读器的主要语义来源」 | **主分支仅含 `README.md` + `公告链接.png`**：README 为侵权公告，声明已「删除项目内容」；`main@9bb05692`、`pushed_at=2026-05-27`。**已不能作为源码参照**。主线语义来源 = `LegadoTeam/legado` |
| LegadoTeam/legado master | 259f1621 | **948e54093a5efb169d466313f975dbab7b075d56**（pushed 2026-12-29，今日 10:22 +08）。259f162→948e5409 共 **7 个新提交**：#1610 Cronet 订阅 MP4、#1441 听书控件/大屏分栏、#1609 订阅未读修复、#1608 发布修复、3 个依赖升级（bouncycastle/kotlin_ksp/@vueuse）——均维护性，不影响 G1/G2 |
| joestar817/legado_NG | c3d1d87 | **f5f13beb27…**（pushed 2026-12-28，c3d1d87→f5f13be +4 提交） |
| MD3 子模块许可 | 未核 | miuix = **Apache-2.0**；mochi-compose = **Apache-2.0**；COUI-Kit = **许可证文件抓取为空（未核验）**；`.gitmodules` 指向 `HapeLee/miuix`(branch legado/glass-tab-sampling)、`HapeLee/COUI-Kit`、`HapeLee/mochi-compose` |
| GEd520/legados | 「HEAD 停在 07-12」 | main@**e8cbc5fd9d**，pushed 2026-11-23，Release `bata-3.26.112318`(最新版)；前夜判断已被新 push 推翻 |
| youfengknight/Legado_Max | 404 | **仍 404（未核验）**，不引用 |
| StarGazer114/legado-web-server | 8547b6e | 不变（8547b6e，3 提交，pushed 2026-12-23） |

## 1. 仓库清单（检查日期 2026-12-29，API 抓取 16:45 +08，HEAD 来自克隆/API）

| 仓库 | 分支/HEAD | pushed | 语言/构建 | 许可证 | fork 关系 | 最新 Release（API） | 规模（克隆文件数） |
|---|---|---|---|---|---|---|---|
| LegadoTeam/legado | master / `948e54093a5efb169d466313f975dbab7b075d56` | 12-29 | Kotlin / Gradle（kotlin 2.5.0, ktor 3.6.0） | GPL-3.0 | 无 | beta `legado_app_3.26122910`（beta 滚动）；`3.26122721`(12-27)、`3.26122604` | 1,866 .kt/.java（app+modules） |
| gedoor/legado | main / `9bb0569269ed557753fc3866250970de6d454fcf` | 05-27 | —（公告仓库） | API null（LICENSE 文件前夜核为 GPL-3.0） | 无 | 无 | 2 文件 |
| Luoyacheng/legado-E（Sigma 系） | main / `e5df4aa2af…` | 12-28 | Kotlin / Gradle | GPL-3.0 | 无 | beta `legado_app_3.26.122502` | 1,945 |
| joestar817/legado_NG | main / `f5f13beb27…` | 12-28 | Kotlin / Gradle | GPL-3.0 | fork legado-E | beta `legado_ng_3.26.12280719` | 4,449（含 plugins/、modules/quickjs-sandbox） |
| rimvoid/legado | main / `e111bf6661…` | 09-24 | Kotlin / Gradle | GPL-3.0 | fork legado-E | `archive-v3-3.26.09242230`（阅读 Archive 第十五版） | 3,155 |
| refgd/legado | own / `accef33f04…` | 06-21 | Kotlin / Gradle | GPL-3.0 | fork rimvoid | `3.26.062203` | 2,161 |
| Suml-1/Legado_Max | main / `e60567421f…` | 12-27 | Kotlin / Gradle | GPL-3.0 | fork legado-E | `beta-3.26.122713` | 3,065 |
| GEd520/legados | main / `e8cbc5fd9d…` | 11-23 | Kotlin / Gradle | GPL-3.0 | 无 | `bata-3.26.112318`（最新版） | 2,454 |
| HapeLee/legado-with-MD3 | main / `a23a34594c…` | 12-28 | Kotlin / Gradle（3 个 UI 子模块） | GPL-3.0（子模块 Apache-2.0/Apache-2.0/未核） | 无 | `3.26.34` | 3,888（含 661 测试） |
| skybbk1001/legadoT | master / `7a1aa865cf…` | 12-11 | Kotlin / Gradle（KMP shared，仅 Android target） | GPL-3.0 | fork gedoor | beta `legado_app_3.26.121113` | 2,358 |
| CCSSNE/legadoC | own / `c1b07f0760…` | 12-18 | Kotlin / Gradle | **NOASSERTION（自制 GPL-PLUS）→ 不合入** | 无 | `v3.26.121715` | 2,737 |
| mgz0227/legado-Harmony | main / `7419807075…` | 10-26 | ArkTS/hvigor 壳 | GPL-3.0 | 无 | `V1.0.6.218` | 147（**无应用源码**） |
| StarGazer114/legado-web-server | main / `8547b6eab3…` | 12-23 | Kotlin / Gradle（kotlin 2.1.21, ktor 3.1.3, rhino 1.8.0） | GPL-3.0 | 无 | 无 | 191 .kt/.java（server 84 + core-rhino 31 + core-book 76） |
| youfengknight/Legado_Max | — | — | — | — | — | — | **404 未核验** |

**数据库技术：** Legado 系全部为 Android **Room**（`app/schemas/io.legado.app.data.AppDatabase/*.json` 可见）；StarGazer 候选的数据层技术本轮**未核验**；LegadoQ 为自研 SQLite（26 业务表 + 13 遗留 devhub 表，见 PROJECT-AUDIT）。

## 2. 架构（LegadoTeam/legado@948e5409 实测）

```
LegadoTeam/legado/
  app/                       Android 应用（Kotlin，1,866 .kt/.java 含 modules）
    src/main/java/io/legado/app/
      App.kt                  Application
      api/                   HTTP API 定义
      base/                  基类
      constant/              常量/正则（AppPattern 等）
      data/                  Room entities/dao（含 entities/rule 规则实体）
      model/                 领域模型与核心流程
        analyzeRule/         规则解析执行（14 文件 5,213 行）
        webBook/             在线书：搜索/详情/目录/正文/列表（WebBook, BookInfo, BookChapterList, BookContent, BookList, SearchModel）
        localBook/           本地书：EpubFile/TextFile/UmdFile/MobiFile/PdfFile/BaseLocalBookParse
        rss/ similarity/ login/ jsSource/ remote/ audio…/ AutoTask*/ReadBook/ReadAloud/ReadManga/VideoPlay
      help/                  辅助层：book/(BookHelp, ContentProcessor)、http/(OkHttpUtils, CookieManager, Cronet…)、storage/(Backup, Restore, BackupAES, ImportOldData, ReadRecordBackup…)、rhino、webView、source、crypto、glide、exoplayer…
      service/ receiver/ ui/ utils/ web/(Android 端内嵌 Web 服务) lib/
    src/test/ + src/androidTest/   586 测试文件（JUnit + Robolectric/设备）
  modules/
    rhino/                   `com.script.**`：Rhino JS 引擎封装/沙箱（31 文件 7,958 行；官方用 HtmlUnit fork of Rhino）
    book/                    `me.ag2s.epublib` / `me.ag2s.umdlib` 等（78 .java/.kt；81 UMD 模板/DTD/NOTE 资源）
    web/                     Web 前端（Vue 3 + vite + pnpm；Android 内置 web 界面）
  third_party/maven/         外部 maven 依赖声明
  gradle/ gradle.properties build.gradle settings.gradle
```

**主要调用链（按 04 清单与目录结构，静态核对）：**
- 书源规则 → `model/analyzeRule/AnalyzeUrl`（URL 规则）→ `help/http/OkHttpUtils`（含 CookieManager、重试策略）→ `model/analyzeRule/AnalyzeRule`（CSS/XPath/JSONPath/Regex + `@js:` → `com.script.RhinoScriptEngine`）→ `model/webBook/WebBook`（搜索/发现/详情/目录/正文）+ `help/book/BookHelp/ContentProcessor`（内容处理）。
- 本地书：`model/localBook/LocalBook` → `EpubFile/TextFile/UmdFile/PdfFile` → `modules/book`（epublib/umdlib）。
- 备份：`help/storage/Backup/Restore/BackupAES/ImportOldData` ↔ Room 实体。
- 持久化：Room（entities/dao）唯一写路径。
- 候选 StarGazer：`server/`（io.legado.app.{api,constant,data,domain,exception,feature,help,lib,model,utils}，Ktor CIO）+ `core-rhino`（同官方 com.script）+ `core-book`（同官方 me.ag2s 53/78 字节同）+ `frontend`（Vue/vite/pnpm）——是「服务器化移植」，不是官方分支。

## 3. 分支差异分析（文件级粗统计：相对父基线独有的文件数 + 关键目录；A 级为文件存在，语义为推断）

| 分支 | 相对基线独有文件 | 关键增量（实测目录/文件） | 演进与继承判断（风险） |
|---|---|---|---|
| legado-E (Sigma 系) | 基线本身 1,945 | 主线 + 视频/WebView 池/JS 扩展（前夜 C 报告，B 级） | **主线已基本吸收**；作为 Android 增量参考，不作 JVM 来源 |
| legado_NG | +2,866 vs legado-E | `modules/quickjs-sandbox`、`modules/{pet-api,effect-theme-api,book,rhino,web}`、**`plugins/`**（pet-blue-fish、pet-gugugaga、pet-layered、theme-* 10+）、`app/src/test/java` 610 文件 | 唯一有**插件机制 + 大量测试**的分支。QuickJS 用 AIDL 进程隔离（前夜 B 级）；**值得研究**：测试组织/隔离/取消/超时；**不继承**：AIDL、JS 语义（非 Rhino） |
| Suml-1/Legado_Max | +1,200 vs legado-E | `modules/rhino/src/main` 16 独有、app 599 java、docs/archive/skills | MAX 之一不是唯一；Rhino JS 书源如真有改动，必须逐文件 diff 后再评估，暂列参考 |
| rimvoid/legado | +1,324 vs legado-E | app 648 java + 229 test、`tools/reader-templates/{minecraft,lord-of-mysteries,asuka}` | EPUB/DoH/主题模板等（前夜 B 级）；活跃度低（pushed 09-24）；参考 |
| refgd/legado | +245 vs legado-E | app 93 java | rimvoid 的旧 fork；不优先 |
| GEd520/legados | +525 vs legado-E | app 212 java | 同源；Release 2026-11-23；「最新版」称谓不可信于质量判断；参考 |
| HapeLee/legado-with-MD3 | +2,603 vs legado-E | **`app/src/main/java/io/legado/app/web/KtorServer.kt`** + controller；`modules/{coui,miuix,mochi}` 三 UI 子模块；`app/src/comic/java`；661 测试 | 唯一把 Android 内嵌 Web 服务迁到 **Ktor CIO** 的方向；仍是 Android；**只作 Ktor 迁入参考**；子模块许可 Apache-2.0×2 + COUI 未核 |
| skybbk1001/legadoT | 相对 gedoor：2,357（godoor 仅 2 文件，无意义） | `shared/src/commonMain/kotlin`（KMP commonMain，154 文件）、`modules/rhino/src/commonMain` 18 文件 | 「跨平台」只有 Android target + commonMain 抽层；无桌面/独立服务端；参考分层，不当作可运行多端 |
| CCSSNE/legadoC | +833 vs legado-E | app 361 java | 自制 GPL-PLUS + 眼动翻页；**不复制** |
| mgz0227/legado-Harmony | 147 文件、**0 应用源码** | 仅构建壳/图片/workflow | 不可继承 |
| StarGazer（JVM 候选） | 191 .kt/.java | 见 UPSTREAM-SOURCE-MAP | 第三方便携移植（3 提交、12-23 创建、测试仅 6 文件、版本落后）；G1 隔离候选，非「标准上游」 |
| gedoor/legado（原版） | 2 文件 | 公告 + 图片 | **已无源码，不作来源** |

**未决/未核验：** 各分支与主线 merge-base（API compare 只取了 legado_NG 的 c3d1d87→f5f13be=+4；其余分支的提交级领先落后未逐一取）；上面「关键增量」中除目录存在外的语义描述多来自前夜 C/D 报告（B/C 级），需要用到哪条就在 G1/G2 现场对文件。

## 4. Android 专属 vs JVM 可移植分层

| 层 | Android 耦合程度（实测 android import 文件数） | 对 Ktor 桌面/Web 的含义 |
|---|---|---|
| `app/ui`、service/receiver、App.kt、web(内嵌 HTTP 服务) | 全部 Android（Compose/View/Service） | 不可移植；只作 UX/行为参考 |
| Room entities/dao（`data/`） | 全部 Android（Room 注解/Context） | 仅**字段语义/JSON 默认值/规则优先级**可对齐（兼容实现），不搬类 |
| `model/analyzeRule` | 8/14 文件 import android（TextUtils、Annotation 等） | 可 JVM 化（候选已做）；需剥离点明确 |
| `modules/rhino` / `com.script` | 3/30 文件（android.util.Log 等） | 最接近纯 JVM；候选 31 文件即由此改写 |
| `model/webBook` + `help/book` | 6/19 文件 | 与实体/网络/JS 强耦合，需适配层 |
| `model/localBook` + `modules/book` | 29 文件（主要 Android zip/Pdf） | epublib/umdlib 核心（53/78 字节同）可移植；Android zip 同替 |
| `help/http` | 8/24 文件（Cronet/WebView/CookieManager Android） | OkHttp 系；与当前 JDK HttpClient 栈不同，除非必要不换 |
| `help/storage` | 7/14 文件（MediaStore/SAF） | 备份格式/字段语义可借，Android 存储 API 不搬 |
| `modules/web`（Vue） | 纯 Web | 与当前 React 前端不同栈，仅参考 |

## 5. 未核验 / 未做

- Release 全量核对（只取列表首位/前三条）；GEd520 标签↔分支对应；COUI-Kit 许可证；merge-base 与提交级领先落后（除 NG 外）；StarGazer 数据层技术；编译/测试运行；legadoC `own`/`main` 关系。
- 克隆为 ghproxy 通道（深度 30，滚动头部），各分支非同一时刻快照；断言行级差异时须重新以 SHA 定版。
