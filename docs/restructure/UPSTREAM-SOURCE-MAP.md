# UPSTREAM-SOURCE-MAP：上游源码可复用性深挖（文件级）

**时间：** 2026-12-29 ~18:40（Asia/Shanghai）
**审计人：** 统筹 Agent（原 B 研究 Agent 因 LLM 端点 524 中断，统筹接手并重新统计，勿引用前夜数字）
**口径：** 官方 = `LegadoTeam/legado` master @ `948e54093a5efb169d466313f975dbab7b075d56`（沙箱全量克隆，含 330e606 历史）；候选 = `StarGazer114/legado-web-server` @ `8547b6eab37cd5eca683722f416e9ff071e3f01b`（3 提交，2026-12-23 创建）。**本报告所有数字为 12-29 现场重新统计；未编译、未运行任何测试。**

## 0. 版本基线

| 项 | 官方 LegadoTeam@948e5409 | 候选 StarGazer@8547b6e |
|---|---|---|
| LICENSE | GPL-3.0（GNU GPL v3 全文） | GPL-3.0（同文本） |
| 构建 | Gradle，kotlin 2.5.0，ktor 3.6.0；Rhino 依赖注释「HtmlUnit fork of Rhino」 | Gradle，kotlin 2.1.21，ktor 3.1.3，org.mozilla:rhino 1.8.0 |
| 文件头 | 源码无逐文件许可头（首行即 `package`） | 同样无逐文件头 |
| 顶层 | app/、modules/{book,rhino,web}、third_party/、gradle | server/、core-book/、core-rhino/、frontend/ |
| 测试 | 586 个 src/test + androidTest 文件 | 6 个 server/src/test 文件 |

## 1. 六大领域文件级盘点（官方 vs 候选，同名 .kt/.java 按 sha256 比对）

| 领域 | 官方文件/行数(android import 文件数) | 候选文件 | 同 | 差 | 官方独有 | 候选独有 |
|---|---|---|---|---|---|---|
| 规则选择器 `analyzeRule/` | 14 文件 / 5,213 行（8 个含 android import） | 11 | **3** | 8 | 3（AnalyzeUrlNetworkOptions、ReviewRuleParser、SourceHtmlParser） | 0 |
| Rhino JS 沙箱 `modules/rhino` ↔ `core-rhino` | 31 文件（30 .kt/.java + 1 xml）/ 7,958 行（3 个 android） | 31 | **3** | 13 | 14（XML* 5 个、XmlNode/XmlProcessor、Namespace/QName、ConcurrentNativeObject、CatchableNativeJavaObject、RhinoContextElement 等） | 15（ScriptEngine/Invocable/Compilable/ScriptContext/SimpleBindings… 自写 javax.script 适配 13 个 + RhinoContextFactory、VMBridgeReflect、RhinoTopLevel） |
| 在线书 `webBook/` + `help/book/` | 19 文件 / 5,072 行（6 个 android） | 3 | 0 | 3（WebBook/BookHelp/ContentProcessor 均改写） | 16（BookInfo/BookChapterList/BookContent/BookList/SearchModel/ContentHelp/ResourceCacheFiles…） | 0 |
| 本地书 `localBook/` | 13 文件（android 29 个含 modules/book） | 1（LocalBook.kt 改写） | 0 | 1 | 12（EpubFile/EpubToc/TextFile/UmdFile/MobiFile/PdfFile/BaseLocalBookParse…） | 0 |
| `modules/book` ↔ `core-book`（epublib/umdlib） | 78 个 .java/.kt | 76 | **53** | 22 | 3（PfdHelper、AndroidZipEntry、AndroidZipFile） | 1（Log.java） |
| HTTP `help/http/` | 24 文件 / 4,741 行（8 个 android） | 3 | 0 | 1（CookieStore） | 23（OkHttpUtils/HttpHelper/CookieManager/StrResponse/Cronet/SSLHelper…） | 2（HttpClient、WebViewEngine） |
| 备份 `help/storage/` | 14 文件 / 3,165 行（7 个 android） | 0 | — | — | 14（Backup/Restore/BackupAES/ImportOldData/PreferenceSnapshot/ReadRecordBackup/LocalBookBackup…） | 0 |

**前夜数字复核结论：** 「core-rhino 同 3/差 13/缺 15/多 15」大致成立——今天重数为 同 3 / 差 13 / **官方独有 14**（kt/java 口径；含 1 个 xml 则 15）/ 候选独有 15。
**关键事实：** 候选对官方是「部分移植 + 大量改写 + 自写替代」，**全部 6 个领域没有一个是可直接整块替换的**；唯一高同源块是 `core-book`（epublib/umdlib：76 个中 53 个字节相同，22 个改写，去掉了 Android 的 zip 类）。

## 2. 每领域移植分类（沿用 04 清单五分类）

| 领域 | 分类 | 依据（来源/SHA/路径/测试/许可/影响/风险 D 级） |
|---|---|---|
| 规则选择器 analyzeRule | **移植适配候选（G1 门槛）** | 官方 `app/src/main/java/io/legado/app/model/analyzeRule/{AnalyzeRule,AnalyzeUrl,AnalyzeByJSoup,AnalyzeByXPath,AnalyzeByJSonPath,AnalyzeByRegex}.kt`；候选 `server/src/main/kotlin/…/analyzeRule/` 同 3（RuleAnalyzer/RuleData/RuleDataInterface）差 8，缺 3（AnalyzeUrlNetworkOptions = 候选无网络选项实现；ReviewRuleParser、SourceHtmlParser）。官方测试 `app/src/test/…/analyzeRule/{AnalyzeRuleElementsNormalizationTest,AnalyzeUrlLoginHeaderContractTest,AnalyzeUrlNetworkOptionsTest}.kt`，候选 `RuleEngineAndSandboxTest.kt`。GPL-3.0。影响：与 WebBook/JS/实体强耦合，不能只换几个类；风险 D：无夹具对照前不可替换当前 RuleRunner。 |
| Rhino/JS 沙箱 | **移植适配候选（G1 时间盒 spike）** | 官方 `modules/rhino/src/main/java/com/script/**` + `AnalyzeRule.kt` 绑定；候选 `core-rhino/src/main/java/com/script/**`（31 文件，无独立测试）+ `server/…/help/JsExtensions.kt`。同 3/差 13/独有 15，自写 javax.script 适配层 13 个类；缺 XML 扩展与 android 桥。GPL-3.0 + 依赖 rhino (MPL-2.0)。风险：Rhino 1.8.0 vs 官方 HtmlUnit fork；Android WebView/线程/取消需 JVM 复证。 |
| 在线书管线 webBook+book | **参考实现 / 需自行补足** | 候选仅 3/19 文件且改写（WebBook 688 行 vs 官方拆分多文件）；缺 BookChapterList/BookContent/BookInfo/SearchModel。测试：官方 `app/src/test/…/webBook/WebBookTest.kt`、`androidTest/…/webBook/{BatchContentDownloadTest,SourceContentCompatibilityTest}.kt`、`entities/rule/ContentRuleCompatibilityTest.kt`；候选 `SemanticProgressAndLocalBookTest.kt`。结论：不能整块用；G2 用固定书源快照对照，当前 `core:ops` 保留。 |
| 本地书解析 localBook + modules/book | **core-book 可移植适配（高同源）；localBook 参考实现** | `modules/book` 78 → `core-book` 76：同 53、差 22、去 Android zip 3、增 Log 1（epublib/umdlib 为第三方 GPL/BSD 系库，须核原许可——未逐文件核，标未核验）。`localBook/` 官方 13 文件候选仅 LocalBook.kt 改写。测试：官方 `androidTest/…/localBook/PdfOutlineTest.kt`、`app/src/test/…/localBook/Epub*Test.kt`（EpubBackgroundImageContract/Selector、EpubZipErrorPropagation）、候选 `SemanticProgressAndLocalBookTest.kt`。风险：Zip Slip/压缩炸弹/编码边界未验。 |
| HTTP 层 | **自行补足（保留 JDK HttpClient 现状）** | 官方 24 文件 OkHttp 系（OkHttpUtils/CookieManager/Cronet/WebView 代理…）候选仅 HttpClient.kt+WebViewEngine.kt 改写+3 差。当前产品是 JDK HttpClient，无 OkHttp。官方测试 `app/src/test/…/help/http/OkHttpRetryTest.kt`。结论：除非真实书源差异证明收益，不换栈（与 04 一致）。 |
| 备份导入导出 storage | **兼容实现（当前自研）** | 官方 14 文件（Backup/Restore/BackupAES/ImportOldData/…），候选 0。官方测试：`androidTest/…/help/storage/{BackupOptionsTest,BackupRestoreConcurrencyTest,ReadPaddingLinkBackupRestoreTest}.kt`、`app/src/test/…/help/storage/{BackupDestinationTest,BackupMediaTest,BackupPasswordStateVerifyTest,CookieBackupCompatibilityTest,HighlightBackupCompatibilityTest,ImportOldDataTest,ReadRecordBackupTest,RuntimeSourceCacheBackupTest}.kt`。当前产品已有 Legado 备份导入器与 t1-0 真库探针；G3 以固定样本对照格式字段。 |
| 实体语义（Book/BookSource/ReadingProgress） | **兼容实现** | 官方 `app/src/main/java/io/legado/app/data/entities/**`（Room 实体）；当前 26 表 SQLite 不换 Room。官方测试 `app/src/test/…/data/entities/{BookSourceMainJsTest,BookSourcePartHasJsTest,ContentRuleCompatibilityTest,ReadRecord*Test}.kt`。 |
| Android Web 服务（MD3 Ktor 参考） | **暂不实现（仅参考）** | `HapeLee/legado-with-MD3@a23a345` 的 `KtorServer.kt`+controller；当前已有 Ktor 服务端。 |
| NG QuickJS 沙箱 / legadoT MCP / legadoC 眼动 | **暂不实现** | `joestar817/legado_NG@c3d1d87` 的 `modules/quickjs-sandbox/**`（AIDL 绑定）；legadoT 的 MCP；legadoC 为自制 GPL-PLUS 许可**不复制**。 |
| 阅读器 UI / 桌面壳 | **自行补足** | 上游只有 Android Compose/View；无 React/JVM 实现。 |

## 3. 冻结 fixture 候选清单（G1/G2 对照用，路径均已核存在）

| 领域 | 官方测试路径（相对 LegadoTeam@948e5409） | 需剥离的 Android 依赖 | JVM 可行性（静态） |
|---|---|---|---|
| 规则 | `app/src/test/java/io/legado/app/model/analyzeRule/AnalyzeRuleElementsNormalizationTest.kt`、`…/AnalyzeUrlLoginHeaderContractTest.kt`、`…/AnalyzeUrlNetworkOptionsTest.kt` | android.text.TextUtils、OkHttp 请求选项 | 需 stub TextUtils；可改 JVM fixture |
| JS 沙箱 | `app/src/test/java/io/legado/app/JsTest.kt`、`JsEngineCapabilitiesTest.kt`、`RhinoJsonInitializationTest.kt`、`RhinoScriptErrorContextTest.kt` | 无/少量（android.util.Log 类） | 高，候选 `RuleEngineAndSandboxTest.kt` 同类 |
| 在线书 | `app/src/test/java/io/legado/app/model/webBook/WebBookTest.kt`、`app/src/test/java/io/legado/app/data/entities/rule/ContentRuleCompatibilityTest.kt`、`app/src/test/java/io/legado/app/help/book/{BookHelpChapterIndexContractTest,BookHelpChapterMatchTest,ContentProcessorTitleTest}.kt` | Room/实体/网络 | 中：需替身实体与响应快照 |
| 在线书(android) | `app/src/androidTest/java/io/legado/app/model/webBook/{BatchContentDownloadTest,SourceContentCompatibilityTest}.kt` | 设备/Room | 低：需 Robolectric/改写 |
| 本地书 | `app/src/test/java/io/legado/app/model/localBook/{EpubBackgroundImageContractTest,EpubBackgroundImageSelectorTest,EpubZipErrorPropagationTest}.kt`、`androidTest/…/localBook/PdfOutlineTest.kt` | Android zip（候选 core-book 已去）、Pdf | EPUB 三件可 JVM 化；PDF 另议 |
| HTTP | `app/src/test/java/io/legado/app/help/http/OkHttpRetryTest.kt` | OkHttp | 仅语义参考（当前栈不同） |
| 备份 | `app/src/test/java/io/legado/app/help/storage/{BackupDestinationTest,BackupMediaTest,BackupPasswordStateVerifyTest,BackupPendingBooksContractTest,CookieBackupCompatibilityTest,HighlightBackupCompatibilityTest,ImportOldDataTest,LanBackupTransferTest,ReadConfigRestoreOrderingTest,ReadRecordBackupTest,RuntimeSourceCacheBackupTest}.kt`、`androidTest/…/help/storage/{BackupOptionsTest,BackupRestoreConcurrencyTest,ReadPaddingLinkBackupRestoreTest}.kt` | Android 存储/MediaStore | 中低：需 JVM 存储抽象；字段级用例可借 |
| 候选自有 | `server/src/test/kotlin/io/legado/server/{RuleEngineAndSandboxTest,SemanticProgressAndLocalBookTest,BookCacheServiceTest,ExploreServiceTest,AuthPasswordChangeAndStatsTest,WebDavAndSyncIntegrationTest}.kt` | 依赖候选全部模块 | 中：可参照断言 |

**当前 LegadoQ 侧 golden fixture 待补**（G1 执行时与上表配对）。

## 4. 许可证与溯源管理

1. 官方与候选均为 **GPL-3.0**（LICENSE 文本一致）；源码无逐文件版权头 → 一旦复制文件，必须在 `upstream-lock.json` 记录仓库/SHA/路径/行范围/许可证，并在 `NOTICE`/`third_party/provenance/` 保存徽标与许可文本；分发需履行 GPL 源码提供义务。
2. 依赖许可：`org.mozilla:rhino`（候选 1.8.0；官方用 HtmlUnit fork）为 **MPL-2.0**；`core-book` 内 epublib/umdlib 原许可未逐文件核（**未核验**），合入前须核。
3. **排除清单：** `CCSSNE/legadoC` 自制 GPL-PLUS（非标准）不复制；`HapeLee/legado-with-MD3` 子模块（coui/miuix/mochi）许可未核 → 不整仓复制。
4. `upstream-lock.json` 模板：

```json
{
  "repo": "LegadoTeam/legado",
  "ref": "948e54093a5efb169d466313f975dbab7b075d56",
  "license": "GPL-3.0",
  "files": [
    {"path": "modules/rhino/src/main/java/com/script/rhino/RhinoContext.kt", "lines": "1-120", "local": "core-rules/src/main/java/com/script/rhino/RhinoContext.kt", "modified": false}
  ],
  "notice": "third_party/provenance/NOTICE-legadoteam.md",
  "added_at": "2026-12-29"
}
```

## 5. 未做 / 未核验

- 未编译、未运行任何测试（无构建证据）；候选 Ktor 3.1.3 / Rhino 1.8.0 与官方/当前产品版本差未验证兼容性。
- epublib/umdlib 原许可、`third_party/` 目录内容、官方 XML 扩展被候选舍弃的影响面 — 未核验。
- 各域 android import 的具体剥离工作量（D 级估计）：analyzeRule 8 文件、rhino 3 文件、webBook 6 文件、localBook+book 29 文件、http 8 文件、storage 7 文件含 android import。
