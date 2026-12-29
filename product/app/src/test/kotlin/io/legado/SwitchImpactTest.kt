package io.legado

import io.legado.data.Database
import io.legado.data.addNote
import io.legado.data.cacheBookContent
import io.legado.data.saveBookshelf
import io.legado.data.saveProgress
import io.legado.data.saveTocCache
import io.legado.data.switchBookshelf
import io.legado.data.switchImpact
import io.legado.model.BookNoteWrite
import io.legado.model.BookshelfWriteRequest
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReadingProgress
import io.legado.model.SwitchTocHint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 换源影响面（`GET /api/bookshelf/switch-impact`）必须**如实**等于换源会删掉的东西。
 *
 * 这份统计是界面上唯一一句"点下去会丢什么"的依据：少算一项 = 用户丢数据时没被提前告知，
 * 多算一项 = 每次换源都白吓一跳。所以两条都钉住：
 * 1. 有数据时逐项数对；
 * 2. 换源之后同一本书的统计必须真的归零（证明统计口径与删除语句是同一组表）。
 */
class SwitchImpactTest {

    private fun freshDb(): Database =
        Database(Files.createTempFile("legado-switch-impact", ".sqlite").toString()).apply { initialize() }

    private fun seedFullBook(db: Database, source: String, book: String) {
        db.saveBookshelf(BookshelfWriteRequest(source, book, "测试书", tocUrl = book), null)
        db.saveProgress(ReadingProgress(source, book, "$book/3", 3, 0.4))
        db.addNote(
            BookNoteWrite(
                sourceId = source, bookUrl = book, chapterUrl = "$book/3", chapterIndex = 3,
                startOffset = 0, endOffset = 6, excerpt = "被划线的原文", note = "想法",
            ),
        )
        db.addNote(
            BookNoteWrite(
                sourceId = source, bookUrl = book, chapterUrl = "$book/7", chapterIndex = 7,
                startOffset = 12, endOffset = 12, excerpt = "", bookmark = true,
            ),
        )
        db.cacheBookContent(source, book, "$book/3", ChapterContent(title = "第3章", content = "正文3"), 3)
        db.cacheBookContent(source, book, "$book/4", ChapterContent(title = "第4章", content = "正文4"), 4)
        db.saveTocCache(
            source,
            book,
            listOf(Chapter(0, "第1章", "$book/1"), Chapter(1, "第2章", "$book/2")),
        )
    }

    @Test
    fun `统计到的每一项，换源之后都真的没了`() {
        freshDb().use { db ->
            val source = "https://old.example.com"
            val book = "https://old.example.com/book/1"
            seedFullBook(db, source, book)

            val impact = db.switchImpact(source, book)
            assertEquals("划线/笔记数", 1, impact.notes)
            assertEquals("书签数", 1, impact.bookmarks)
            assertTrue("读过就要有进度", impact.hasProgress)
            assertEquals("正文缓存章数", 2, impact.cachedChapters)
            assertTrue("目录缓存", impact.tocCached)

            db.switchBookshelf(
                source,
                book,
                BookshelfWriteRequest("https://new.example.com", "https://new.example.com/book/1", "测试书", tocUrl = "https://new.example.com/book/1"),
                null,
                newChapterHints = listOf(SwitchTocHint(0, "第一章", "https://new.example.com/book/1/c1")),
            )

            val after = db.switchImpact(source, book)
            assertEquals("换源后旧源上不该再有笔记", 0, after.notes)
            assertEquals(0, after.bookmarks)
            assertFalse("换源后旧源上不该再有进度", after.hasProgress)
            assertEquals(0, after.cachedChapters)
            assertFalse(after.tocCached)
        }
    }

    @Test
    fun `只统计这本书，不把同源别的书的笔记算进来`() {
        freshDb().use { db ->
            val source = "https://same.example.com"
            seedFullBook(db, source, "$source/book/1")

            val clean = db.switchImpact(source, "$source/book/2")
            assertEquals(0, clean.notes)
            assertEquals(0, clean.bookmarks)
            assertFalse(clean.hasProgress)
            assertEquals(0, clean.cachedChapters)
            assertFalse(clean.tocCached)

            val dirty = db.switchImpact(source, "$source/book/1")
            assertEquals(1, dirty.notes)
            assertTrue(dirty.hasProgress)
        }
    }

    @Test
    fun `从未打开过的书返回全零，换源弹层可以直说不会丢数据`() {
        freshDb().use { db ->
            val impact = db.switchImpact("https://empty.example.com", "https://empty.example.com/book/9")
            assertEquals(0, impact.notes)
            assertEquals(0, impact.bookmarks)
            assertFalse(impact.hasProgress)
            assertEquals(0, impact.cachedChapters)
            assertFalse(impact.tocCached)
        }
    }
}
