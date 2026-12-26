package io.legado.data

import io.legado.model.BookNoteWrite
import io.legado.model.Chapter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 目录发布（`replaceTocCacheAndBookshelfUrl`）必须把笔记/书签的章节引用跟着重排，
 * 否则高亮不再落在当前章、跳转跳错章、面板显示错章号（与阅读进度 remap 同类，落在笔记域）。
 *
 * - 章址仍在目录里且唯一 → `chapter_index` 重定位到当前下标；`stale` 不动（已有标记不掩盖）。
 * - 章址被删 / 在目录里重复（不唯一）→ 不猜章序，`stale=1` 并清 `position_checksum`
 *   （低置信度不让阅读器「精确」跳到错段，与换源搬迁 `Bookshelf` / `BackupImport` 口径一致）。
 */
class BookNoteTocRemapTest {

    private fun temporaryDatabase(): String =
        Files.createTempFile("legado-note-toc-remap", ".sqlite").toString()

    private fun Database.note(sourceId: String, bookUrl: String, chapterUrl: String): io.legado.model.BookNote? =
        listNotes(sourceId, bookUrl).firstOrNull { it.chapterUrl == chapterUrl }

    @Test
    fun `toc reorder remaps note chapter index and clears stale`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/notes"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/n/0"),
                Chapter(1, "第二章", "https://src.com/n/1"),
                Chapter(2, "第三章", "https://src.com/n/2"),
            )
            val fresh = listOf(
                Chapter(0, "楔子", "https://src.com/n/extra"),
                Chapter(1, "第一章", "https://src.com/n/0"),
                Chapter(2, "第二章", "https://src.com/n/1"),
                Chapter(3, "第三章", "https://src.com/n/2"),
            )
            database.saveTocCache(sourceId, bookUrl, old)
            database.addNote(BookNoteWrite(sourceId, bookUrl, "书", "https://src.com/n/1", 1, 10, 20, "二", positionChecksum = "chk-2"))
            database.addNote(BookNoteWrite(sourceId, bookUrl, "书", "https://src.com/n/2", 2, 5, 8, "三", bookmark = true))

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/notes-new", fresh))

            val noteTwo = database.note(sourceId, bookUrl, "https://src.com/n/1")!!
            assertEquals(2, noteTwo.chapterIndex)
            assertFalse(noteTwo.stale)
            assertEquals("chk-2", noteTwo.positionChecksum)
            val noteThree = database.note(sourceId, bookUrl, "https://src.com/n/2")!!
            assertEquals(3, noteThree.chapterIndex)
            assertFalse(noteThree.stale)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `note on a removed chapter is marked stale without guessing an index`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/removed"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/r/0"),
                Chapter(1, "旧第二章", "https://src.com/r/1"),
            )
            // 新目录把「旧第二章」删了，只剩第一章。
            val fresh = listOf(Chapter(0, "第一章", "https://src.com/r/0"))
            database.saveTocCache(sourceId, bookUrl, old)
            database.addNote(BookNoteWrite(sourceId, bookUrl, "书", "https://src.com/r/1", 1, 3, 6, "旧二", positionChecksum = "chk-r1"))

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/removed-new", fresh))

            val removed = database.note(sourceId, bookUrl, "https://src.com/r/1")!!
            assertEquals(1, removed.chapterIndex)          // 不猜，保留原下标
            assertTrue(removed.stale)                // 章已不在目录，标 stale
            assertNull(removed.positionChecksum)            // 清掉校验值，别精确跳到错段
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `toc reorder keeps an existing stale flag when the chapter url is still unique`() {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            val sourceId = "src"
            val bookUrl = "https://src.com/book/note-stale"
            val old = listOf(
                Chapter(0, "第一章", "https://src.com/s/0"),
                Chapter(1, "第二章", "https://src.com/s/1"),
            )
            val fresh = listOf(
                Chapter(0, "楔子", "https://src.com/s/extra"),
                Chapter(1, "第一章", "https://src.com/s/0"),
                Chapter(2, "第二章", "https://src.com/s/1"),
            )
            database.saveTocCache(sourceId, bookUrl, old)
            database.addNote(BookNoteWrite(sourceId, bookUrl, "书", "https://src.com/s/1", 1, 10, 20, "二", positionChecksum = "chk-s1"))
            database.transaction { db ->
                db.prepareStatement("update book_note set stale=1 where source_id=? and book_url=?").use { statement ->
                    statement.setString(1, sourceId)
                    statement.setString(2, bookUrl)
                    statement.executeUpdate()
                }
            }

            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, "https://src.com/toc/note-stale-new", fresh))

            val note = database.note(sourceId, bookUrl, "https://src.com/s/1")!!
            assertEquals(2, note.chapterIndex)
            assertTrue("已有 stale 不因 URL 唯一命中被清掉", note.stale)
            assertEquals("chk-s1", note.positionChecksum)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }
}
