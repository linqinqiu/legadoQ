# preUpdateJs 意图核验与兼容内核现状（2026-11-29）

> 性质：对 `研究-书源JS与字段缺口实测-2026-11-13.md` §5.4 遗留判据的闭合核验，只读研究，不改产品代码。
> 方法：源码逐点 grep + 前端调用链跟踪 + DB 只读查询；所有结论附 `文件:行` 或可复现命令。
> 核验基线：HEAD `538681b`（P0/P1 已落地），工作树仅三项在途（PinnedProxy/其测试/CHANGELOG），与本核验无关。

---

## 0. 先纠正一个假设

起初怀疑「权威文档未同步、C-05 已实现却仍写未实现」。**实测证伪该假设**：

| 项 | 结论 | 证据 |
|---|---|---|
| `java.t2s`/`java.s2t` | **已实现**，2026-11-16 落地 | 提交 `f8d41cf`；`rules/ScriptConvert.kt` + `JsSandbox.kt:1309-1315`；测试 `ScriptConvertTest`/`JsScriptConvertBridgeTest` |
| `globalThis.environment` | **已实现**，2026-11-13 落地 | 提交 `2cdf9d8`；`JsSandbox.kt:417-421` 只读常量 `{IS_LEGADO_SIGMA:false}`；测试 `JsEnvironmentBridgeTest` |
| `compatibility.md`/`STATUS.md` | **准确**，无需修 | `product/docs/compatibility.md:90`、`docs/STATUS.md:230` 均已写明实现日期与判据 |

结论：C-05 的「实现侧」已闭合。本轮不再改这两份文档。

---

## 1. 数据语料 caveat（重要）

`product/data/legado.sqlite` 现为**空库**：`source=0`、`book_shelf=0`；5 份备份库 source 也全为 0。2026-11-13 那份 5,600 条源的语料已不在本机。

复现：
```bash
DB="file:E:/legado/product/data/legado.sqlite?mode=ro"
SQ="/e/Apps/DevTools/android-sdk/platform-tools/sqlite3.exe"
"$SQ" "$DB" "select count(*) from source;"                     # 0
for f in product/data/backups/*.sqlite; do "$SQ" "$f" "select count(*) from source;"; done  # 全 0
```

因此本文沿用 2026-11-13 快照里的计数（36/6/42/8/51），**不重新声称实测**；新结论只依赖当前源码与调用链，可复现。

---

## 2. 字段执行缺口与当前状态（源码复核）

| 字段 | 非空条数（11-13 快照） | 当前执行点 | 判定 |
|---|---:|---|---|
| `ruleToc.preUpdateJs` | 36（32 条只想刷新 `tocUrl`） | 全仓无执行；`refreshTocUrl`/`reGetBook` **未绑定** | 见 §3 |
| `ruleToc.formatJs` | 6 | `RuleRunner.chapters()` → `formatTocChapters()`，目录最终顺序后逐章执行 | 已实现并撤销不执行告警 |
| `concurrentRate` | 42 | 无每源速率闸门；只有全局并发（`Semaphore`：缓存 `CACHE_CONCURRENCY`、搜索/体检 16、批量刷新 3），`java.sleep` 单次上限 `MAX_SLEEP_MS` | 维持告警，形态不符（每源限速 vs 全局并发） |
| `ruleContent.webJs` | 8 | N/A（无 WebView） | 形态冲突，非缺口 |

佐证行：
- `source/SourceCodec.kt` 的 `scanIncompatibilities()`：对仍未执行的 `preUpdateJs` / `concurrentRate` / `webJs` 逐条告警（非空才提示）。
- `JsSandbox.kt:1500-1505`：`refreshBookInfo`/`refreshBookToc`/`refreshContent` 绑的是 `reUiFn`，只置 `reRenderUi=true`（UI 重渲染信号），**不重取数据**；`refreshTocUrl`/`reGetBook` 连这个都没有。
- `compatibility.md:54`：上游语义与本机计数均已登记。

---

## 3. 核心判据闭合：preUpdateJs 意图是否已被现有链路覆盖？

11-13 文档 §5.4 原文：「动手前先确认『详情每次都取、`tocUrl` 已是最新』是否已覆盖其意图；否则要补的是『目录更新前重取详情』这条链路，而不是执行任意 JS。」

逐路径核验：

### 3.1 搜索 / 换源路径 —— 已覆盖

- `web/src/lib/searchStore.ts:118` `loadSourceBook`：`const details = await api.details(...)` → `:160` `api.chapters(sourceId, safeDetails.tocUrl)`。
- `web/src/features/bookshelf/ShelfPage.tsx:262,322`、`ReaderScreen.tsx:1189`：换源前先 `api.details()`。
- 即：经搜索/换源打开时，**每次都重取详情**，用详情里的新 `tocUrl` 取目录。32 条 `refreshTocUrl`/`reGetBook` 源「重取详情拿最新目录地址」的意图，在这条路径上已满足。

### 3.2 服务端 fallback —— 部分覆盖

- `http/ReadingRoutes.kt:115-120`：`/books/chapters` 先按 `bookUrl` 直取目录；空结果时 `runner.details(...)` 重取详情，用 `details.tocUrl` 再取目录并落缓存。
- 但触发条件是「无目录缓存 且 按书页直取为空」（`:92-97` 缓存命中直接返回）。所以这是**冷启动兜底**，不是每次刷新。

### 3.3 书架日常打开路径 —— 未覆盖（真实缺口）

- `web/src/main.tsx:567-599` `openShelfItem`：**不调** `api.details()`，直接用书架存储的 `item.tocUrl`（`:575`）→ `api.chapters(sourceId, safeDetails.tocUrl)`（`:583`）。
- 服务端 `/books/chapters` 缓存命中即返回（`ReadingRoutes.kt:92-96`），不重取详情。
- 书架 `item.tocUrl` 来自 `book_shelf.toc_url`（`ShelfDao.kt:21` 的 `SHELF_SELECT`），只在加架/换源时写入（`ShelfDao.kt:32,333`）。
- 目录缓存失效点仅三处：移出书架（`:242`）、批量移出（`:272`）、换源（`:326`）。**没有「刷新目录」这一动作**。

结论：**书架日常打开路径既不重取详情、也不刷新 `tocUrl`，且无 TOC 缓存清理解法**。对那 32 条靠 `preUpdateJs` 轮换目录地址的源，一旦地址失效，用户只能换源或移出重加来自救。

### 3.4 一个连带的文案错配（低优先，非功能缺陷）

`web/src/lib/loadErrors.ts:60`：HTTP 章节地址错误提示「目录可能已经改版，先『刷新目录』再重试」。但目录抽屉里唯一的按钮实际是「刷新正文（单章或批量回源重取）」（`TocDrawerHeader.tsx:61`），走 `/books/content-refresh`（`ReaderScreen.tsx:2174` → `RefreshChaptersModal.tsx:100`），**不重取目录列表**。提示里让用户做的事在 UI 上并不存在。建议后续把文案改为「换源，或移出书架后重新加入」。

---

## 4. 判定与建议顺序

1. **不要实现 `preUpdateJs`（任意 JS）**。32/36 条的真实意图只是「取详情拿新 `tocUrl`」；执行任意 JS 是高风险、无契约（`refreshTocUrl` 语义都没绑定），收益不抵风险。这与 11-13 文档 §5.4 的判断一致。
2. **若要补，补的是「刷新目录」链路**（非 JS）：新增一个动作 = 重取详情（`runner.details`）→ 拿新 `details.tocUrl` → 清该 `(source_id, book_url)` 的 `book_toc_cache` → 用新地址重取目录并落缓存。落点：`ShelfDao`/`CacheDao` 加失效函数 + `ReadingRoutes` 加端点 + UI 一个按钮。属 P1 产品能力，**需单独排期与验收**，本轮不做。
3. **`formatJs` 已实现**（2026-11-29）：按上游 `BookChapterList.kt` 在目录最终顺序后逐章执行，支持 `index` / `title` / `chapter` / `gInt` 与单章异常隔离；`concurrentRate` / `webJs` 仍维持校验告警。
4. **文案错配（§3.4）**：一行改动，可随下次阅读器改动顺手修。

---

## 5. 复现命令汇总

```bash
cd /e/legado
# C-05 实现侧
grep -rn 't2s\|s2t' product/app/src/main/kotlin/io/legado/rules/JsSandbox.kt
grep -n 'environment' product/app/src/main/kotlin/io/legado/rules/JsSandbox.kt | head
git show -s --format='%h %ad %s' --date=short f8d41cf 2cdf9d8

# 未执行字段与已实现的 formatJs
grep -rn -E 'preUpdateJs|concurrentRate|formatJs' product/app/src/main/kotlin/
grep -rn -E 'refreshTocUrl|reGetBook' product/app/src/main/kotlin/ || echo 'NOT BOUND'

# 三条打开路径
grep -n 'api.details\|api.chapters' product/web/src/lib/searchStore.ts
grep -n 'api.details\|api.chapters\|tocUrl' product/web/src/main.tsx | head
grep -n 'cachedToc\|runner.details\|runner.chapters' product/app/src/main/kotlin/io/legado/http/ReadingRoutes.kt

# TOC 缓存失效点
grep -rn 'delete from book_toc_cache' product/app/src/main/kotlin/

# 语料现状
/e/Apps/DevTools/android-sdk/platform-tools/sqlite3.exe \
  "file:E:/legado/product/data/legado.sqlite?mode=ro" "select count(*) from source;"
```

## 6. 处置记录（2026-11-30）

- **「刷新目录」链路已补齐，但仍不执行 `preUpdateJs`**：`POST /api/books/chapters` 的 `force=true` 现在先重取详情与目录，成功且目录非空后才在同一事务内清旧缓存、写入新缓存并更新已有 `book_shelf.toc_url`；响应改为 `{chapters,tocUrl}`，普通请求仍返回章节数组。空目录、超时、上游异常或本地书强制刷新统一返回 502，不再用正文缓存派生目录冒充刷新成功。
- 清理只针对书页地址、明确的 `/toc` 派生地址和事务内读到的旧书架指针，不再用子串匹配误删同前缀书籍。普通请求回源前记录缓存版本，写回时在事务内校验；若强制刷新已先提交，即使目录地址不变也靠别名缓存时间戳拦住迟到旧写入。4 秒截止复用 `RuleIoCancellation` 中断阻塞调用，任一步写入失败整体回滚。
- 阅读器 `handleRefreshToc` 同时更新 `chapters` 与 `details.tocUrl`，并写回 sessionStorage；未加架书籍只写目录缓存，不插入书架记录。
- 判据：`TocRefreshHttpTest` 十项（成功回传与指针更新、普通冷请求数组与双地址缓存、空目录 502、上游异常 502、写入失败回滚、超时 502、未加架不插入、同前缀缓存不误删、本地书 force 502、迟到普通请求不覆盖）+ `CacheDaoTocTest` 三项（精确与派生缓存清理、通配符按字面量、同地址刷新仍使旧写入失效）+ `api-client.test.ts` 的刷新响应形状回归；HTTP 夹具把 `preUpdateJs` 设为抛错，强制刷新仍成功，证明未执行。`preUpdateJs` / `concurrentRate` / `webJs` 的零执行状态不变。
