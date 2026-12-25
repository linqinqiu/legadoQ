package io.legado.data

import io.legado.model.Chapter
import io.legado.model.ReadingLogRequest
import java.nio.file.Files
import java.sql.DriverManager
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 目录发布（`replaceTocCacheAndBookshelfUrl`）必须把阅读统计 `reading_log` 的章序跟着重排，
 * 否则阅读统计页的「读到第 N 章」会停在旧序号，甚至超出当前总章数。
 *
 * - 旧章序能在旧目录定位到章址，且章址在新目录唯一命中 → `chapter_index` 重定位。
 * - 章址已删 / 在新目录重复 / 无旧目录可依据 → 不猜章序，保留原值（该表没有 stale 列，
 *   只用于统计展示，不参与跳转或精确位置恢复）。
 */
class ReadingLogTocRemapTest {

    private fun temporaryDatabase(): String =
        Files.createTempFile("legado-reading-log-toc-remap", ".sqlite").toString()

    private fun insertLog(
        path: String,
        day: String,
        sourceId: String,
        bookUrl: String,
        chapterIndex: Int,
        seconds: Int,
    ) {
        DriverManager.getConnection("jdbc:sqlite:$path").use { conn ->
            conn.prepareStatement(
                "insert into reading_log(day,source_id,book_url,book_name,chapter_index,seconds,updated_at) values(?,?,?,?,?,?,?)",
            ).use { stmt ->
                stmt.setString(1, day)
                stmt.setString(2, sourceId)
                stmt.setString(3, bookUrl)
                stmt.setString(4, "书")
                stmt.setInt(5, chapterIndex)
                stmt.setInt(6, seconds)
                stmt.setLong(7, 1L)
                stmt.executeUpdate()
            }
        }
    }

    private fun indexByDay(database: Database, bookUrl: String): Map<String, Int> =
        database.listReadingLog(30)
            .filter { it.bookUrl == bookUrl }
            .associate { it.day to it.chapterIndex }

    @Test
    fun `toc reorder remaps reading log chapter index and keeps seconds`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/l/0"),
                Chapter(1, "第二章", "https://src.com/l/1"),
                Chapter(2, "第三章", "https://src.com/l/2"),
            )
            val fresh = listOf(
                Chapter(0, "楔子", "https://src.com/l/extra"),
                Chapter(1, "第一章", "https://src.com/l/0"),
                Chapter(2, "第二章", "https://src.com/l/1"),
                Chapter(3, "第三章", "https://src.com/l/2"),
            )
            val dayOne = LocalDate.now().minusDays(1).toString()
            val dayTwo = LocalDate.now().minusDays(2).toString()
            database.saveTocCache(sourceId, bookUrl, old)
            insertLog(path, dayOne, sourceId, bookUrl, chapterIndex = 1, seconds = 30)
            insertLog(path, dayTwo, sourceId, bookUrl, chapterIndex = 2, seconds = 45)
            insertLog(path, dayOne, sourceId, "https://src.com/book/other", chapterIndex = 1, seconds = 10)

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/log-new", fresh))

            assertEquals(mapOf(dayOne to 2, dayTwo to 3), indexByDay(database, bookUrl))
            val logs = database.listReadingLog(30).filter { it.bookUrl == bookUrl }.associateBy { it.day }
            assertEquals(30L, logs.getValue(dayOne).seconds)
            assertEquals(45L, logs.getValue(dayTwo).seconds)
            assertEquals("别的书不受影响", 1, indexByDay(database, "https://src.com/book/other").getValue(dayOne))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `removed chapter keeps old log index without guessing`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-removed"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/r/0"),
                Chapter(1, "旧第二章", "https://src.com/r/1"),
            )
            // 新目录删掉了「旧第二章」，只剩第一章。
            val fresh = listOf(Chapter(0, "第一章", "https://src.com/r/0"))
            val dayOne = LocalDate.now().minusDays(1).toString()
            val dayTwo = LocalDate.now().minusDays(2).toString()
            database.saveTocCache(sourceId, bookUrl, old)
            insertLog(path, dayOne, sourceId, bookUrl, chapterIndex = 0, seconds = 20)
            insertLog(path, dayTwo, sourceId, bookUrl, chapterIndex = 1, seconds = 25)

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/log-removed-new", fresh))

            assertEquals("保留章仍重定位到 0", 0, indexByDay(database, bookUrl).getValue(dayOne))
            assertEquals("已删章不猜下标，保留原值", 1, indexByDay(database, bookUrl).getValue(dayTwo))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `ambiguous current url keeps old log index while unique ones remap`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-ambiguous"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/a/0"),
                Chapter(1, "第二章", "https://src.com/a/1"),
                Chapter(2, "第三章", "https://src.com/a/2"),
            )
            val fresh = listOf(
                Chapter(0, "楔子", "https://src.com/a/extra"),
                Chapter(1, "第一章", "https://src.com/a/0"),
                Chapter(2, "第二章", "https://src.com/a/1"),
                Chapter(3, "第三章", "https://src.com/a/2"),
                Chapter(4, "重复第二章", "https://src.com/a/1"),
            )
            val dayOne = LocalDate.now().minusDays(1).toString()
            val dayTwo = LocalDate.now().minusDays(2).toString()
            val dayThree = LocalDate.now().minusDays(3).toString()
            database.saveTocCache(sourceId, bookUrl, old)
            insertLog(path, dayOne, sourceId, bookUrl, chapterIndex = 0, seconds = 10)
            insertLog(path, dayTwo, sourceId, bookUrl, chapterIndex = 1, seconds = 20)
            insertLog(path, dayThree, sourceId, bookUrl, chapterIndex = 2, seconds = 30)

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/log-ambiguous-new", fresh))

            val byDay = indexByDay(database, bookUrl)
            assertEquals("唯一 URL 正常重定位", 1, byDay.getValue(dayOne))
            assertEquals("新目录重复 URL 不猜", 1, byDay.getValue(dayTwo))
            assertEquals("唯一 URL 正常重定位", 3, byDay.getValue(dayThree))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `no previous toc leaves reading log unchanged`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-no-old-toc"
            val fresh = listOf(
                Chapter(0, "第一章", "https://src.com/n/0"),
                Chapter(1, "第二章", "https://src.com/n/1"),
            )
            val dayOne = LocalDate.now().minusDays(1).toString()
            insertLog(path, dayOne, sourceId, bookUrl, chapterIndex = 1, seconds = 15)

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/log-no-old-toc-new", fresh))

            assertEquals("没有旧目录可依据时不猜", 1, indexByDay(database, bookUrl).getValue(dayOne))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `add reading log normalizes stale chapter index via chapter url`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-normalize"
            val toc = listOf(
                Chapter(0, "楔子", "https://src.com/nm/extra"),
                Chapter(1, "第一章", "https://src.com/nm/0"),
                Chapter(2, "第二章", "https://src.com/nm/1"),
            )
            database.saveTocCache(sourceId, bookUrl, toc)

            // 旧闭包的节流段：章序还停在 0，但当前章地址已是第二章（目录重排后下标 2）。
            val entry = database.addReadingLog(
                ReadingLogRequest(
                    sourceId = sourceId,
                    bookUrl = bookUrl,
                    bookName = "书",
                    chapterIndex = 0,
                    chapterUrl = "https://src.com/nm/1",
                    seconds = 30,
                ),
            )

            assertEquals("章序归一到当前目录现查值", 2, entry.chapterIndex)
            assertEquals("统计行按归一后的章序落库", 2, indexByDay(database, bookUrl).getValue(LocalDate.now().toString()))
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `add reading log keeps submitted index when chapter url is missing from toc`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-url-missing"
            database.saveTocCache(
                sourceId,
                bookUrl,
                listOf(
                    Chapter(0, "第一章", "https://src.com/mi/0"),
                    Chapter(1, "第二章", "https://src.com/mi/1"),
                ),
            )

            val entry = database.addReadingLog(
                ReadingLogRequest(
                    sourceId = sourceId,
                    bookUrl = bookUrl,
                    bookName = "书",
                    chapterIndex = 1,
                    chapterUrl = "https://src.com/mi/gone",
                    seconds = 15,
                ),
            )

            assertEquals("目录里查不到的地址不猜章序", 1, entry.chapterIndex)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `add reading log without chapter url stays on legacy path`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/log-legacy"
            database.saveTocCache(
                sourceId,
                bookUrl,
                listOf(
                    Chapter(0, "楔子", "https://src.com/lg/extra"),
                    Chapter(1, "第一章", "https://src.com/lg/0"),
                ),
            )

            // 老客户端不传章址：目录缓存再新也不碰章序（零影响路径）。
            val entry = database.addReadingLog(
                ReadingLogRequest(sourceId = sourceId, bookUrl = bookUrl, bookName = "书", chapterIndex = 0, seconds = 20),
            )

            assertEquals("缺省空章址走原路径", 0, entry.chapterIndex)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }
}
