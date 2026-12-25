package io.legado.data

import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReadingProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 「刷新目录」清缓存的判据：`clearTocCache` 必须按 sourceId 隔离、清掉 bookUrl 的派生态地址
 * （目录轮换时旧缓存的 toc_url 不等于当前地址），又不能把 `%`/`_` 当通配符误删别的书。
 */
class TocCacheTest {

    private fun temporaryDatabase(): String =
        Files.createTempFile("legado-clear-toc-test", ".sqlite").toString()

    private fun Database.cachedIndex(sourceId: String, bookUrl: String, chapterUrl: String): Int? =
        connect { db ->
            db.prepareStatement(
                "select chapter_index from book_content_cache where source_id=? and book_url=? and chapter_url=?",
            ).use { statement ->
                statement.setString(1, sourceId)
                statement.setString(2, bookUrl)
                statement.setString(3, chapterUrl)
                statement.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else null }
            }
        }

    @Test
    fun `clearTocCache removes exact and derived toc urls but keeps other books and sources`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val chapter = listOf(Chapter(0, "第一章", "ch0"))
            val bookUrl = "https://src.com/book/100"
            // 精确地址 + 两个派生态（目录轮换）/toc、?page= —— 都该被清掉。
            database.saveTocCache("src", bookUrl, chapter)
            database.saveTocCache("src", "$bookUrl/toc", chapter)
            database.saveTocCache("src", "$bookUrl?page=2", chapter)
            // 另一本书（地址不含本 bookUrl 子串）、另一个源的同地址都不能动。
            database.saveTocCache("src", "https://src.com/other/999", chapter)
            database.saveTocCache("other", bookUrl, chapter)

            val deleted = database.clearTocCache("src", bookUrl)

            assertEquals(3, deleted)
            assertNull(database.getTocCache("src", bookUrl))
            assertNull(database.getTocCache("src", "$bookUrl/toc"))
            assertNull(database.getTocCache("src", "$bookUrl?page=2"))
            assertEquals(1, database.getTocCache("src", "https://src.com/other/999")?.size)
            assertEquals(1, database.getTocCache("other", bookUrl)?.size)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `refresh invalidates a pending ordinary write even when toc url stays the same`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val bookUrl = "https://src.com/book/100"
            val stale = listOf(Chapter(0, "旧章", "ch-old"))
            val fresh = listOf(Chapter(0, "新章", "ch-new"))
            database.saveTocCache("src", bookUrl, stale)
            val pendingVersion = database.tocCacheVersion("src", bookUrl)

            database.replaceTocCacheAndBookshelfUrl("src", bookUrl, bookUrl, fresh)
            val written = database.saveTocCacheIfUnchanged("src", bookUrl, listOf(bookUrl), stale, pendingVersion)

            assertFalse(written)
            assertEquals(fresh, database.getTocCache("src", bookUrl))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `versioned replace writes unchanged state once and rejects a stale retry`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val bookUrl = "https://src.com/book/100"
            val tocUrl = "https://src.com/toc/100"
            val fresh = listOf(Chapter(0, "新章", "ch-new"))
            val stale = listOf(Chapter(0, "陈旧章", "ch-stale"))
            val expected = database.tocCacheVersion("src", bookUrl)

            assertTrue(
                database.replaceTocCacheAndBookshelfUrlIfUnchanged("src", bookUrl, tocUrl, fresh, expected),
            )
            assertFalse(
                database.replaceTocCacheAndBookshelfUrlIfUnchanged("src", bookUrl, tocUrl, stale, expected),
            )

            assertEquals(fresh, database.getTocCache("src", tocUrl))
            assertEquals(fresh, database.getTocCache("src", bookUrl))
            assertNull(database.tocCacheVersion("src", bookUrl).bookshelfTocUrl)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `clearTocCache treats percent and underscore in bookUrl literally`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val chapter = listOf(Chapter(0, "第一章", "ch0"))
            // bookUrl 含 SQL like 通配符：instr 必须按字面量匹配，不能误删 book%other。
            val bookUrl = "https://src.com/book/100%special"
            database.saveTocCache("src", bookUrl, chapter)
            database.saveTocCache("src", "https://src.com/book/100Xspecial", chapter)

            val deleted = database.clearTocCache("src", bookUrl)

            assertEquals(1, deleted)
            assertNull(database.getTocCache("src", bookUrl))
            assertEquals(1, database.getTocCache("src", "https://src.com/book/100Xspecial")?.size)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `toc publication remaps progress and cached content without changing reading time`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/100"
            val newTocUrl = "https://src.com/toc/100-new"
            val oldChapters = listOf(
                Chapter(0, "第一章", "https://src.com/c/0"),
                Chapter(1, "第二章", "https://src.com/c/1"),
                Chapter(2, "第三章", "https://src.com/c/2"),
            )
            val freshChapters = listOf(
                Chapter(0, "楔子", "https://src.com/c/extra"),
                Chapter(1, "第一章", "https://src.com/c/0"),
                Chapter(2, "第二章", "https://src.com/c/1"),
                Chapter(3, "第三章", "https://src.com/c/2"),
            )
            database.saveTocCache(sourceId, bookUrl, oldChapters)
            val before = (database.saveProgress(
                ReadingProgress(
                    sourceId = sourceId,
                    bookUrl = bookUrl,
                    chapterUrl = oldChapters[1].url,
                    chapterIndex = 1,
                    scrollPosition = 0.4,
                    charOffset = 42,
                    positionChecksum = "checksum",
                ),
            ) as ProgressSaveResult.Saved).progress
            oldChapters.forEach { chapter ->
                database.cacheBookContent(
                    sourceId,
                    bookUrl,
                    chapter.url,
                    ChapterContent(chapter.title, "${chapter.title}正文"),
                    chapterIndex = chapter.index,
                )
            }

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, newTocUrl, freshChapters))

            val after = database.getProgress(sourceId, bookUrl)!!
            assertEquals(2, after.chapterIndex)
            assertEquals(oldChapters[1].url, after.chapterUrl)
            assertEquals(before.charOffset, after.charOffset)
            assertEquals(before.positionChecksum, after.positionChecksum)
            assertEquals(before.updatedAt, after.updatedAt)
            assertEquals(before.positionEpoch + 1, after.positionEpoch)
            assertEquals(1, database.cachedIndex(sourceId, bookUrl, oldChapters[0].url) ?: -1)
            assertEquals(2, database.cachedIndex(sourceId, bookUrl, oldChapters[1].url) ?: -1)
            assertEquals(3, database.cachedIndex(sourceId, bookUrl, oldChapters[2].url) ?: -1)

            val stale = database.saveProgressChecked(before.copy(scrollPosition = 0.8), before.positionEpoch, "on")
            assertTrue(stale is ProgressSaveResult.Conflict)
            assertEquals(2, (stale as ProgressSaveResult.Conflict).current.chapterIndex)
            assertEquals(0.4, database.getProgress(sourceId, bookUrl)!!.scrollPosition, 0.0)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `toc publication uses unique title fallback but never guesses removed chapters`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val movedBook = "https://src.com/book/moved"
            val removedBook = "https://src.com/book/removed"
            val oldChapters = listOf(
                Chapter(0, "第一章 开端", "https://src.com/old/0"),
                Chapter(1, "第二章 转折", "https://src.com/old/1"),
            )
            database.saveTocCache(sourceId, movedBook, oldChapters)
            database.saveTocCache(sourceId, removedBook, oldChapters)
            val movedBefore = (database.saveProgress(
                ReadingProgress(sourceId, movedBook, oldChapters[1].url, 1, charOffset = 12),
            ) as ProgressSaveResult.Saved).progress
            val removedBefore = (database.saveProgress(
                ReadingProgress(sourceId, removedBook, oldChapters[1].url, 1, charOffset = 12),
            ) as ProgressSaveResult.Saved).progress
            database.cacheBookContent(
                sourceId,
                movedBook,
                oldChapters[1].url,
                ChapterContent("第二章 转折", "旧正文"),
                chapterIndex = 1,
            )
            database.cacheBookContent(
                sourceId,
                removedBook,
                oldChapters[1].url,
                ChapterContent("第二章 转折", "旧正文"),
                chapterIndex = 1,
            )

            val movedUrl = "https://src.com/new/chapter-2"
            assertTrue(
                database.replaceTocCacheAndBookshelfUrl(
                    sourceId,
                    movedBook,
                    "https://src.com/toc/moved",
                    listOf(Chapter(0, "第二章 转折", movedUrl)),
                ),
            )
            val movedAfter = database.getProgress(sourceId, movedBook)!!
            assertEquals(0, movedAfter.chapterIndex)
            assertEquals(movedUrl, movedAfter.chapterUrl)
            assertEquals(movedBefore.positionEpoch + 1, movedAfter.positionEpoch)
            assertEquals(1, database.cachedIndex(sourceId, movedBook, oldChapters[1].url) ?: -1)

            assertTrue(
                database.replaceTocCacheAndBookshelfUrl(
                    sourceId,
                    removedBook,
                    "https://src.com/toc/removed",
                    listOf(Chapter(0, "第一章 开端", oldChapters[0].url)),
                ),
            )
            val removedAfter = database.getProgress(sourceId, removedBook)!!
            assertEquals(1, removedAfter.chapterIndex)
            assertEquals(oldChapters[1].url, removedAfter.chapterUrl)
            assertEquals(removedBefore.positionEpoch, removedAfter.positionEpoch)
            assertEquals(1, database.cachedIndex(sourceId, removedBook, oldChapters[1].url) ?: -1)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `unchanged versioned toc save remaps references for background publication`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/background"
            val tocUrl = "https://src.com/toc/background"
            val oldChapters = listOf(
                Chapter(0, "第一章", "https://src.com/c/0"),
                Chapter(1, "第二章", "https://src.com/c/1"),
            )
            val freshChapters = listOf(
                Chapter(0, "新增章", "https://src.com/c/new"),
                Chapter(1, "第一章", "https://src.com/c/0"),
                Chapter(2, "第二章", "https://src.com/c/1"),
            )
            database.saveTocCache(sourceId, bookUrl, oldChapters)
            val expected = database.tocCacheVersion(sourceId, bookUrl)
            database.saveProgress(ReadingProgress(sourceId, bookUrl, oldChapters[1].url, 1, charOffset = 8))
            database.cacheBookContent(
                sourceId,
                bookUrl,
                oldChapters[1].url,
                ChapterContent("第二章", "正文"),
                chapterIndex = 1,
            )

            assertTrue(
                database.saveTocCacheIfUnchanged(
                    sourceId,
                    bookUrl,
                    listOf(tocUrl, bookUrl),
                    freshChapters,
                    expected,
                ),
            )

            assertEquals(2, database.getProgress(sourceId, bookUrl)!!.chapterIndex)
            assertEquals(2, database.cachedIndex(sourceId, bookUrl, oldChapters[1].url) ?: -1)
            assertEquals(freshChapters, database.getTocCache(sourceId, bookUrl))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `toc publication reads a legacy derived alias before remapping`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/legacy"
            val oldChapters = listOf(
                Chapter(0, "第一章", "https://src.com/old/0"),
                Chapter(1, "第二章", "https://src.com/old/1"),
            )
            val freshChapters = listOf(
                Chapter(0, "新增章", "https://src.com/new/0"),
                Chapter(1, "第一章", "https://src.com/new/1"),
                Chapter(2, "第二章", "https://src.com/new/2"),
            )
            database.saveTocCache(sourceId, "$bookUrl/toc", oldChapters)
            database.saveProgress(ReadingProgress(sourceId, bookUrl, oldChapters[1].url, 1, charOffset = 8))

            assertTrue(
                database.replaceTocCacheAndBookshelfUrl(
                    sourceId,
                    bookUrl,
                    "https://src.com/toc/legacy",
                    freshChapters,
                ),
            )

            val progress = database.getProgress(sourceId, bookUrl)!!
            assertEquals(2, progress.chapterIndex)
            assertEquals(freshChapters[2].url, progress.chapterUrl)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `failed reference remap rolls back toc progress and content indexes`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/rollback"
            val newTocUrl = "https://src.com/toc/rollback-new"
            val oldChapters = listOf(
                Chapter(0, "第一章", "https://src.com/c/0"),
                Chapter(1, "第二章", "https://src.com/c/1"),
            )
            val freshChapters = listOf(
                Chapter(0, "新增章", "https://src.com/c/new"),
                Chapter(1, "第一章", "https://src.com/c/0"),
                Chapter(2, "第二章", "https://src.com/c/1"),
            )
            database.saveTocCache(sourceId, bookUrl, oldChapters)
            database.saveProgress(ReadingProgress(sourceId, bookUrl, oldChapters[1].url, 1, charOffset = 8))
            database.cacheBookContent(
                sourceId,
                bookUrl,
                oldChapters[1].url,
                ChapterContent("第二章", "正文"),
                chapterIndex = 1,
            )
            database.transaction { db ->
                db.createStatement().use { statement ->
                    statement.executeUpdate(
                        """create trigger reject_progress_remap before update of chapter_index on reading_progress
                           begin select raise(abort, 'synthetic progress failure'); end""",
                    )
                }
            }

            val result = runCatching {
                database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, newTocUrl, freshChapters)
            }

            assertTrue(result.exceptionOrNull()?.message?.contains("synthetic progress failure") == true)
            assertEquals(oldChapters, database.getTocCache(sourceId, bookUrl))
            assertNull(database.getTocCache(sourceId, newTocUrl))
            assertEquals(1, database.getProgress(sourceId, bookUrl)!!.chapterIndex)
            assertEquals(1, database.cachedIndex(sourceId, bookUrl, oldChapters[1].url) ?: -1)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `toc publication remaps from the latest cache when shelf toc url lags behind`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/lagging-toc"
            val oldTocUrl = "https://src.com/toc/old"
            val movedTocUrl = "https://src.com/toc/moved"
            val newestTocUrl = "https://src.com/toc/newest"
            val oldChapters = listOf(
                Chapter(0, "第一章", "https://src.com/c/0-old"),
                Chapter(1, "第二章", "https://src.com/c/1-old"),
            )
            val movedChapters = listOf(
                Chapter(0, "新增章", "https://src.com/c/new"),
                Chapter(1, "第一章", "https://src.com/c/0-moved"),
                Chapter(2, "第二章", "https://src.com/c/1-moved"),
            )
            val newestChapters = listOf(
                Chapter(0, "更早的序章", "https://src.com/c/preface"),
                Chapter(1, "新增章", "https://src.com/c/new"),
                Chapter(2, "第一章", "https://src.com/c/0-newest"),
                Chapter(3, "第二章", "https://src.com/c/1-newest"),
            )
            database.transaction { db ->
                db.prepareStatement(
                    "insert into book_shelf(source_id,book_url,name,author,toc_url,last_read_at) values(?,?,?,?,?,?)",
                ).use { statement ->
                    statement.setString(1, sourceId)
                    statement.setString(2, bookUrl)
                    statement.setString(3, "目录滞后测试")
                    statement.setString(4, "作者")
                    statement.setString(5, oldTocUrl)
                    statement.setLong(6, 0L)
                    statement.executeUpdate()
                }
            }
            // 带 tocUrl 的刷新同时写 book_url 与 tocUrl 两行，并把 shelf.toc_url 指向 oldTocUrl。
            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, oldTocUrl, oldChapters))
            assertEquals(oldTocUrl, database.tocCacheVersion(sourceId, bookUrl).bookshelfTocUrl)
            database.saveProgress(ReadingProgress(sourceId, bookUrl, oldChapters[1].url, 1, charOffset = 8))
            // 普通目录保存会同时刷新 book_url/newTocUrl 两行，但不更新 book_shelf.toc_url。
            assertTrue(
                database.saveTocCacheIfUnchanged(
                    sourceId,
                    bookUrl,
                    listOf(movedTocUrl, bookUrl),
                    movedChapters,
                    database.tocCacheVersion(sourceId, bookUrl),
                ),
            )
            assertEquals(2, database.getProgress(sourceId, bookUrl)!!.chapterIndex)

            // 站点再次更换章址：索引 3 的「第二章」必须由上一版目录的索引 2 接上，而不是旧 shelf 目录的索引 1。
            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, newestTocUrl, newestChapters))

            val progress = database.getProgress(sourceId, bookUrl)!!
            assertEquals(3, progress.chapterIndex)
            assertEquals(newestChapters[3].url, progress.chapterUrl)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }
}
