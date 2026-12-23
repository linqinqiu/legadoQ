# 上游 Room 表 → 本仓表 逐实体对照（UPSTREAM_SCHEMA_MAP）

> 审计日期：2026-12-06 ｜ legadoQ：`main` @ `6c0151f`
> 性质：**只读**。未改源码、未动数据库。
> 方法：取三个上游分支**自己导出的 Room schema JSON**（`app/schemas/io.legado.app.data.AppDatabase/<version>.json`），
> 与 legadoQ 运行库 `product/data/legado.sqlite` 的 `pragma table_info` 逐表逐列对照。
> 这是 `docs/research/研究-上游生态总报告对照-2026-12-02.md` §3 里标「仍缺」的那一份；`BACKUP_MATRIX.md`
> 回答的是**备份条目级**（`bookshelf.json` 怎么进库），本文回答的是**表/列级**（上游哪张表的哪一列，本仓落在哪）。
>
> **2026-12-22 基准角色澄清（不改上文快照）**：唯一官方语义基线为 `LegadoTeam/legado` @ `330e606`（Room v113）；`CCSSNE/legado` @ `da17bb2` 仅作历史兼容档案，`HapeLee/legado-with-MD3` @ `97893ac` 仅作独立扩展档案，均不计入官方兼容。下文 §1 的「三档基线实测」是当时实测记录，角色以本说明为准。

## 0. 一句话结论

**「固定 `da17bb2` 作为兼容基线」这个建议会把基线往回退 38 个 schema 版本、少 5 张表。**
三个分支的 schema 版本是 75 / 113 / 135，而本仓现有审计文档用的是 v113（`LegadoTeam @ 330e606`）与
v135（`HapeLee @ 97893ac`）。`da17bb2` 是 v75——它比本仓现役语义基线还老，不能当基线，只能当**历史锚点**。

## 1. 三档基线实测

| 分支 | commit | 日期 | Room version | 表数 | identityHash |
|---|---|---|---:|---:|---|
| CCSSNE/legado | `da17bb2` | 2026-04-27 | **75** | **21** | `e22b36ff0280a224a30d08dd6e9bd7be` |
| LegadoTeam/legado | `330e606` | 2026-11-01 | **113** | **26** | — |
| HapeLee/legado-with-MD3 | `97893ac` | 2026-11-14 | **135** | **65** | — |

版本跨度 60，表数差 44。`da17bb2` 之后上游新增的表里，有 5 张是**阅读核心**（不是可选增强）：

| v113 新增表 | 列数 | 用途 | legadoQ 现状 |
|---|---:|---|---|
| `highlights` | 13 | 高亮正文段 | 无表，`highlight.json` 只留档 |
| `highlightRules` | 13（MD3 扩到 40） | 高亮规则 | 无表，只留档 |
| `book_memos` | 3 | 书籍想法/笔记 | 无表，`bookMemo.json` 只留档（`book_note` 粒度不同） |
| `auto_task_rules` | 18 | 自动任务调度 | 明确不做（运行时调度，服务端无对应） |
| `book_source_check_states` | 6 | 书源校验状态 | 设备本地元数据，**不属于官方备份范围**；与 `source_health` 语义不同 |

`da17bb2` 之前的备份条目（`highlight.json` 等）本来就有，但落在客户端 JSON/SharedPreferences，不在 Room 里。
所以「钉 v75」不只是少 5 张表，还会让「高亮/笔记」这条线在 schema 层**根本无从对照**。

## 2. 表级对照（以 v113 = 本仓现役语义基线为准）

本仓 25 张业务表，上游 26 张。逐表结论分四档：**映射**（有对应表且已接）/ **留档**（有对应能力但未接）/
**无表**（本仓没有承载物）/ **不适用**（形态决定不做）。

| # | 上游表 (v113) | 列 | 本仓表 | 承接列 | 未承接列 | 结论 |
|---:|---|---:|---|---|---|---|
| 1 | `books` | 34 | `book_shelf`(13) + `reading_progress`(10) | `name` `author` `tocUrl` `coverUrl` `group`→`group_id` `kind`→`completed` `latestChapterTitle` `latestChapterTime` `durChapterIndex` `durChapterPos` `durChapterTime` | `intro` `customIntro` `charset` `type` `customTag` `wordCount` `canUpdate` `order` `originOrder` `origin` `originName` `customCoverUrl` `lastCheckTime` `lastCheckCount` `totalChapterNum` `durChapterTitle` `variable` `readConfig` `syncTime` `durVolumeIndex` `chapterInVolumeIndex` `persistedCoverUrl` `remark` `isPrivate` `disableReadRecord` `listIntro` | **映射**（26 列未承接） |
| 2 | `book_groups` | 8 | `book_group`(4) | `groupId` `groupName` `order` | `cover` `enableRefresh` `show` `bookSort` `onlyUpdateRead` `isPrivate` | **映射**（5 列未承接） |
| 3 | `book_sources` | 33 | `source`(12) | 全部在 `payload` 原文里；另抽出 `source_url` `name` `source_group` `enabled` `sort_order` `has_login` `has_rules` | 无（`mainJs` `eventListener` `customButton` `homepageModules` 等留在 payload，规则执行时可读） | **映射（字段级前向兼容）** |
| 4 | `chapters` | 17 | `book_toc_cache`(4) | 整章列表进 `chapters_json`；`url` `title` `index` `start` `end` `isVip` `isPay` `baseUrl` `tag` `wordCount` `variable` 在 JSON 内 | `imgUrl` `tocLevel` `reviewImg` `startFragmentId` `endFragmentId` `resourceUrl` | **映射**（6 列未承接） |
| 5 | `replace_rules` | 14 | `replace_rule`(15) | 除 `scopeSource` 外全部 | `scopeSource`（控制导入期 JSON 替换，非范围筛选） | **映射**（1 列未承接） |
| 6 | `cookies` | 2 | `cookie`(3) | `url` `cookie` | — | **映射** |
| 7 | `rssSources` | 46 | `rss_source`(8) | 全部在 `payload`；抽出 `source_url` `name` `source_group` `source_icon` `enabled` `sort_order` | 无 | **映射（字段级前向兼容）** |
| 8 | `ruleSubs` | 12 | `source_subscription`(10) | `id` `url` `enabled`(←`autoUpdate`) `customOrder` | `name` `js` `showRule` `sourceUrl` `updateInterval` `silentUpdate`；`type`≠0 整条跳过 | **映射**（仅 type=0） |
| 9 | `bookmarks` | 8 | `book_note`(18) | `bookmark=1` `note=content` `created_at=time` `chapter_index`；`chapter_url` 取 `book_toc_cache`；`start_offset/end_offset` 用 `bookText` 在 `book_content_cache` 重锚到段落起点；`excerpt` 取该段（无缓存时取 `bookText`）；`paragraph_anchor/position_checksum` 留空 | 无 `bookUrl/origin`：只按 `bookName + bookAuthor` 匹配唯一书架；0 本 `bookmarksUnmatched`、多本 `bookmarksAmbiguous` 不猜归属；无缓存/正文不匹配/匹配不唯一时仍保存但 `startOffset=0`、`stale=1`、`bookmarksStale`；上游 `chapterPos` 绝不直接当本机偏移；判重 `(created_at, chapter_index)` 或同章同段落；缺 `bookText` 的 MD3/扩展书签只留档；官方形态坏字段进 `errors`；原包始终留档 | **有限映射**（2026-12-22，原包留档） |
| 10 | `highlights` | 13 | — | — | 全部 | **无表** |
| 11 | `highlightRules` | 13 | — | — | 全部 | **无表** |
| 12 | `book_memos` | 3 | — | — | 全部 | **无表**（`book_note` 粒度不同） |
| 13 | `readRecord` | 13 | —（`reading_log` 粒度不同） | — | `deviceId` `lastRead` `author` `readTime`（累计毫秒） `lastChapter*` `coverUrl` `resolvedAuthor` `displayBookName` `displayAuthor` `metadataEditedAt` `bookAuthor` | **仅留档（不可无损映射）**：官方备份写出 `readRecord.json`；上游按设备 × 书保存累计毫秒，本机 `reading_log` 按日 × 书保存累计秒数，不能拆日或伪造 `lastRead` 当天记录；需另行批准书籍级累计记录模型 |
| 14 | `searchBooks` | 18 | — | — | 全部 | **不适用**（上游搜索结果临时表，本仓搜索走会话内存） |
| 15 | `search_keywords` | 3 | — | — | 全部 | **无表**（`searchHistory.json` 只留档） |
| 16 | `rssArticles` | 14 | — | — | 全部 | **无表**（正文不落库） |
| 17 | `rssReadRecords` | 10 | — | — | 全部 | **无表** |
| 18 | `rssStars` | 13 | — | — | 全部 | **无表**（`rssStar.json` 只留档） |
| 19 | `txtTocRules` | 7 | — | 文件留档 + `TocRulesRoutes.kt:140`（`apply-backup`）可套用 | `replacement` `chapterRule` `volumeRule` | **留档（可套用）** |
| 20 | `httpTTS` | 13 | — | 文件留档 + 可套用 | `pauseDuration` `speed` `synthesisThreadCount` | **留档（可套用）** |
| 21 | `dictRules` | 5 | — | 文件留档 | 全部 | **留档** |
| 22 | `keyboardAssists` | 4 | — | 文件留档 | 全部 | **留档** |
| 23 | `auto_task_rules` | 18 | — | — | 全部 | **不适用**（服务端无调度器，明确不做） |
| 24 | `book_source_check_states` | 6 | —（`source_health` 语义不同） | — | 全部；`bookSourceUrl` `revision` `sourceRevision` `status` `checkedAt` `detail` | **非官方备份范围**：上游注释明确为设备本地元数据，`Backup.kt` 不写、`Restore.kt` 不恢复；不得混入官方兼容或映射到 `source_health` |
| 25 | `caches` | 3 | `script_cache`(5) / `book_content_cache`(7) | 键值 + 截止时间形状相同 | — | **不适用**（上游缓存可再生，备份不带走） |
| 26 | `servers` | 5 | — | — | 全部（含凭据） | **不适用**（刻意不收） |

## 3. 本仓独有、上游没有的 9 张表

这 9 张是「服务端化」多出来的，对照时不该被算成「缺失」：

| 本仓表 | 用途 |
|---|---|
| `work` / `content_item` / `source_entry` / `local_asset` | 四层内容身份（书 / 内容项 / 来源条目 / 本地资产），上游只有 `books` 一张扁平表 |
| `book_content_cache` / `book_cache_status` | 正文缓存与缓存状态（上游 `caches` 是通用 KV，语义不同） |
| `source_health` | 书源健康度（与上游设备本地的 `book_source_check_states` 不是同一语义；后者不进官方备份） |
| `source_login_state` | 书源级登录态与变量（上游在 `SharedPreferences`/内存） |
| `cover_cache` / `log_entry` / `app_meta` | 封面索引、结构化日志、版本元数据 |

## 4. 列级差异：v75 → v113 到底多了什么

只列**列数有变化**的表（实测，非推断）：

| 表 | v75 | v113 | v135 | v75 之后新增的列 |
|---|---:|---:|---:|---|
| `books` | 31 | 34 | 35 | `durVolumeIndex` `chapterInVolumeIndex` `persistedCoverUrl` `remark` `isPrivate` `disableReadRecord` `listIntro` |
| `book_sources` | 30 | 33 | 33 | `mainJs` `eventListener` `customButton` `homepageModules` |
| `chapters` | 16 | 17 | 18 | `imgUrl` `tocLevel` `reviewImg` |
| `rssSources` | 35 | 46 | 45 | `enableReadRecord` `nextContentUrl` `preloadJs` `startHtml` `startStyle` `startJs` `showWebLog` `type` `preload` `cacheFirst` `searchUrl` `redirectPolicy` |
| `readRecord` | 4 | 13 | 5 | `author` `lastChapterTitle` `lastChapterIndex` `lastChapterPos` `coverUrl` `resolvedAuthor` `displayBookName` `displayAuthor` `metadataEditedAt` `bookAuthor` |
| `ruleSubs` | 7 | 12 | 7 | `updateInterval` `silentUpdate` `js` `showRule` `sourceUrl` |
| `replace_rules` | 13 | 14 | 13 | `scopeSource` |
| `book_groups` | 7 | 8 | 8 | `onlyUpdateRead` `isPrivate` |
| `txtTocRules` | 6 | 7 | 7 | `replacement` `chapterRule` `volumeRule` |
| `httpTTS` | 12 | 13 | 14 | `pauseDuration` `speed` `synthesisThreadCount` |
| `rssArticles` / `rssStars` | 12 / 11 | 14 / 13 | 14 / 13 | `type` `durPos` |
| `rssReadRecords` | 4 | 10 | 10 | `origin` `sort` `image` `type` `durPos` `pubDate` |
| `bookmarks` | 8 | 8 | 9 | `bookUrl`（MD3） |

对 legadoQ 的实际影响只有三处：`rssSources` 多出的 12 列全在 `payload` 里（不影响）、`books` 多出的列本仓不接（
`isPrivate` / `remark` 这类若将来做隐私书架才需要）、`readRecord` 从 4 列涨到 13 列说明上游扩展了设备、章节快照等元数据。
在唯一官方基线 `LegadoTeam/legado@330e606` 中，`readTime` 是**累计毫秒**，不是字数，也不是按日计时；本仓 `reading_log` 仍按日 × 书保存秒数，
两者不能因为名称相近就直接对齐。

## 5. MD3 多出的 39 张表要不要跟

v135 比 v113 多 39 张，全部集中在三块：**AI（provider/model/task/artifact/chat/memory/character/knowledge/outline）**、
**朗读（voice pool / speech analysis / segment / cast / bgm / cloud TTS）**、**标注扩展（book_marks / highlight 扩展列 / regex_cast）**。

对照本仓边界（`product/experimental/ai/` 已冻结、TTS 是「调外部接口拼音频」而非内置播报引擎），
这 39 张里只有 2 张属于阅读核心可考虑：`readRecordDetail` / `readRecordSession`（阅读统计明细）。
其余是客户端能力，**不构成缺口**——这条与 `研究-上游生态总报告对照` §4「不采纳的方向」一致，不重开。

## 6. 结论与建议动作

1. **不要把 `da17bb2` 当兼容基线**。它能证明「原版最后长什么样」，但本仓的语义基线已经是 v113；用它对照会漏掉
   5 张核心表。若确实要固定一个锚点，锚 **`LegadoTeam @ 330e606`（v113）**，与现有 `BACKUP_MATRIX` /
   `COMPATIBILITY_MATRIX` 的基线一致，不引入第二套口径。
2. 表级真正可做、且不需要用户样本的三件事（按性价比）：
   - `bookmarks` → `book_note`：**已做有限映射（2026-12-22）**——唯一书架匹配 + 目录/正文缓存重锚；核验不了的标 `stale`，不猜归属，上游 `chapterPos` 不直接落库，原包继续留档。
   - `readRecord` → `reading_log`：**当前不映射，只保留官方 `readRecord.json` 原文件**。上游是设备 × 书的累计毫秒，本机是按日 × 书的秒数；要真正恢复，需先获批新增书籍级累计阅读记录 schema 与迁移方案。
   - `book_source_check_states`：**不属于官方备份 / 恢复范围**，不实现。它是设备本地当前校验状态，不是历史时间线，也不能映射到本机 `source_health`。
3. 不要做的：`highlights` / `highlightRules` / `book_memos` 需要新表 + 新前端消费方，属功能而非兼容，单独立项。

## 7. 复现

```bash
# 三档 schema（上游自己导出的 Room JSON，无需 clone 整仓）
cd /e/legado && mkdir -p docs/.scratch/compat-schema
curl -s -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/CCSSNE/legado/contents/app/schemas/io.legado.app.data.AppDatabase/75.json?ref=da17bb2" \
  -o docs/.scratch/compat-schema/up-ccssne-da17bb2-v75.json
curl -s -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/LegadoTeam/legado/contents/app/schemas/io.legado.app.data.AppDatabase/113.json?ref=330e606" \
  -o docs/.scratch/compat-schema/up-legadoteam-330e606-v113.json
curl -s -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/HapeLee/legado-with-MD3/contents/app/schemas/io.legado.app.data.AppDatabase/135.json?ref=97893ac" \
  -o docs/.scratch/compat-schema/up-hapelee-97893ac-v135.json

# 表数 / 列数 / 新增列
node -e '
const fs=require("fs"),d=f=>JSON.parse(fs.readFileSync("docs/.scratch/compat-schema/"+f,"utf8")).database;
const cols=e=>[...e.createSql.matchAll(/`([A-Za-z0-9_]+)`\s+[A-Za-z]/g)].map(m=>m[1]);
for (const f of ["up-ccssne-da17bb2-v75.json","up-legadoteam-330e606-v113.json","up-hapelee-97893ac-v135.json"]) {
  const x=d(f); console.log(f, "v"+x.version, x.entities.length+" 表");
}'

# 本仓表与列
E:/Apps/DevTools/android-sdk/platform-tools/sqlite3.exe -readonly product/data/legado.sqlite \
  "select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name;"
E:/Apps/DevTools/android-sdk/platform-tools/sqlite3.exe -readonly product/data/legado.sqlite \
  "select group_concat(name, ',') from pragma_table_info('book_shelf');"
```
