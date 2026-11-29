package io.legado.data

import io.legado.model.Chapter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.file.Files

/**
 * 「刷新目录」清缓存的判据：`clearTocCache` 必须按 sourceId 隔离、清掉 bookUrl 的派生态地址
 * （目录轮换时旧缓存的 toc_url 不等于当前地址），又不能把 `%`/`_` 当通配符误删别的书。
 */
class CacheDaoTocTest {

    private fun temporaryDatabase(): String =
        Files.createTempFile("legado-clear-toc-test", ".sqlite").toString()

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
}
