# legadoQ 备份格式兼容矩阵（BACKUP_MATRIX）

> 审计日期：2026-11-14 ｜ legadoQ：`main` @ `4291d30` + 后续整改提交
> 性质：**只读兼容性审计**。未修改任何源码、配置或数据。
> 对照基线：`LegadoTeam/legado` @ `330e606`（2026-11-01）、`HapeLee/legado-with-MD3` @ `97893ac`（2026-11-14）。
> 方法：读上游 `help/storage/Backup.kt`、`Restore.kt` 与实体类，逐节逐字段对照 legadoQ 的 `BackupImporter.kt`、`BackupStore.kt`、`Schema.kt`。
> **没有完整备份 zip 样本**：字段名已用一份公开真实样本 `autobcb/read` 的 `bookshelf.json`（13 条书）确认；完整 zip 的端到端导入仍未验证。
>
> **2026-12-22 基准角色澄清（不改上文快照）**：备份格式的官方兼容语义以唯一语义基线 `LegadoTeam/legado` @ `330e606` 为准；下文 MD3 多出的 8 项与 MD3 字段差异属于独立扩展档案（`HapeLee/legado-with-MD3` @ `97893ac`），不计入官方兼容。

## 0. 一句话结论

legadoQ 能**读进来** Legado 备份的六个核心节，但「读进来」不等于「恢复成可用数据」：

1. **书架的 `group` 字段名读错**（读 `groupId`，上游写 `group`）——已用真实样本确认，**已修复**（提交见本目录同批整改）。原测试用了同一个错字段名，所以一直没发现。
2. **章内阅读位置丢失**（`durChapterPos` 不读，`scroll_position` 固定写 0）——**已修复**（提交见本目录同批整改）。
3. **书签已有限映射到 `book_note`（2026-12-22）**；高亮 / 搜索历史仍没有对应表，只能原样留档。官方 `readRecord.json` 也持续原样留档，但它与本地 `reading_log` 的粒度、单位和身份不同，不能无损映射，当前不能在 legadoQ 里使用。
4. **导出已补齐**：默认备份可带走原生六域；个性化留档与图片仍不在默认备份中。

## 1. 上游备份包含什么

`Backup.kt:53-86` 按内容开关写出下列条目：

| 分组 | 条目 |
| --- | --- |
| 书架 | `bookshelf.json`、`bookGroup.json`、`bookMemo.json` |
| 标注 | `bookmark.json`、`highlight.json`、`highlightRule.json` |
| 书源 | `bookSource.json`、`rssSources.json`、`rssStar.json`、`sourceSub.json` |
| 凭据 | `cookies.json`（AES） |
| 规则 | `replaceRule.json`、`txtTocRule.json`、`httpTTS.json`、`keyboardAssists.json`、`dictRule.json`、`autoTask.json`、`servers.json`（AES） |
| 历史 | `readRecord.json`、`searchHistory.json` |
| 设置 | `config`（SharedPreferences 快照）、`videoConfig`、`readConfig`、`themeConfig`、`coverConfig` |
| 媒体 | `covers/`、`bg/`、阅读记录封面目录 |

MD3 在此基础上多写 8 个条目：`bookMarking.json`、`highlightTagRule.json`、`homepageModules.json`、`homepageCustomSets.json`、`httpTtsVoices.json`、`readRecordDetail.json`、`readRecordSession.json`、`tagGroupRule.json`。

## 2. 条目级矩阵（legadoQ 怎么处理）

| 条目 | 上游 | legadoQ 处理 | 数据结局 | 风险 |
| --- | --- | --- | --- | --- |
| `bookSource.json` | 全量书源 | **原生导入** `source` 表 | 可用 | 主键归一化会合并带 `#` 注解的同 URL 源；`customOrder` 已映射 `sort_order`，本机已有排序优先保留 |
| `replaceRule.json` | 全量替换规则 | **原生导入** `replace_rule` 表 | 部分可用 | `scopeSource` 布尔标记未保留；它控制上游书源导入时的 JSON 替换，不是 `scope` / `excludeScope` 的书源范围筛选 |
| `bookGroup.json` | 分组 | **原生导入** `book_group` 表 | 部分可用 | `order` 已写入 `sort_order`，本机已有排序优先保留；`cover/enableRefresh/show/bookSort/onlyUpdateRead` 仍不导入 |
| `bookshelf.json` | 书架 + 进度 | **原生导入** `book_shelf` + `reading_progress` | 部分可用 | 见 §3 字段级矩阵，含 `group` 字段名读错 |
| `rssSources.json` | RSS 源 | **原生导入** `rss_source` 表 | 可用（payload 原样） | `enabled` 被备份覆盖（与书源策略不同，已文档化） |
| `cookies.json` | AES 加密凭据 | **原生导入** `cookie` 表 | 可用 | 需备份密码；解密失败只跳过本节 |
| `txtTocRule.json` | TXT 分章规则 | 存为文件 + **可套用**（`TocRulesRoutes.kt:134`） | 可用（手动套用） | 不是自动生效 |
| `readConfig.json` | 阅读样式 | 存为文件 + **可套用** | 可用（手动套用） | |
| `httpTTS.json` | 朗读引擎 | 存为文件 + **可套用** | 可用（手动套用） | |
| `bookmark.json` | 书签 | **有限映射**到 `book_note`（2026-12-22）+ 原包留档；裸 JSON 根数组与 `{bookmark:[…]}` / `{bookmarks:[…]}` 同样处理 | 部分可用 | 上游书签没有 `bookUrl/origin`，只按 `bookName + bookAuthor` 精确匹配**唯一**书架；0 本记 `bookmarksUnmatched`、多本记 `bookmarksAmbiguous`，都不猜归属。章节地址取 `book_toc_cache`，位置用 `bookText` 在 `book_content_cache` 重锚到段落起点，`excerpt` 取该段；无缓存、正文不匹配或匹配不唯一时仍回填但 `startOffset=0`、`stale=1`、记 `bookmarksStale`。**绝不把上游 `chapterPos` 直接当正文偏移**；`paragraph_anchor/position_checksum` 保持空。按 `(created_at, chapter_index)` 或同章同段落判重（`bookmarksDuplicates`）。缺少 `bookText` 的 MD3/扩展书签只留档、不导入、不报错；官方形态字段缺失/非对象/负数进 `errors`，不整包失败。原包始终继续留档 |
| `highlight.json` / `highlightRule.json` | 高亮/高亮规则 | 存为文件 | **不可用** | 无对应表 |
| `bookMemo.json` | 书籍笔记/想法 | 存为文件 | **不可用** | `book_note` 是段落笔记，粒度不同；未做映射 |
| `readRecord.json` | 阅读记录（设备 × 书累计时长） | 存为文件；不写入 `reading_log` | **不可用（安全留档）** | 上游以 `(deviceId, bookName, author)` 为键，`readTime` 是累计毫秒，另有 `lastRead`、章节快照等字段，且不带书源 / 书籍 URL；本机 `reading_log` 按 `(day, source_id, book_url)` 保存每日累计秒数。累计毫秒无法无损拆成历史按日秒数，也不能塞进 `lastRead` 当天冒充当日阅读。真正恢复需另行设计并批准书籍级累计记录 schema，不能用 `app_meta` 伪造支持 |
| `searchHistory.json` | 搜索历史 | 存为文件 | **不可用** | 无对应表 |
| `rssStar.json` | RSS 收藏 | 存为文件 | **不可用** | 无对应表 |
| `sourceSub.json` | 书源订阅 | **原生导入** `source_subscription` 表 + 原样留档 | 可用（type=0 书源订阅） | 上游 `RuleSub.type=1`（RSS 订阅）/`=3`（替换规则）无本机对应表，跳过但仍留档；`autoUpdate` 对到本机 `enabled`；裸 JSON 中可选 `sourceUrl` 不再触发 RSS 误判，多条订阅数组整体留档、不再逐条覆盖；`name/js/showRule/sourceUrl` 等字段只留在文件里 |
| `keyboardAssists.json` / `dictRule.json` | 键盘助手/字典规则 | 存为文件 | **不可用** | 无消费方 |
| `servers.json` | WebDAV/服务器配置 | 仅上报 | 不导入 | 含凭据，刻意不收 |
| `autoTask.json` | 自动任务 | 排除 | 不导入 | 运行时调度，legadoQ 无对应能力 |
| `runtimeSourceCache.json` | 书源变量缓存 | 排除 | 不导入 | 可再生 |
| `config` / `videoConfig` | 客户端偏好 | 排除 | 不导入 | 含设备参数与绝对路径 |
| MD3 额外 8 项 | 主题/首页/记录详情等 | 存为文件 | 不可用 | 无对应表；至少没丢 |

**裸 JSON 文件名边界**：上游用固定文件名导出顶层数组。本机在根节点为数组、文件名精确命中 `BackupStore.KEEP_NAMES`（忽略大小写）时按该节整体处理，包括 `bookMemo.json` / `highlightRule.json` 这类上游会写出的空数组；`sourceSub.json` 同时导入订阅表并留档。改名数组仍走字段分类；无包装键书签数组仅在非空且元素都含上游书签字段时识别。

**结论**（2026-11-26 更新：`sourceSub.json` 已接入 `source_subscription` 表；2026-12-22 更新：`bookmark.json` 已有限映射到 `book_note`，原包仍留档）：七个核心节能进库；书签按上述边界有限可用；其余 20+ 节里，只有 3 节能「手动套用」，高亮/阅读记录/搜索历史等仍「留档但不能用」，其余是刻意不收。对用户来说，「备份导进来了」与「我的书签/高亮/阅读记录回来了」仍是两件事。

## 2.5 兼容性四问：缺省值 / 未知字段 / 枚举 / 回滚

用户报告 §3.6、§A.8、§E 要求的不只是「能不能解析」，而是**字段缺省、未知字段、枚举值与失败回滚**四件事。这里按代码回答，没核到的标「未核验」——别把推断写成实测。

### 2.5.1 缺省值（字段缺失时落什么）

只在导入器**显式读取**的字段上有默认值；其余字段的缺省取决于入库 DTO/表定义，未逐列核验。

| 输入 | 字段 | 缺失/空值时的落点 | 依据 |
| --- | --- | --- | --- |
| `bookshelf.json` | `name` | 回落为 `bookUrl` | `BackupImporter.kt:714` `shelfOf` |
| 同上 | `author` | `null`（空串也当缺失） | 同上 |
| 同上 | `tocUrl` | 回落为 `bookUrl` | 同上 |
| 同上 | `coverUrl` / `customCoverUrl` | 先 `coverUrl`，再 `customCoverUrl`，都空则 `null` | 同上 |
| 同上 | `durChapterIndex` | `0`；`hasProgress=false`（不把「没读过」当成「读到第 0 章」） | 同上 |
| 同上 | `durChapterPos` | `0`，且负值夹到 `0` | 同上 |
| 同上 | `group` / `groupId` | 都没有 → `0`（未分组）；两个都认，优先 `group` | 同上 |
| 同上 | `durChapterTime` | `0L` | 同上 |
| 同上 | `kind` | 含「完结」→ `completed=true`，否则 `false` | 同上 |
| `sourceSub.json` | `type` | 缺失当 `0`（书源订阅） | `BackupImporter.kt:704` `subscriptionOf` |
| 同上 | `autoUpdate` | 布尔或数字（`!=0`）都认；都缺失 → `enabled=false` | 同上 |
| 同上 | `url` | 缺失/空白 → 整条跳过（不造无地址订阅） | 同上 |

### 2.5.2 未知字段（上游新增字段会不会丢）

| 载体 | 未知字段 | 依据 |
| --- | --- | --- |
| `bookSource.json` / `rssSources.json` | **保留**：源以原始 JSON 存 `payload` 列，字段原样带回；本机只额外抽出排序与启用标记 | `SourcesDao` / `RssDao` 的 `payload` 写入路径；`SourceCodec` 解析其余字段 |
| `bookshelf.json` / `bookGroup.json` / `replaceRule.json` / `sourceSub.json` | **丢弃**：导入器逐字段读取（`text`/`number`/`flag`），未读的键不进库 | `BackupImporter.kt:714` 起的 `shelfOf`/`groupOf` 一类函数 |
| `bookshelf.json` 的 `seriesId` / `seriesOrder`（MD3 2026-11-21 新增，书架系列折叠） | **丢弃**，不崩：逐字段读取不认这两个键，导入后系列折叠信息丢失 | 同上（`BackupImporter.kt:756-759`）；实例见 [研究-上游生态最新进展-2026-12-08](../../research/研究-上游生态最新进展-2026-12-08.md) §3 第 8 条 |
| 任何「留档但不能用」的节 | **整节原文留档**（`kept`），字段不丢，只是没有消费方 | `BackupStore.KEEP_NAMES` + §2 表中的「存为文件」 |
| 加密节（`cookies.json`） | 解密成功才进库；失败只跳过本节并回报，不阻塞其余节 | `BackupImporter.kt:506` |

结论：**书源与 RSS 是字段级前向兼容；书架/分组/规则是字段级白名单；其余靠原文留档兜底。** 这与上游「新增字段不会破坏旧端」的预期一致，但「新字段进不了库」需要按需补映射。

### 2.5.3 枚举与写法差异（同一个语义的多种编码）

| 语义 | 上游写法 | 本仓处理 | 依据 |
| --- | --- | --- | --- |
| 订阅类型 | `RuleSub.type` = 0 书源 / 1 RSS / 3 替换规则 | 只接 `0`；其余整条跳过但**原包留档** | `BackupImporter.kt:699-712` |
| 布尔开关 | `true`/`false` 或 `1`/`0` | 两种都认（`booleanOrNull` 优先，退回数字非零） | `BackupImporter.kt:706-710` |
| 分组号 | `group`（现行）或 `groupId`（旧包/兄弟包） | 两个都认，`group` 优先 | `BackupImporter.kt:733` |
| 完本标记 | `kind` 文本含「完结」 | 文本包含判断，不依赖枚举常量 | `BackupImporter.kt:728` |
| 备份密码派生 | `AES/ECB/PKCS5Padding`，密钥 = MD5(密码) 前 16 字节 | 逐字照上游 `BackupAES.kt` | `BackupImporter.kt:66-85` |

**未核验**：`readConfig`/`themeConfig` 里的枚举（翻页模式、主题模式）本机只当文件留档，没有消费方，因此不存在枚举兼容问题；若将来接阅读配置，需要单列对照。

### 2.5.4 回滚与半完成状态（失败会不会留下半个库）

| 环节 | 行为 | 依据 |
| --- | --- | --- |
| 整包导入 | **单事务**：书源 → 替换规则 → 分组 → 书架 → RSS → 订阅 → Cookie 全部在 `database.transaction {}` 内，任一步抛异常整包回滚 | `BackupImporter.kt:412` 起 |
| 预览与执行一致性 | 预览返回 `previewToken`；执行时若库已变化（计划不一致）抛 `BackupPreviewChangedException` → HTTP 409，**在任何写入之前** | `BackupImporter.kt:416`、`BackupRoutes.kt` 的 409 分支 |
| 留档写入失败 | 归档异常在事务内抛出（`BackupArchiveException`），因此库回滚；可能残留的是不可变证据文件，**不会被当作导入成功** | `BackupImporter.kt:445-457` 注释与 `keepSourceArchive` |
| 缓存 | 只在提交成功后失效（回滚时不清缓存，省一次白做） | 事务块之后的 `database.invalidateSourceCaches()` |
| 事后回滚点 | 启动时按保留数/最小间隔自动做数据库快照（`DbSnapshot.run`），可列/排程恢复；真正落库在下次启动**开库之前**，且先校验 SHA-256、把当前库移作 `pre-restore` 安全副本再覆盖，失败不动原库 | `core/data/.../DatabaseEngine.kt:62-69`、`BackupRoutes.kt:55-66`、`Application.kt:167-171` |

结论：**半完成状态被单事务挡住了**（这是用户报告 §A.8 第 8 条要的答案）；**回滚点存在但不是导入专用的**——导入前不会自动快照，用户要自己先建快照。

### 2.5.5 与报告 §A.8 九步验证流程的差距

| 报告步骤 | 本仓现状 |
| --- | --- |
| 1 从各分支导出真实备份 | **未做**：本机无真实上游备份包（`product/data` 为空库） |
| 2 记录清单/大小/哈希/版本 | 部分：导入器会算包哈希（`fileHash`），未固化成样本清单 |
| 3–4 导入并校验实体/字段/关系/资源 | 单元测试覆盖结构与关系；真实样本往返**未做** |
| 5–6 再导出并比较往返 | 导出侧六域已支持，往返比对**未做** |
| 7 未知/缺省/枚举 | 本节 §2.5.1–2.5.3 已按代码回答 |
| 8 失败是否留半完成状态 | 已答：单事务，见 §2.5.4 |
| 9 覆盖式恢复是否有回滚/恢复点 | 已答：有快照机制，但导入前不自动建 |

## 3. 字段级矩阵：bookshelf.json（最关键）

上游 `Book` 实体（`Book.kt`）写出的字段 vs legadoQ `BackupShelfEntry`（`BackupModels.kt:47-61`）与表结构（`Schema.kt` `book_shelf` / `reading_progress`）：

| 上游字段 | legadoQ | 结局 |
| --- | --- | --- |
| `bookUrl` | `book_url` | ✅ |
| `name` / `author` | 同名列 | ✅ |
| `tocUrl` | `toc_url` | ✅ |
| `coverUrl` / `customCoverUrl` | `cover_url`（后者作为回退） | ⚠️ 自定义封面被当成普通封面，原字段丢失 |
| `origin` | 归一化成 `source_id` | ⚠️ 带注解的 origin 被合并 |
| `originName` | 无 | ❌ |
| **`group`** | **原读 `groupId`；现同时认 `group` 与 `groupId`** | ✅ 已修：真实样本只有 `group`，无 `groupId` |
| `durChapterIndex` | `chapter_index` | ✅ |
| `durChapterTime` | `updated_at` / `last_read_at` | ✅ |
| **`durChapterPos`** | **原不读；现映射到 `reading_progress.char_offset`** | ✅ 已修：章内位置不再固定为 0 |
| `durChapterTitle` | 无 | ❌ 书架/进度不显示当前章名 |
| `kind` | 只用来判「完结」 | ❌ 分类标签丢失 |
| `customTag` | 无 | ❌ |
| `intro` / `customIntro` | 无 | ❌ 简介与自定义简介丢失 |
| `charset` / `type` | 无 | ❌ 音频书会被当文本处理 |
| `latestChapterTitle` / `latestChapterTime` | 无 | ❌ 书架最新章显示为空，需刷新 |
| `totalChapterNum` / `lastCheckCount` | 无 | ❌ |
| `wordCount` / `canUpdate` / `order` / `originOrder` | 无 | ❌ 排序与字数丢失 |
| `variable` | 无（表也没有列） | ❌ 书级变量丢失，依赖它的脚本换源后失效 |
| `readConfig` | 无 | ❌ 单书阅读样式丢失 |
| `syncTime` / `persistedCoverUrl` | 无 | ❌ |
| `durVolumeIndex` / `chapterInVolumeIndex` | 无 | ❌ 分卷进度丢失 |

表结构本身也承载不了：`book_shelf` 只有 `source_id/book_url/name/author/toc_url/cover_url/cover_key/last_read_at/completed/alternate_sources/group_id`（+ 迁移补的 `toc_rule/sort_order`）。**这不是「导入器少写几行」，而是数据模型缺列**。

## 4. 字段级矩阵：其余五节

### bookGroup.json

| 上游 | legadoQ | 结局 |
| --- | --- | --- |
| `groupId` / `groupName` | 映射成本机组号 + 名字 | ✅ |
| `cover` | 无 | ❌ 分组封面丢失 |
| `order` | 写入 `sort_order`；本机已有排序优先保留 | ✅ 新组恢复包内位置 |
| `enableRefresh` / `show` / `bookSort` / `onlyUpdateRead` | 无 | ❌ 分组行为设置丢失 |

### replaceRule.json

| 上游 | legadoQ | 结局 |
| --- | --- | --- |
| `name/group/pattern/replacement/scope/excludeScope/scopeTitle/scopeContent/isEnabled/isRegex/order/timeoutMillisecond` | 同名 | ✅ |
| **`scopeSource`** | 模型与表都没有 | ❌ 上游用于书源导入时的 JSON 替换；本服务没有该执行点，`scope` / `excludeScope` 是另一套范围筛选 |
| `previewText` | 无 | ❌ 仅预览文本，影响小 |
| `id: Long` | `id: String` | ✅ 数字 id 按内容读成字符串；空 id 复用匹配行或派生稳定身份，重复导入更新原行 |

### bookSource.json

| 上游 | legadoQ | 结局 |
| --- | --- | --- |
| 全部字段 | `payload` 原样保存 | ✅ 字段不丢 |
| `enabled` | 刻意保留本机值 | ✅ 设计正确 |
| `bookSourceGroup` | 导入值 + 本机体检标签合并 | ✅ 设计正确 |
| `customOrder` | 写入 `sort_order`；本机非空排序优先保留 | ✅ 新源与未排序源恢复包内位置 |
| `bookSourceUrl` 带 `#` 注解 | 归一化成域名主键 | ⚠️ 两条同域源会合并 |
| V1.x `ruleSearchUrl` / `ruleFindUrl` | `searchUrl` / `exploreUrl` | ✅ 迁移 key/page、`@Header`、charset、JS 占位符与 `@body` POST |

### rssSources.json

| 上游 | legadoQ | 结局 |
| --- | --- | --- |
| 全部字段 | `payload` 原样保存 | ✅ |
| `enabled` | 用导入值覆盖 | ⚠️ 与书源策略相反，已文档化（`import-conflict-policy.md`） |
| `enableReadRecord/singleUrl/articleStyle/sortUrl` | 保留在 payload，但未必执行 | ⚠️ 字段在 ≠ 行为支持 |

### cookies.json

| 上游 | legadoQ | 结局 |
| --- | --- | --- |
| `url` / `cookie` | 同义 | ✅ |
| AES 口径 | 逐字照上游（MD5 hex 前 16 字符） | ✅ |

## 5. 与「换软件不丢数据」的差距

按用户目标逐条判定：

| 目标 | 现状 | 缺口 |
| --- | --- | --- |
| 书架书籍不丢 | ✅ 基本成立 | 同名同作者的书上游有唯一索引，legadoQ 按 `(source, bookUrl)`，可能多一条 |
| 分组不丢 | ⚠️ 部分已修 | `group` 与 `order` 已认；分组封面/行为设置仍不导入 |
| 阅读进度不丢 | ⚠️ 部分已修 | 章序号与章内偏移都在；当前章名仍丢 |
| 书源配置不丢 | ✅ | `customOrder` 已恢复，本机已有手动排序优先保留 |
| 替换规则不丢 | ⚠️ | `scopeSource` 标记丢；`scope` / `excludeScope` 范围筛选已支持 |
| RSS 不丢 | ✅ | |
| 阅读设置不丢 | ⚠️ | 只有 3 类可手动套用，其余留档 |
| 书签不丢 | ⚠️ 有限映射（2026-12-22） | 原包始终留档；符合固定上游基线的书签按唯一书架映射进 `book_note`，位置核验不了标 `stale`；同名歧义/无书架不猜归属，MD3/扩展形状只留档 |
| 历史不丢 | ⚠️ 仅保证原始数据留档 | `readRecord.json` / `searchHistory.json` 可留档、下载，但不映射进 `reading_log` 或搜索历史，当前不能在界面使用 |
| 能迁出 legadoQ | ✅ 原生六域可导出 | 个性化留档与图片不包含在默认备份中 |

## 6. 建议的兼容层切口（不改代码，只定边界）

1. **先修字段名与位置**（已完成）：`group` → `group_id` 映射、`durChapterPos` → `char_offset`。这两项决定「换过来能不能接着读」。
2. **再补表**：书签已并入现有 `book_note`（2026-12-22，有限映射）；高亮/搜索历史仍需各自建表或并入现有表。阅读记录若要真正可用，需先设计并获批书籍级、按设备累计时长模型，不能塞进按日 `reading_log`。
3. **最后做适配器**：现在 `BackupImporter` 是「解析 → 直接写 DAO」，没有中间模型。要支持 MD3/兄弟包的多套字段，需要 `BackupDocument` 中间层 + 每包一个 adapter；否则每加一个包就改一次 `shelfOf`。
4. **导出与导入同时设计**：默认六域已支持导出；后续个性化留档与图片适配器的字段映射应当双向复用。

## 7. 复现命令

```bash
# 上游写包清单
grep -n "writeListToJson\|\.json" ref-legadoteam/app/src/main/java/io/legado/app/help/storage/Backup.kt

# 上游书架字段
grep -n "var " ref-legadoteam/app/src/main/java/io/legado/app/data/entities/Book.kt

# legadoQ 读包字段
grep -n "book.number\|book.text" product/app/src/main/kotlin/io/legado/backup/BackupImporter.kt

# legadoQ 表结构
sed -n '/create table if not exists book_shelf (/,/);/p' product/app/src/main/kotlin/io/legado/data/db/Schema.kt
```

## 8. 本轮限制

- 没有完整备份 zip 端到端导入；字段名已用 `autobcb/read` 的 `bookshelf.json`（13 条）确认，但该样本的 `durChapterPos` 全为 0，非零位置只做了单元测试，没有真实数据验证。
- 未覆盖媒体目录（`covers/`、`bg/`）与封面恢复。
- 未覆盖 WebDAV 自动备份、局域网备份、加密包密码错误后的部分恢复行为。
- `bookMemo` 与现有表的字段映射可行性尚未细评；`readRecord` 与 `book_source_check_states` 已于 2026-12-22 核验，结论见 §2 与 `UPSTREAM_SCHEMA_MAP.md`。

## 9. 修订记录

| 日期 | 变更 | 依据 |
| --- | --- | --- |
| 2026-11-14 | `group` / `groupId` 双认 | 真实样本 `autobcb/read/bookshelf.json`：字段为 `group`，无 `groupId` |
| 2026-11-14 | `durChapterPos` → `reading_progress.char_offset` | 上游 `Book.durChapterPos` 语义为章内字符偏移；legadoQ `char_offset` 同义 |
| 2026-11-14 | 备份更新进度时清空 `paragraph_anchor` / `position_checksum` | 备份不带这两个字段，留旧值会指向旧内容 |
| 2026-12-22 | 纠正 `readRecord.json` 为「安全留档、不映射 `reading_log`」 | `LegadoTeam/legado@330e606`：`ReadRecord` 主键为 `(deviceId, bookName, author)`，`readTime` 为累计毫秒；`reading_log` 按日 × 书累计秒数，二者不能无损转换 |
