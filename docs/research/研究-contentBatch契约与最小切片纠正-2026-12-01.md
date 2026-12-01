# contentBatch 真实契约与最小切片设计纠正（2026-12-01）

> 性质：只读源码核验，不改产品代码。承接 `研究-上游参考实现盘点-2026-12-01.md` §3.3「最小切片」与 §7「未决 1」，`研究-真实书源语料核验上游API缺口-2026-12-01.md`（本机语料 `contentBatch` 真调用 0）。
> 基线：上游 `LegadoTeam/legado` 固定提交 `330e606c4d57e08adc056ff8ab7a4132c784da9a`（只读副本 `E:/legado-out/upstream-legado`），本仓 HEAD `13df54f`。

## 0. 结论

承接文档 §7 未决 1 问「真实源上 contentBatch 返回数组还是 `{index:content}` 映射」——**两者都不是**。上游固定提交的测试给出了确定形态：书源在规则里循环调 `java.cacheContent(chapter, content)` **主动回存**，脚本不返回正文；`getContentBatchAwait` 返回的是**未回存的章节列表**交调用方单章兜底。因此承接文档 §3.3 最小切片的步骤 2/3/4（"返回 `[{index,content}]` → 按 index 回存 → 抛错全批降级"）是错误设计，必须按本文 §2 重写。

## 1. 真实规则形态（来自上游 androidTest，非推测）

`app/src/androidTest/java/io/legado/app/model/webBook/BatchContentDownloadTest.kt:27-31`：

```js
for (var i = 0; i < chapters.length; i++) {
    if (!java.cacheContent(chapters[i], 'batch-' + chapters[i].index)) throw 'save failed';
}
```

- `chapters` 由 `AnalyzeRule.kt:906` 注入 bindings（`bindings["chapters"] = batchContext?.chapters`）。
- JS 源（单文件 `mainJs`）走 `getContentBatch(chapters, book)` 函数（测试 `Fixture.setBatch`，:246），同样靠 `java.cacheContent` 回存。
- 规则外包装 `<js>…</js>` / `@js:` / 裸 JS / 连续 `<js>` 块都支持（`BookContent.kt:310-320`）。

## 2. 真实契约（逐条源码事实）

| 环节 | 上游实现 | 对最小切片的意义 |
|---|---|---|
| 入口 | `WebBook.getContentBatchAwait()`（`WebBook.kt:518`）：普通源走 `BookContent.analyzeContentBatch`，JS 源走 `JsSourceBook` | 入口分两种源；本仓只需普通源（无单文件 JS 源，见盘点 §2） |
| 规则执行 | `BookContent.analyzeContentBatch`（`BookContent.kt:283-331`）：构造 `BatchContentContext` → `setBatchContext` → `evalJS(script, chapters)` → `finally { close() }` → 返回 `missingChapters()` | 批量是一次 `evalJS`，与逐章共用沙箱；`chapters` 作为 JS 数组传入 |
| 回存 | `java.cacheContent(chapter, content)` → `BatchContentContext.saveContent`（`BatchContentContext.kt:122`）：**同步锁内** resolve → replaceRegex → `BookHelp.saveContent(..., token)` → 记 `savedIndexes` | 回存是 push（脚本调 API），不是 pull（引擎读返回值） |
| 章节身份 | `resolveChapter`（:79-85）：只接受**章节对象**或**唯一命中 URL**；**刻意不接受纯数字**（数组下标 vs `chapter.index` 无法区分，认错即静默写错章节）。按 `index` 判定；重复 URL 由 `resolveByUrl`（:87-94）用 `singleOrNull()` 拒绝歧义 | 不能按数组下标回存，必须传章节对象；本仓若做须暴露带 `index` 的章节对象给脚本（本仓 `JsSandbox.kt:527` 已暴露 `index`） |
| 缓存版本令牌 | `saveContent` 要 `saveTokens[chapter.index]`（`ContentSaveToken`），由 `BookHelp.contentSaveToken(book, it)` 在请求开始时生成（`BookContent.kt:298`）；迟到写入被令牌拒绝 | 本仓无 `ContentSaveToken` 等价物（`grep ContentSaveToken product/app/src/main/kotlin/` 零命中），要移植必须补这套版本令牌，否则批量与单章/手动编辑并发时会互相覆盖 |
| 正文替换 | `applyContentReplace`（:106-119）对回存正文套 `replaceRegex`，与单章一致；空串返回 false（不保存） | 沿用本仓现有 replaceRegex 管线即可 |
| 降级 | `missingChapters()`（:152-154）= 本批未被回存的章节；调用方按普通单章流程重试（测试 :142 `partialScriptFailureKeepsSavedChapterAndOnlyRetriesMissingChapter`） | **部分成功保留**：脚本保存的章不回滚，只重试未回存的；不是"抛错全批降级" |
| 并发限流 | `ConcurrentRateLimiter(bookSource).getConcurrentRecord()` 每批算一次（`BookContent.kt:307`），批内书源自己发的请求由 `AnalyzeUrl` 各自限流 | 与本仓 `SourceConcurrentRate` 每源限速互补，批量入口也要过一次限速记录 |
| 错误处理 | `saveContent` 对未唯一匹配/缺令牌抛 `NoStackTraceException`（:126/:130）；`evalJS` 异常按单章同样规则记录 | 需带章节信息的明确错误，不能静默吞掉 |

## 3. 纠正后的最小切片（承接文档 §3.3）

1. **模型**：`SourceCodec` 透传 `ruleContent.contentBatch` / `maxBatchSize`（未知字段原文保留，预计无需改表）——先加一条"不丢字段"判据确认。
2. **引擎**：新增 `RuleRunner.contentBatch(source, book, chapters)`，在**一次**沙箱调用里注入 `chapters` 数组（用本仓 `JsSandbox` 的 `eval`，绑定 `chapters`），并在 JS 侧绑定 `java.cacheContent(chapter, content)`。
3. **章节对象**：传给脚本的每章必须带 `index` 且能被 `cacheContent` 反解回本批章节；本仓 `chapter.index` 已暴露（`JsSandbox.kt:527`），但缺"章节对象 → 本批元素"的映射表，需新增（禁止纯数字下标）。
4. **缓存版本令牌**：新增轻量 token（请求开始时按 chapter 取版本，回存时校验），替代上游 `ContentSaveToken`，防止迟到批量写入覆盖编辑/单章刷新。这是承接文档完全遗漏的成本项。
5. **回存与替换**：`cacheContent` 内套本仓 replaceRegex + 写 `book_content_cache`，空串拒绝；记录已回存 index。
6. **降级**：脚本跑完后返回未回存章节列表，交 `BookCacheService` 按现有逐章流程重试（部分成功保留）。
7. **判据**（对齐上游测试语义）：
   - 3 章一次全回存 → 缓存 3 章、`index` 对齐、返回空列表；
   - 只回存 2 章 → 剩 1 章走逐章、最终 3 章都有正文；
   - 脚本中途抛错 → 已存章保留、未存章逐章兜底；
   - 传数字下标 → 拒绝（不是静默写错章）；
   - 重复 URL 多章 → 必须传章节对象，URL 歧义时拒绝；
   - 迟到批量写入 → 被版本令牌拒绝，不覆盖之后的编辑；
   - replaceRegex 产生空串 → 不保存。
8. **前置**：本机三份真实语料 `contentBatch` 真调用 0（见语料核验文档），**没有金样本**。以上判据只能证明机制符合上游测试语义，不能证明真实源可用；落地前仍需 1 条真实 `contentBatch` 源验证形态（尤其"章节对象 vs url 字符串"的实际传参）。

## 4. 与承接文档的差异清单

| 承接文档 §3.3 | 本文纠正 |
|---|---|
| 步骤 2："返回 `[{index, content}]`" | 脚本不返回正文，主动调 `java.cacheContent(chapter, content)` |
| 步骤 3："按 `index` 写缓存" | 需章节对象反解表 + 缓存版本令牌；纯数字下标必须拒绝 |
| 步骤 4："批量规则抛错 → 全批降级逐章且不写半截缓存" | 部分成功保留；只重试 `missingChapters()` |
| 未提 `ContentSaveToken` | 必须补版本令牌，否则并发覆盖 |
| 未提能力分两种源 | 普通源走规则、JS 源走 `getContentBatch`；本仓可只做普通源 |

## 5. 复现命令

```bash
UP=/e/legado-out/upstream-legado
# 真实规则形态
sed -n '27,43p' $UP/app/src/androidTest/java/io/legado/app/model/webBook/BatchContentDownloadTest.kt
# 契约三件套
grep -n 'setBatchContext\|bindings\["chapters"\]' $UP/app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeRule.kt
grep -n -A 45 'fun saveContent\|fun resolveChapter\|fun missingChapters' $UP/app/src/main/java/io/legado/app/model/BatchContentContext.kt
grep -n -A 55 'suspend fun analyzeContentBatch' $UP/app/src/main/java/io/legado/app/model/webBook/BookContent.kt
# 本仓缺口
grep -rn 'java.cacheContent\|ContentSaveToken\|contentSaveToken' /e/legado/product/app/src/main/kotlin/ || echo 'NOT BOUND'
grep -n '"index"' /e/legado/product/app/src/main/kotlin/io/legado/rules/JsSandbox.kt | head
```

## 6. 未决

1. 真实 `contentBatch` 源的章节传参形态（章节对象 / url 字符串）——上游测试两种都覆盖，但本机语料无样本，无法断言真实源用哪种。**2026-12-01 复核**：三份语料（7441/6755/5598 条）连子串 `contentBatch` 命中都是 0，无法收口，维持"需金样本"结论。
2. 本仓 `ContentSaveToken` 轻量版的落点：复用现有缓存版本号还是新增字段，需在实现阶段核验 `CacheDao` 的写入版本机制。**2026-12-01 已核验（见 §7）**：`book_content_cache` 无版本/令牌列、`cacheBookContent` 是无条件 upsert，本仓没有可复用的内容版本令牌，必须新增。
3. 是否要做 JS 源 `getContentBatch` 分支：本仓不支持单文件 JS 源执行，可先只做普通源，留扩展点。

## 7. 缓存版本令牌落点核验（收口未决 2，2026-12-01）

只读核验本仓缓存写入路径，回答"`ContentSaveToken` 轻量版能否复用现有机制"：**不能，必须新增字段**。逐条事实：

| 核验项 | 本仓现状 | 对 contentBatch 的意义 |
|---|---|---|
| 内容缓存表结构 | `Schema.kt:73-79` `book_content_cache` 主键 `(source_id, book_url, chapter_url)`，列只有 `chapter_index/title/content/cached_at`，**无 version/token 列** | 没有可复用的版本号字段 |
| 内容缓存写入 | `CacheDao.kt:428-447 cacheBookContent`：`on conflict(...) do update` **无条件覆盖** content/title/cached_at | 迟到批量写会静默盖掉期间的单章刷新/编辑，正是令牌要防的场景 |
| 写入调用点 | 3 处：`BookCacheService.kt:140`（整本缓存刷新）、`ReadingRoutes.kt:223` 与 `:256`（单章读取回填）——全部走无条件 upsert | 令牌若加，这 3 处都要过令牌校验，否则批次外写入仍能覆盖 |
| `position_version` 能否借用 | `ReadingDao.kt:36-40` 的 `on conflict do update` 把 `position_version=excluded.position_version` **盲目覆盖**，是客户端传入值、**不是 CAS 守卫**；语义是"阅读位置版本记录" | 不能借用：它本身不防并发，借来也给不了令牌保护 |
| 本仓真正的 CAS 样板 | `SourcesDao.kt:162-176 saveSource`：`expectedVersion` 不符抛 `VersionConflict`（`Database.kt:188`），路由翻 409（`SourcesRoutes.kt:268`） | 这是可照搬的模式：读当前版本→比对→不符拒绝→匹配才 `version+1` 写 |
| 结论 | 内容缓存无任何乐观锁；唯一 CAS 样板在 `source` 表 | 轻量令牌=给 `book_content_cache` 加一列 `content_version`（或 `save_token`），请求开始时按章记录、回存时带值比对（照 `saveSource` 模式），3 个写入点统一接入。成本：一次迁移（参照 `position_version` 的 `Migration.kt` add column 幂等写法）+ 3 处写入改造 + 令牌生成/比对逻辑。**这坐实了承接文档完全遗漏的成本项** |

复现：

```bash
grep -n 'book_content_cache' /e/legado/product/core/data/src/main/kotlin/io/legado/data/core/Schema.kt
grep -n -A 20 'fun Database.cacheBookContent' /e/legado/product/app/src/main/kotlin/io/legado/data/CacheDao.kt
grep -rn 'cacheBookContent' /e/legado/product/app/src/main/kotlin/
grep -n 'expectedVersion\|VersionConflict' /e/legado/product/app/src/main/kotlin/io/legado/data/SourcesDao.kt
```
