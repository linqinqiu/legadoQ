package io.legado

import io.legado.data.Database
import io.legado.data.addNote
import io.legado.data.beginBookCache
import io.legado.data.cacheBookContent
import io.legado.data.cachedChapterCount
import io.legado.data.cachedChaptersStatus
import io.legado.data.cachedContent
import io.legado.data.evictBookContentCache
import io.legado.model.BookNoteWrite
import io.legado.model.ChapterContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.file.Files

/**
 * 正文缓存淘汰的判据：上限、保留窗口、dry-run 与进度同源。
 *
 * 为什么单独立一份：这三条错了都不会在界面上报错 ——
 * 上限没生效是「库一直胀」，窗口错删是「读到一半要重新联网」，
 * 进度不同源是「进度条显示 3000/5000，但库里只剩 2000 行」。
 */
class ContentCacheEvictionTest {

    private fun freshDb(): Database =
        Database(Files.createTempFile("legado-content-evict", ".sqlite").toString()).apply { initialize() }

    private fun seed(db: Database, source: String, book: String, chapters: Int) {
        repeat(chapters) { index ->
            db.cacheBookContent(
                sourceId = source,
                bookUrl = book,
                chapterUrl = url(book, index),
                content = ChapterContent(title = "第$index 章", content = "正文$index"),
                chapterIndex = index,
            )
        }
        db.beginBookCache(source, book, chapters)
    }

    private fun url(book: String, index: Int) = "https://x.example.com/$book/$index"

    @Test
    fun `dry-run 只统计不删除，进度不动`() {
        val db = freshDb()
        val source = "https://a.example.com"
        val book = "book-a"
        seed(db, source, book, chapters = 30)

        val result = db.evictBookContentCache(source, book, keepChapterIndex = 25, keepWindow = 2, maxChapters = 10, dryRun = true)

        assertEquals("30 行里要删 20 行", 20, result.candidates)
        assertEquals("dry-run 不删", 0, result.deleted)
        assertEquals("行数不动", 30, db.cachedChapterCount(source, book))
        assertEquals("进度不动", 30, db.cachedChaptersStatus(source, book))
    }

    @Test
    fun `on 删到上限，保留窗口原样命中`() {
        val db = freshDb()
        val source = "https://b.example.com"
        val book = "book-b"
        seed(db, source, book, chapters = 30)

        val result = db.evictBookContentCache(source, book, keepChapterIndex = 25, keepWindow = 2, maxChapters = 10, dryRun = false)

        assertEquals(20, result.deleted)
        assertEquals("删到上限", 10, db.cachedChapterCount(source, book))
        assertEquals("进度与库同源", 10, db.cachedChaptersStatus(source, book))
        for (index in 23..27) {
            assertNotNull("窗口章 $index 应保留", db.cachedContent(source, book, url(book, index)))
        }
        // cached_at 随插入顺序递增（毫秒可能相同，但 rowid 同序），最旧的一批必含第 0 章。
        assertNull("最旧章应被删", db.cachedContent(source, book, url(book, 0)))
    }

    @Test
    fun `未超上限时什么都不做`() {
        val db = freshDb()
        val source = "https://c.example.com"
        val book = "book-c"
        seed(db, source, book, chapters = 5)

        val result = db.evictBookContentCache(source, book, keepChapterIndex = 0, keepWindow = 1, maxChapters = 10, dryRun = false)

        assertEquals(0, result.candidates)
        assertEquals(0, result.deleted)
        assertEquals(5, db.cachedChapterCount(source, book))
    }
    @Test
    fun `有笔记的章不被淘汰，哪怕它在保留窗口外`() {
        val db = freshDb()
        val source = "https://d.example.com"
        val book = "book-d"
        seed(db, source, book, chapters = 30)
        // 第 1 章在窗口 23..27 之外，但有读者写的划线：回到这章要看得到自己的笔记。
        db.addNote(
            BookNoteWrite(
                sourceId = source, bookUrl = book, chapterUrl = url(book, 1), chapterIndex = 1,
                startOffset = 0, endOffset = 2, excerpt = "正文1",
            ),
        )

        val result = db.evictBookContentCache(source, book, keepChapterIndex = 25, keepWindow = 2, maxChapters = 10, dryRun = false)

        assertEquals(20, result.deleted)
        assertNotNull("有笔记的章必须留下", db.cachedContent(source, book, url(book, 1)))
        assertEquals("30 行删 20 行后剩 10 行（被保护的那章在这 10 行里）", 10, db.cachedChapterCount(source, book))
        assertEquals("进度与库同源", 10, db.cachedChaptersStatus(source, book))
    }
}
