package io.legado

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.sql.DriverManager
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import io.legado.cache.CachedCover
import io.legado.data.Database
import io.legado.data.beginBookCache
import io.legado.data.cacheBookContent
import io.legado.data.cachedChapterMeta
import io.legado.data.cachedChapterUrls
import io.legado.data.cachedContent
import io.legado.data.coverContentType
import io.legado.data.deleteSubscription
import io.legado.data.finishBookCache
import io.legado.data.getCachedChaptersFallback
import io.legado.data.orphanCachedChapters
import io.legado.data.orphanCachedChapterTexts
import io.legado.data.saveTocCache
import io.legado.data.tocChapters
import io.legado.data.getProgress
import io.legado.data.healthSearchOrder
import io.legado.data.importSources
import io.legado.data.listBookshelf
import io.legado.data.listExploreSources
import io.legado.data.listHealthResults
import io.legado.data.listSearchSourceRecords
import io.legado.data.listSourceRecords
import io.legado.data.listSources
import io.legado.data.listSubscriptions
import io.legado.data.recordSubscriptionFailure
import io.legado.data.removeBookshelf
import io.legado.data.saveBookshelf
import io.legado.data.saveHealthResults
import io.legado.data.saveProgress
import io.legado.data.saveSubscription
import io.legado.data.setBookshelfCompleted
import io.legado.data.switchBookshelf
import io.legado.data.updateBookCacheProgress
import io.legado.data.updateBookshelfCover
import io.legado.data.updateBookshelfInfo
import io.legado.model.BookshelfInfoUpdateRequest
import io.legado.model.BookshelfWriteRequest
import io.legado.model.CachedChapterOrphan
import io.legado.model.CachedChapterText
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReadingProgress
import io.legado.model.SearchResult
import io.legado.model.SourceHealthCheckItem
import io.legado.model.SubscriptionWriteRequest
import io.legado.model.SwitchTocHint

class DatabaseTest {
    @Test
    fun `saves and reads chapter scroll position`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            database.saveProgress(ReadingProgress("source", "book", "chapter", 3, 0.42))

            val progress = database.getProgress("source", "book")!!
            assertEquals(3, progress.chapterIndex)
            assertEquals(0.42, progress.scrollPosition, 0.0001)
            database.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `migrates existing reading progress with a zero scroll position`() {
        val path = temporaryDatabase()
        try {
            DriverManager.getConnection("jdbc:sqlite:$path").use { database ->
                database.createStatement().use { statement ->
                    statement.executeUpdate("create table reading_progress (source_id text not null, book_url text not null, chapter_url text not null, chapter_index integer not null, updated_at integer not null, primary key (source_id, book_url))")
                    statement.executeUpdate("insert into reading_progress values ('source', 'book', 'chapter', 2, 1)")
                }
            }

            val database = Database(path)
            database.initialize()

            assertEquals(0.0, database.getProgress("source", "book")!!.scrollPosition, 0.0)
            database.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `removing shelf item clears its progress and returns an orphaned cover`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val book = BookshelfWriteRequest("source", "book", "书名", "作者", "toc", "cover")
            database.saveBookshelf(book, CachedCover("a".repeat(64), "image/jpeg"))
            database.saveProgress(ReadingProgress("source", "book", "chapter", 3, .42))
            assertEquals(1, database.listBookshelf().size)
            assertEquals("a".repeat(64), database.removeBookshelf("source", "book"))
            assertEquals(0, database.listBookshelf().size)
            assertEquals(null, database.getProgress("source", "book"))
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `alternate sources persist on save and update on switch`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val alt1 = SearchResult("alt-source-1", "测试书", "测试作者", "https://alt1.com/book")
            val alt2 = SearchResult("alt-source-2", "测试书", "测试作者", "https://alt2.com/book")
            val book = BookshelfWriteRequest("main-source", "https://main.com/book", "测试书", "测试作者", "toc", alternateSources = listOf(alt1, alt2))
            database.saveBookshelf(book, null)

            val shelf = database.listBookshelf().single()
            assertEquals(2, shelf.alternateSources.size)
            assertEquals("alt-source-1", shelf.alternateSources[0].sourceId)
            assertEquals("alt-source-2", shelf.alternateSources[1].sourceId)

            // Switch source to alt1
            val switched = database.switchBookshelf("main-source", "https://main.com/book", BookshelfWriteRequest("alt-source-1", "https://alt1.com/book", "测试书", "测试作者", "toc"), null).item
            assertEquals("alt-source-1", switched.sourceId)
            val altSourceIds = switched.alternateSources.map { it.sourceId }
            assertTrue(altSourceIds.contains("main-source"))
            assertTrue(altSourceIds.contains("alt-source-2"))
            org.junit.Assert.assertFalse(altSourceIds.contains("alt-source-1"))
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `shelf completion state persists and old shelves migrate as unread`() {
        val path = temporaryDatabase()
        try {
            DriverManager.getConnection("jdbc:sqlite:$path").use { database ->
                database.createStatement().use { statement ->
                    statement.executeUpdate("create table book_shelf (source_id text not null, book_url text not null, name text not null, author text, toc_url text not null, cover_url text, cover_key text, last_read_at integer not null, primary key (source_id, book_url))")
                    statement.executeUpdate("insert into book_shelf values ('old', 'book', '旧书', null, 'toc', null, null, 1)")
                }
            }
            val database = Database(path); database.initialize()
            assertEquals(false, database.listBookshelf().single().completed)

            database.saveBookshelf(BookshelfWriteRequest("source", "book", "新书", tocUrl = "toc"), null)
            assertEquals(true, database.setBookshelfCompleted("source", "book", true)!!.completed)
            assertEquals(true, database.listBookshelf().first { it.sourceId == "source" }.completed)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `batch import deduplicates source URLs and overwrites existing sources`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val first = """{"bookSourceUrl":"https://source.example","bookSourceName":"初版"}"""
            val replacement = """{"bookSourceUrl":"https://source.example","bookSourceName":"更新版"}"""

            val initial = database.importSources(listOf(first, replacement))
            assertEquals(1, initial.imported)
            assertEquals(1, initial.skipped)
            assertEquals("更新版", database.listSources(null).single().name)

            val update = database.importSources(listOf(first))
            assertEquals(0, update.imported)
            assertEquals(1, update.updated)
            assertEquals("初版", database.listSources(null).single().name)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    /**
     * 重新导入（兄弟包备份）时：备份给的分组照常落地，本机的**体检标签**要跟过来。
     *
     * 体检结论是写进 `bookSourceGroup` 的，导入整体覆盖会把它抹掉 ——
     * 用户看到的是「刚体检完，导一次备份全没了」。用户自己写的其它标签仍以备份为准。
     */
    @Test
    fun `重新导入时备份分组照常更新，本机体检标签跟过来`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.importSources(listOf(
                """{"bookSourceUrl":"https://s.example","bookSourceName":"源","bookSourceGroup":"体检可用 小说"}""",
                """{"bookSourceUrl":"https://empty.example","bookSourceName":"空分组"}""",
            ))
            // 第二次导入带的是兄弟包里那套分类
            database.importSources(listOf(
                """{"bookSourceUrl":"https://s.example","bookSourceName":"源","bookSourceGroup":"其他"}""",
                """{"bookSourceUrl":"https://empty.example","bookSourceName":"空分组","bookSourceGroup":"包内分类"}""",
            ))

            val groups = database.listSources(null).associate { it.id to it.group }
            assertEquals("备份的分类要落地，体检标签要跟过来", "其他 体检可用", groups["https://s.example"])
            assertEquals("本机没有体检标签时就用包内的", "包内分类", groups["https://empty.example"])
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    /** 搜索取源时要把兄弟包的 `weight` 一起取回来，排序才有得用。 */
    @Test
    fun `search source records carry weight from payload`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.importSources(listOf(
                """{"bookSourceUrl":"https://heavy.example","bookSourceName":"重","weight":900}""",
                """{"bookSourceUrl":"https://plain.example","bookSourceName":"普通"}""",
            ))
            val weights = database.listSearchSourceRecords(null).associate { it.id to it.weight }
            assertEquals(900, weights["https://heavy.example"])
            assertEquals("没写 weight 就是 0", 0, weights["https://plain.example"])
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `search source records load enabled sources in one filtered query`() {        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.importSources(listOf(
                """{"bookSourceUrl":"https://enabled.example","bookSourceName":"可用"}""",
                """{"bookSourceUrl":"https://disabled.example","bookSourceName":"停用","enabled":false}""",
            ))

            assertEquals(listOf("https://enabled.example"), database.listSearchSourceRecords(null).map { it.id })
            assertEquals(listOf("https://enabled.example"), database.listSearchSourceRecords(listOf("https://enabled.example")).map { it.id })
            assertEquals(0, database.listSearchSourceRecords(listOf("https://disabled.example")).size)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    /** B1-1（G6）：体检结论只写 `source_health`，不许碰 `source` 的 payload（规则列）。 */
    @Test
    fun `体检写回不触碰 source 规则列`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val url = "https://health-writeback.example"
            database.importSources(listOf(
                """{"bookSourceUrl":"$url","bookSourceName":"源","searchUrl":"/s?q={{key}}","ruleSearch":{"bookList":"$.data","name":"$.t"}}""",
            ))
            val before = database.listSourceRecords(listOf(url)).getValue(url).json

            database.saveHealthResults(listOf(
                SourceHealthCheckItem(
                    id = url,
                    name = "源",
                    ok = true,
                    latencyMs = 12L,
                    statusCode = 200,
                    statusCategory = "valid",
                ),
            ))

            val after = database.listSourceRecords(listOf(url)).getValue(url).json
            assertEquals("体检写回不许改书源规则/字段", before, after)
            assertTrue("规则原文必须还在", after.contains("\"bookList\":\"$.data\""))
            assertEquals(1, database.listHealthResults().size)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `health check source records load in one batch and include named disabled sources`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.importSources(listOf(
                """{"bookSourceUrl":"https://enabled.example","bookSourceName":"可用"}""",
                """{"bookSourceUrl":"https://disabled.example","bookSourceName":"停用","enabled":false}""",
            ))

            // 不给 ids：只取启用源（与体检"没点名就只体检启用中"的口径一致）
            assertEquals(setOf("https://enabled.example"), database.listSourceRecords(null).keys)
            // 点名 ids：停用源也要取到（体检允许点名停用源），且 payload 完整带回来
            val named = database.listSourceRecords(listOf("https://disabled.example"))
            assertEquals(setOf("https://disabled.example"), named.keys)
            assertTrue(named.getValue("https://disabled.example").json.contains("停用"))
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `uncheckable health results persist without becoming search priority`() {
        val path = temporaryDatabase()
        val database = Database(path)
        try {
            database.initialize()
            database.saveHealthResults(listOf(
                SourceHealthCheckItem(
                    id = "local://source",
                    name = "本地源",
                    ok = false,
                    latencyMs = 120L,
                    statusCode = 200,
                    statusCategory = "uncheckable",
                    error = "源地址不是 HTTP 链接",
                ),
            ))

            val saved = database.listHealthResults().single()
            assertEquals("uncheckable", saved.statusCategory)
            assertFalse(saved.ok)
            assertEquals("源地址不是 HTTP 链接", saved.error)
            assertEquals(2 to 120L, database.healthSearchOrder().getValue("local://source"))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `subscription records preserve failure state and can be removed`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val subscription = database.saveSubscription(SubscriptionWriteRequest("https://example.com/sources.json"))
            database.recordSubscriptionFailure(subscription.id, "网络超时")
            assertEquals("网络超时", database.listSubscriptions().single().lastError)
            assertEquals(true, database.deleteSubscription(subscription.id))
            assertEquals(0, database.listSubscriptions().size)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `initialization enables WAL mode`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()
            DriverManager.getConnection("jdbc:sqlite:$path").use { conn ->
                val mode = conn.createStatement().use { statement -> statement.executeQuery("pragma journal_mode").use { result -> result.next(); result.getString(1) } }
                assertEquals("wal", mode.lowercase())
            }
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `book content cache is served and removed with its shelf item`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val book = BookshelfWriteRequest("source", "book", "书名", "作者", "toc")
            database.saveBookshelf(book, null)
            database.beginBookCache("source", "book", 1)
            val cacheResult: Unit = database.cacheBookContent("source", "book", "chapter", ChapterContent("第一章", "已缓存正文"))
            assertEquals(Unit, cacheResult)
            database.finishBookCache("source", "book")

            assertEquals("已缓存正文", database.cachedContent("source", "book", "chapter")!!.content)
            assertEquals("ready", database.listBookshelf().single().cacheState)
            assertEquals(1, database.listBookshelf().single().cachedChapters)
            database.removeBookshelf("source", "book")
            assertEquals(null, database.cachedContent("source", "book", "chapter"))
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `cached chapter keeps raw content and pipeline version`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            // 书源章节：原文 + 净化版本一起落库，读回时三个字段都在。
            database.cacheBookContent(
                "source", "book", "chapter",
                ChapterContent("第一章", "净化后正文"),
                raw = "原文正文",
                version = "sha256-128:v1",
            )
            val meta = database.cachedChapterMeta("source", "book", "chapter")!!
            assertEquals("净化后正文", meta.content)
            assertEquals("原文正文", meta.rawContent)
            assertEquals("sha256-128:v1", meta.contentVersion)
            assertEquals("净化后正文", database.cachedContent("source", "book", "chapter")!!.content)

            // 媒体/无原文章节覆盖写：旧原文必须清掉，否则重算会拿旧原文配新正文。
            database.cacheBookContent("source", "book", "chapter", ChapterContent("第一章", "https://cdn.test/a.m4a"))
            val overwritten = database.cachedChapterMeta("source", "book", "chapter")!!
            assertEquals(null, overwritten.rawContent)
            assertEquals(null, overwritten.contentVersion)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `switching a shelf source clears old cached data`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.saveBookshelf(BookshelfWriteRequest("old", "old-book", "书名", "作者", "old-toc"), null)
            database.saveProgress(ReadingProgress("old", "old-book", "chapter", 2))
            database.cacheBookContent("old", "old-book", "chapter", ChapterContent(content = "旧缓存"))

            val result = database.switchBookshelf(
                "old",
                "old-book",
                BookshelfWriteRequest("new", "new-book", "书名", "作者", "new-toc"),
                null,
                newChapterHints = listOf(SwitchTocHint(0, "第一章", "new-chapter")),
            ).item
            
            assertEquals("new", result.sourceId)
            assertEquals("new-book", result.bookUrl)
            // 进度不再随旧键消失：它被搬到新键（P0-1），旧键读不到只是因为它已经迁走。
            assertEquals(null, database.getProgress("old", "old-book"))
            assertNotNull(database.getProgress("new", "new-book"))
            assertEquals(null, database.cachedContent("old", "old-book", "chapter"))
            assertEquals(1, database.listBookshelf().size)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `listSources projects summary fields without loading large payload`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            val largePayload = "{\"bookSourceUrl\":\"https://source.large\",\"bookSourceName\":\"大型书源\",\"bookSourceGroup\":\"精品\",\"customData\":\"" + "X".repeat(20000) + "\"}"
            database.importSources(listOf(largePayload))

            val summaries = database.listSources(null)
            assertEquals(1, summaries.size)
            val summary = summaries.first()
            assertEquals("https://source.large", summary.id)
            assertEquals("大型书源", summary.name)
            assertEquals("https://source.large", summary.url)
            assertEquals("精品", summary.group)
            assertEquals(true, summary.enabled)
            assertEquals(false, summary.isJsSource)
            assertTrue(summary.updatedAt > 0)
            assertEquals(1L, summary.version)

            val filtered = database.listSources("大型")
            assertEquals(1, filtered.size)
            assertEquals("大型书源", filtered.first().name)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    /**
     * 发现页源列表认上游的 `enabledExplore`（缺省 true）：显式 false 的源不该出现在发现页。
     * 依据 `docs/product/compatibility.md` §6 与 2026-12-08 字段对账（本机库 181 条显式 false）。
     */
    @Test
    fun `discovery listing skips sources with enabledExplore false`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            database.importSources(listOf(
                """{"bookSourceUrl":"https://explore.on","bookSourceName":"发现开","exploreUrl":"/x"}""",
                """{"bookSourceUrl":"https://explore.off","bookSourceName":"发现关","exploreUrl":"/x","enabledExplore":false}""",
                """{"bookSourceUrl":"https://explore.absent","bookSourceName":"缺省","exploreUrl":"/x"}""",
                """{"bookSourceUrl":"https://explore.nourl","bookSourceName":"无发现入口","enabledExplore":true}""",
            ))

            val ids = database.listExploreSources().map { it.id }.toSet()
            assertEquals(setOf("https://explore.on", "https://explore.absent"), ids)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `idx_source_name_nocase index exists and supports case-insensitive ordering`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            database.importSources(listOf(
                "{\"bookSourceUrl\":\"https://b.com\",\"bookSourceName\":\"b_book\"}",
                "{\"bookSourceUrl\":\"https://a.com\",\"bookSourceName\":\"A_book\"}",
                "{\"bookSourceUrl\":\"https://c.com\",\"bookSourceName\":\"c_book\"}",
            ))

            val names = database.listSources(null).map { it.name }
            assertEquals(listOf("A_book", "b_book", "c_book"), names)

            DriverManager.getConnection("jdbc:sqlite:$path").use { conn ->
                val indexExists = conn.createStatement().use { st ->
                    st.executeQuery("select 1 from sqlite_master where type='index' and name='idx_source_name_nocase'").use { rs ->
                        rs.next()
                    }
                }
                assertTrue("Index idx_source_name_nocase must exist in schema", indexExists)
            }
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `cachedChapterUrls returns complete set of cached chapter URLs`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            database.cacheBookContent("src-1", "book-1", "https://src.com/c1", ChapterContent("第1章", "内容1"))
            database.cacheBookContent("src-1", "book-1", "https://src.com/c2", ChapterContent("第2章", "内容2"))
            database.cacheBookContent("src-1", "book-1", "https://src.com/c3", ChapterContent("第3章", "内容3"))
            database.cacheBookContent("src-1", "book-2", "https://src.com/other-c1", ChapterContent("第1章", "内容A"))

            val cached = database.cachedChapterUrls("src-1", "book-1")
            assertEquals(setOf("https://src.com/c1", "https://src.com/c2", "https://src.com/c3"), cached)

            val empty = database.cachedChapterUrls("src-1", "book-non-existent")
            assertEquals(emptySet<String>(), empty)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `getCachedChaptersFallback 只取本书的缓存章节，前缀相同的另一本不串进来`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/ch-1", ChapterContent("第一章", "甲"))
            // 这本书的地址以 `book/1` 为前缀：修之前 `chapter_url like '%book/1%'` 会把它也捞进来。
            database.cacheBookContent("src-1", "https://src.com/book/10", "https://src.com/book/10/ch-1", ChapterContent("第一章", "乙"))

            val fallback = database.getCachedChaptersFallback("src-1", "https://src.com/book/1")
            assertEquals(listOf("https://src.com/book/1/ch-1"), fallback.map { it.url })
            assertEquals(listOf("第一章"), fallback.map { it.title })
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `getCachedChaptersFallback 不会把书页地址里的下划线当成通配符`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.cacheBookContent("src-1", "https://src.com/book_1", "https://src.com/book_1/ch-1", ChapterContent("第一章", "甲"))
            // `_` 在 LIKE 里是「任意一个字符」：不转义时 `book_1` 会匹配 `bookX1`。
            database.cacheBookContent("src-1", "https://src.com/bookX1", "https://src.com/bookX1/ch-1", ChapterContent("第一章", "乙"))

            val fallback = database.getCachedChaptersFallback("src-1", "https://src.com/book_1")
            assertEquals(listOf("https://src.com/book_1/ch-1"), fallback.map { it.url })
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `getCachedChaptersFallback 同一地址只出现一次，并保留没有 book_url 的历史行`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/ch-1", ChapterContent("第一章", "甲"))
            // 历史行：同一个章节地址落在另一个 book_url 下。
            database.cacheBookContent("src-1", "https://src.com/book/1/toc", "https://src.com/book/1/ch-1", ChapterContent("第一章", "甲"))
            // 旧版本没落 book_url 的行只能靠 LIKE 命中，必须仍然可用。
            database.cacheBookContent("src-1", "", "https://src.com/book/1/ch-2", ChapterContent("第二章", "乙"))

            val fallback = database.getCachedChaptersFallback("src-1", "https://src.com/book/1")
            assertEquals(listOf("https://src.com/book/1/ch-1", "https://src.com/book/1/ch-2"), fallback.map { it.url })
            assertEquals(listOf(0, 1), fallback.map { it.index })
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `orphanCachedChapters 只报目录之外的缓存章节，目录缺失时不报`() {
        val path = temporaryDatabase()
        val database = Database(path); database.initialize()
        try {
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c1", ChapterContent("第一章", "甲"))
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c2", ChapterContent("第二章", "乙乙"))
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c3", ChapterContent("第三章", "丙丙丙"))
            val toc = listOf(
                Chapter(0, "第一章", "https://src.com/book/1/c1"),
                Chapter(1, "第三章", "https://src.com/book/1/c3"),
            )

            val orphans = database.orphanCachedChapters("src-1", "https://src.com/book/1", toc)
            assertEquals(listOf("https://src.com/book/1/c2"), orphans.map { it.chapterUrl })
            assertEquals("第二章", orphans.single().title)
            assertEquals(2, orphans.single().wordCount)

            // 没有目录就无从判断：宁可回空，也不把「这次没拿到目录」当作「正文成了孤儿」。
            assertEquals(emptyList<CachedChapterOrphan>(), database.orphanCachedChapters("src-1", "https://src.com/book/1", null))
            assertEquals(emptyList<CachedChapterOrphan>(), database.orphanCachedChapters("src-1", "https://src.com/book/1", emptyList()))

            // 目录补齐之后不再有孤儿。
            assertEquals(
                emptyList<CachedChapterOrphan>(),
                database.orphanCachedChapters(
                    "src-1",
                    "https://src.com/book/1",
                    toc + Chapter(2, "第二章", "https://src.com/book/1/c2"),
                ),
            )

            // 同址多章：地址还在目录里就算在用，哪怕序号已经变了；c2 依旧按 URL 判定为孤儿。
            assertEquals(
                listOf("https://src.com/book/1/c2"),
                database.orphanCachedChapters(
                    "src-1",
                    "https://src.com/book/1",
                    listOf(Chapter(5, "新的第一章", "https://src.com/book/1/c1"), Chapter(6, "第三章", "https://src.com/book/1/c3")),
                ).map { it.chapterUrl },
            )
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `orphanCachedChapterTexts 只导出目录之外的正文，并服从条数上限`() {
        val path = temporaryDatabase()
        val database = Database(path); database.initialize()
        try {
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c1", ChapterContent("第一章", "甲"))
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c2", ChapterContent("第二章", "乙乙"))
            database.cacheBookContent("src-1", "https://src.com/book/1", "https://src.com/book/1/c3", ChapterContent("第三章", "丙丙丙"))
            val toc = listOf(Chapter(0, "第一章", "https://src.com/book/1/c1"))

            val (texts, truncated) = database.orphanCachedChapterTexts("src-1", "https://src.com/book/1", toc, limit = 10)
            assertEquals(listOf("https://src.com/book/1/c2", "https://src.com/book/1/c3"), texts.map { it.chapterUrl })
            assertEquals(listOf("乙乙", "丙丙丙"), texts.map { it.content })
            assertEquals("第二章", texts.first().title)
            assertFalse(truncated)

            // 刚好取满上限不算截断；还有没取到的才叫截断。
            val (first, truncatedOne) = database.orphanCachedChapterTexts("src-1", "https://src.com/book/1", toc, limit = 1)
            assertEquals(listOf("https://src.com/book/1/c2"), first.map { it.chapterUrl })
            assertTrue(truncatedOne)

            // 目录缺失 = 不知道，不导出任何东西（与 orphanCachedChapters 同一口径）。
            assertEquals(
                emptyList<CachedChapterText>() to false,
                database.orphanCachedChapterTexts("src-1", "https://src.com/book/1", null, limit = 10),
            )
            assertEquals(
                emptyList<CachedChapterText>() to false,
                database.orphanCachedChapterTexts("src-1", "https://src.com/book/1", emptyList(), limit = 10),
            )
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `tocChapters 在目录只记在 toc_url 名下时也能读到`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val book = BookshelfWriteRequest("src-1", "https://src.com/book/1", "书名", "作者", "https://src.com/book/1/toc")
            database.saveBookshelf(book, null)
            database.saveTocCache("src-1", "https://src.com/book/1/toc", listOf(Chapter(0, "第一章", "https://src.com/book/1/c1")))

            val chapters = database.tocChapters("src-1", "https://src.com/book/1")
            assertEquals(listOf("https://src.com/book/1/c1"), chapters?.map { it.url })
            assertNull(database.tocChapters("src-1", "https://src.com/book/2"))
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `updateBookCacheProgress updates cached count without modifying other state`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            val book = BookshelfWriteRequest("src-1", "book-1", "书名", "作者", "toc")
            database.saveBookshelf(book, null)
            database.beginBookCache("src-1", "book-1", 100)

            val initialShelf = database.listBookshelf().single()
            assertEquals("caching", initialShelf.cacheState)
            assertEquals(0, initialShelf.cachedChapters)
            assertEquals(100, initialShelf.totalChapters)

            database.updateBookCacheProgress("src-1", "book-1", 45)

            val updatedShelf = database.listBookshelf().single()
            assertEquals("caching", updatedShelf.cacheState)
            assertEquals(45, updatedShelf.cachedChapters)
            assertEquals(100, updatedShelf.totalChapters)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `finishBookCache preserves previously known chapter total`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            val book = BookshelfWriteRequest("src-1", "book-1", "书名", "作者", "toc")
            database.saveBookshelf(book, null)
            database.beginBookCache("src-1", "book-1", 144)
            database.cacheBookContent("src-1", "book-1", "c1", ChapterContent("第1章", "内容"))
            database.finishBookCache("src-1", "book-1", "1 章未缓存")

            val failed = database.listBookshelf().single()
            assertEquals("failed", failed.cacheState)
            assertEquals(1, failed.cachedChapters)
            // Total must not be clobbered by the partially cached count.
            assertEquals(144, failed.totalChapters)

            database.finishBookCache("src-1", "book-1")
            val ready = database.listBookshelf().single()
            assertEquals("ready", ready.cacheState)
            assertEquals(144, ready.totalChapters)
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `concurrent multi-threaded read and write connection pooling`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()

            database.importSources((1..20).map { "{\"bookSourceUrl\":\"https://src$it.com\",\"bookSourceName\":\"书源$it\"}" })
            database.saveBookshelf(BookshelfWriteRequest("https://src1.com", "https://book1.com", "并发测试", "作者", "toc"), null)

            val executor = Executors.newFixedThreadPool(16)
            try {
                val tasks = mutableListOf<Future<Boolean>>()
                repeat(100) { i ->
                    tasks.add(executor.submit(Callable {
                        if (i % 3 == 0) {
                            database.saveProgress(ReadingProgress("https://src1.com", "https://book1.com", "https://c/$i", i, 0.1 * (i % 10)))
                        } else if (i % 3 == 1) {
                            val list = database.listSources(null)
                            assertEquals(20, list.size)
                        } else {
                            val shelf = database.listBookshelf()
                            assertEquals(1, shelf.size)
                        }
                        true
                    }))
                }

                for (task in tasks) {
                    assertTrue(task.get())
                }
            } finally {
                executor.shutdown()
            }
            database.close()
        } finally { Files.deleteIfExists(java.nio.file.Path.of(path)) }
    }

    @Test
    fun `database close releases write connection and pooled read connections`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()
            database.listSources(null)
            database.saveBookshelf(BookshelfWriteRequest("s", "b", "n", "a", "t"), null)

            database.close()

            val error = runCatching { database.listSources(null) }.exceptionOrNull()
            assertNotNull(error)
            assertTrue(error is IllegalStateException)
            assertTrue(error?.message?.contains("closed") == true)
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `updateBookshelfInfo updates name author and cover`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()
            database.saveBookshelf(BookshelfWriteRequest("src-1", "https://b1", "旧书名", "旧作者", "https://b1/toc"), CachedCover("cover-old", "image/jpeg"))

            val updated = database.updateBookshelfInfo(
                BookshelfInfoUpdateRequest("src-1", "https://b1", "新书名", "新作者", "https://example.com/new.jpg"),
                CachedCover("cover-new", "image/png")
            )

            assertNotNull(updated)
            assertEquals("新书名", updated!!.name)
            assertEquals("新作者", updated.author)
            assertEquals("cover-new", updated.coverKey)

            val shelfItem = database.listBookshelf().single()
            assertEquals("新书名", shelfItem.name)
            assertEquals("新作者", shelfItem.author)
            assertEquals("cover-new", shelfItem.coverKey)

            database.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `updateBookshelfInfo updates book with null initial cover`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path)
            database.initialize()
            database.saveBookshelf(BookshelfWriteRequest("src-1", "https://b1", "未命名书籍", "会说话的肘子", "https://b1/toc"), null)

            val updated = database.updateBookshelfInfo(
                BookshelfInfoUpdateRequest("src-1", "https://b1", "我是大玩家", "会说话的肘子", "https://example.com/new.jpg"),
                CachedCover("cover-new", "image/png")
            )

            assertNotNull(updated)
            assertEquals("我是大玩家", updated!!.name)
            assertEquals("会说话的肘子", updated.author)
            assertEquals("cover-new", updated.coverKey)

            val shelfItem = database.listBookshelf().single()
            assertEquals("我是大玩家", shelfItem.name)
            assertEquals("cover-new", shelfItem.coverKey)

            database.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `updateBookshelfCover updates cover key and cover cache record`() {
        val path = temporaryDatabase()
        try {
            val database = Database(path); database.initialize()
            val book = BookshelfWriteRequest("src-1", "https://b1", "未命名书籍", "会说话的肘子", "https://b1/toc")
            val saved = database.saveBookshelf(book, null)
            assertNull(saved.coverKey)

            val coverKey = "b".repeat(64)
            val updated = database.updateBookshelfCover("src-1", "https://b1", coverKey, "image/png")
            assertTrue(updated)

            val shelfItem = database.listBookshelf().single()
            assertEquals(coverKey, shelfItem.coverKey)
            assertEquals("image/png", database.coverContentType(coverKey))

            val missingUpdate = database.updateBookshelfCover("src-1", "https://non-existent", coverKey)
            org.junit.Assert.assertFalse(missingUpdate)

            database.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    private fun temporaryDatabase(): String = Files.createTempFile("legado-test", ".sqlite").toString()
}
