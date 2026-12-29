package io.legado.data

import io.legado.model.BookNoteWrite
import io.legado.model.BookshelfWriteRequest
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReadingProgress
import io.legado.model.SwitchTocHint
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P0 止血：旧书有进度而目标目录为空时，换源不得生成伪进度，也不得删除旧数据。
 */
class ShelfSwitchEmptyTocGuardTest {
    private fun freshDb(): Database =
        Database(Files.createTempFile("legado-switch-empty-toc", ".sqlite").toString()).apply { initialize() }

    @Test
    fun `old progress with empty target toc rejects switch and preserves all old state`() {
        val database = freshDb()
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        val oldChapter = "$oldBook/chapter/2"
        try {
            database.saveBookshelf(
                BookshelfWriteRequest(oldSource, oldBook, "测试书", "作者", "$oldBook/toc"),
                null,
            )
            database.saveTocCache(
                oldSource,
                oldBook,
                listOf(Chapter(0, "第一章", "$oldBook/chapter/1"), Chapter(1, "第二章", oldChapter)),
            )
            database.saveProgress(
                ReadingProgress(
                    sourceId = oldSource,
                    bookUrl = oldBook,
                    chapterUrl = oldChapter,
                    chapterIndex = 1,
                    scrollPosition = 0.4,
                    charOffset = 7,
                ),
            )
            database.addNote(
                BookNoteWrite(
                    sourceId = oldSource,
                    bookUrl = oldBook,
                    chapterUrl = oldChapter,
                    chapterIndex = 1,
                    startOffset = 1,
                    endOffset = 3,
                    excerpt = "原文",
                    note = "批注",
                ),
            )
            database.cacheBookContent(oldSource, oldBook, oldChapter, ChapterContent(content = "旧正文"))

            // 目标目录既没有 hints，也没有缓存，必须拒绝而不是按章号夹成空 chapterUrl。
            val failure = runCatching {
                database.switchBookshelf(
                    oldSourceId = oldSource,
                    oldBookUrl = oldBook,
                    request = BookshelfWriteRequest(newSource, newBook, "测试书", "作者", "$newBook/toc"),
                    cover = null,
                )
            }.exceptionOrNull()

            assertTrue("应抛出专用的目录为空冲突", failure is ShelfSwitchTocEmptyException)
            assertNotNull("旧书架必须仍在", database.getBookshelfItem(oldSource, oldBook))
            assertNull("不得创建新书架行", database.getBookshelfItem(newSource, newBook))

            val progress = database.getProgress(oldSource, oldBook)
            assertNotNull("旧进度必须仍在", progress)
            assertEquals(oldChapter, progress!!.chapterUrl)
            assertEquals(1, progress.chapterIndex)
            assertEquals(7, progress.charOffset)
            assertEquals(0.4, progress.scrollPosition, 0.00001)
            assertNull("不得在新键伪造进度", database.getProgress(newSource, newBook))
            assertEquals("旧笔记必须仍在", 1, database.listNotes(oldSource, oldBook).size)
            assertNotNull("旧目录缓存必须仍在", database.getTocCache(oldSource, oldBook))
            assertNotNull("旧正文缓存必须仍在", database.cachedContent(oldSource, oldBook, oldChapter))
        } finally {
            database.close()
        }
    }

    @Test
    fun `empty target toc without old progress is still allowed`() {
        val database = freshDb()
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        try {
            database.saveBookshelf(
                BookshelfWriteRequest(oldSource, oldBook, "测试书", "作者", "$oldBook/toc"),
                null,
            )

            val switched = database.switchBookshelf(
                oldSourceId = oldSource,
                oldBookUrl = oldBook,
                request = BookshelfWriteRequest(newSource, newBook, "测试书", "作者", "$newBook/toc"),
                cover = null,
            ).item

            assertEquals(newSource, switched.sourceId)
            assertNull("旧书架应被替换", database.getBookshelfItem(oldSource, oldBook))
            assertNull("没有旧进度时不应创建进度", database.getProgress(newSource, newBook))
        } finally {
            database.close()
        }
    }

    @Test
    fun `old progress with only blank-url target hints rejects switch and preserves old state`() {
        val database = freshDb()
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        val oldChapter = "$oldBook/chapter/2"
        try {
            database.saveBookshelf(
                BookshelfWriteRequest(oldSource, oldBook, "测试书", "作者", "$oldBook/toc"),
                null,
            )
            database.saveProgress(
                ReadingProgress(sourceId = oldSource, bookUrl = oldBook, chapterUrl = oldChapter, chapterIndex = 1),
            )

            val failure = runCatching {
                database.switchBookshelf(
                    oldSourceId = oldSource,
                    oldBookUrl = oldBook,
                    request = BookshelfWriteRequest(newSource, newBook, "测试书", "作者", "$newBook/toc"),
                    cover = null,
                    newChapterHints = listOf(SwitchTocHint(0, "占位", "")),
                )
            }.exceptionOrNull()

            assertTrue("空 URL 章节不能作为进度落点", failure is ShelfSwitchTocEmptyException)
            assertNotNull("旧书架必须仍在", database.getBookshelfItem(oldSource, oldBook))
            assertNull("不得创建新书架行", database.getBookshelfItem(newSource, newBook))
            val progress = database.getProgress(oldSource, oldBook)
            assertNotNull("旧进度必须仍在", progress)
            assertEquals(oldChapter, progress!!.chapterUrl)
        } finally {
            database.close()
        }
    }
}
