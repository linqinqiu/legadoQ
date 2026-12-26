package io.legado.data

import io.legado.model.BookNoteWrite
import io.legado.model.BookshelfWriteRequest
import io.legado.model.Chapter
import io.legado.model.ReadingProgress
import io.legado.model.SwitchTocHint
import java.nio.file.Files
import java.sql.DriverManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P0-1 换源迁移（`Bookshelf.switchBookshelf` + [ChapterMatcher]）。
 *
 * 这份测试守的是「换源不再丢用户的东西」这一条底线，三条判据：
 * 1. 匹配本身（纯函数）：标题完全一致 → EXACT；同名多条按出现顺序各归其位；
 * 2. 数据搬迁：进度与笔记落到新键、旧键清空、旧行进 `book_shelf_archive`；
 * 3. 不可信就如实标注：对不上标题时笔记标 `stale`、进度不搬 `position_checksum`。
 */
class SwitchSourceMigrationTest {

    private fun freshDb(): Database =
        Database(Files.createTempFile("legado-switch-migration", ".sqlite").toString()).apply { initialize() }

    // ------------------------------ 纯匹配 ------------------------------

    @Test
    fun `标题完全一致是 exact，空白差异是 high`() {
        val old = listOf(TocEntry("第1章 开端", "u1"), TocEntry("第2章  落雪", "u2"))
        val new = listOf(TocEntry("第1章 开端", "n1"), TocEntry("第2章 落雪", "n2"))

        assertEquals(ChapterMatchConfidence.EXACT, ChapterMatcher.matchOne(old, 0, new).confidence)
        // 只差一个空格的归一化命中，不能升级成 EXACT（界面要能区分「真一致」与「清洗后一致」）。
        assertEquals(ChapterMatchConfidence.HIGH, ChapterMatcher.matchOne(old, 1, new).confidence)
    }

    @Test
    fun `同名番外按出现顺序各归其位，不串到第一段`() {
        val old = listOf(TocEntry("第1章 开端", "o1"), TocEntry("番外 其一", "o2"), TocEntry("番外 其一", "o3"))
        val new = listOf(TocEntry("第1章 开端", "n1"), TocEntry("番外 其一", "n2"), TocEntry("番外 其一", "n3"))

        assertEquals(1, ChapterMatcher.matchOne(old, 1, new).index)
        assertEquals(2, ChapterMatcher.matchOne(old, 2, new).index)
    }

    /**
     * 照上游 `help/book/BookHelp.kt` 的 `getPureChapterName()`：先 `StringUtils.fullToHalf`
     * 再比。全角目录（`第３章`）与中文大写序号（`壹、`）在真实书源里很常见，
     * 折叠前它们一路掉到「按章号近似」，换源后用户看到的是位置漂。
     */
    @Test
    fun `全角数字与大写序号折叠后才算对上（照上游 getPureChapterName）`() {
        val full = listOf(TocEntry("第３章　交锋", "o1"))
        val half = listOf(TocEntry("第3章 交锋", "n1"))
        assertEquals("全角数字要折成半角再比", ChapterMatchConfidence.HIGH, ChapterMatcher.matchOne(full, 0, half).confidence)
        assertEquals("反向也一样", ChapterMatchConfidence.HIGH, ChapterMatcher.matchOne(half, 0, full).confidence)

        val caps = listOf(TocEntry("壹、起点", "o1"), TocEntry("3. 夜行", "o2"))
        val plain = listOf(TocEntry("起点", "n1"), TocEntry("第3章 夜行", "n2"))
        assertEquals(ChapterMatchConfidence.MEDIUM, ChapterMatcher.matchOne(caps, 0, plain).confidence)
        assertEquals(ChapterMatchConfidence.MEDIUM, ChapterMatcher.matchOne(caps, 1, plain).confidence)
    }

    @Test
    fun `去掉章号前缀后相等是 medium，全对不上是 low`() {
        val old = listOf(TocEntry("第3章 交锋", "o1"), TocEntry("第4章 夜行", "o2"))
        val new = listOf(TocEntry("交锋", "n1"), TocEntry("长夜", "n2"))

        assertEquals(ChapterMatchConfidence.MEDIUM, ChapterMatcher.matchOne(old, 0, new).confidence)
        assertEquals(0, ChapterMatcher.matchOne(old, 0, new).index)
        val fallback = ChapterMatcher.matchOne(old, 1, new)
        assertEquals(ChapterMatchConfidence.LOW, fallback.confidence)
        assertFalse(fallback.trustworthy)
    }

    @Test
    fun `整份目录计数与逐章结果一致`() {
        val old = listOf(TocEntry("第1章 开端", "o1"), TocEntry("第2章 落雪", "o2"), TocEntry("第3章 交锋", "o3"))
        val new = listOf(TocEntry("第1章 开端", "n1"), TocEntry("落雪", "n2"), TocEntry("不相干的标题", "n3"))

        val match = ChapterMatcher.compare(old, new)
        assertEquals(3, match.total)
        assertEquals(1, match.exact)
        assertEquals(1, match.medium)
        assertEquals(1, match.unmatched)
        assertEquals(match.total, match.exact + match.high + match.medium + match.low)
    }

    // ------------------------------ 数据搬迁 ------------------------------

    @Test
    fun `换源把笔记与进度搬到新键，旧行归档且可回查`() {
        val path = Files.createTempFile("legado-switch-migration", ".sqlite").toString()
        val database = Database(path).apply { initialize() }
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        try {
            database.saveBookshelf(BookshelfWriteRequest(oldSource, oldBook, "测试书", "作者", oldBook), null)
            database.saveTocCache(
                oldSource,
                oldBook,
                listOf(Chapter(0, "第1章 开端", "$oldBook/1"), Chapter(1, "第2章 落雪", "$oldBook/2"), Chapter(2, "第3章 交锋", "$oldBook/3")),
            )
            database.saveProgress(ReadingProgress(oldSource, oldBook, "$oldBook/2", 1, 0.4))
            database.addNote(
                BookNoteWrite(
                    sourceId = oldSource, bookUrl = oldBook, chapterUrl = "$oldBook/2", chapterIndex = 1,
                    startOffset = 0, endOffset = 6, excerpt = "被划线的原文", note = "想法",
                ),
            )
            database.addNote(
                BookNoteWrite(
                    sourceId = oldSource, bookUrl = oldBook, chapterUrl = "$oldBook/1", chapterIndex = 0,
                    startOffset = 3, endOffset = 3, excerpt = "", bookmark = true,
                ),
            )

            val migration = database.switchBookshelf(
                oldSourceId = oldSource,
                oldBookUrl = oldBook,
                request = BookshelfWriteRequest(newSource, newBook, "测试书", "作者", "$newBook/toc"),
                cover = null,
                newChapterHints = listOf(
                    SwitchTocHint(0, "第1章 开端", "$newBook/1"),
                    SwitchTocHint(1, "第2章 落雪", "$newBook/2"),
                    SwitchTocHint(2, "第3章 交锋", "$newBook/3"),
                ),
            )

            // 1. 书换了源，但进度与笔记条数一条不少。
            assertEquals(newSource, migration.item.sourceId)
            assertEquals(3, migration.mapping.total)
            assertEquals(3, migration.mapping.exact)
            assertEquals(0, migration.mapping.unmatched)
            assertEquals(2, migration.notes.migrated)
            assertEquals(0, migration.notes.stale)

            val progress = database.getProgress(newSource, newBook)
            assertNotNull("进度必须迁到新键", progress)
            assertEquals(1, progress!!.chapterIndex)
            assertEquals("$newBook/2", progress.chapterUrl)

            val notes = database.listNotes(newSource, newBook)
            assertEquals("笔记条数不变", 2, notes.size)
            assertTrue("标题完全一致时不该标 stale", notes.none { it.stale })
            assertEquals("$newBook/2", notes.first { !it.bookmark }.chapterUrl)

            // 2. 旧键清空（进度/笔记都不许留残影）。
            assertNull(database.getProgress(oldSource, oldBook))
            assertEquals(0, database.listNotes(oldSource, oldBook).size)

            // 3. 旧行进了归档：含进度快照与笔记条数，事后能查。
            assertEquals(oldSource, migration.archive?.sourceId)
            database.close()
            DriverManager.getConnection("jdbc:sqlite:$path").use { connection ->
                connection.prepareStatement("select name,note_count,progress_json from book_shelf_archive where source_id=? and book_url=?").use {
                    it.setString(1, oldSource); it.setString(2, oldBook)
                    it.executeQuery().use { rs ->
                        assertTrue("归档行必须存在", rs.next())
                        assertEquals("测试书", rs.getString(1))
                        assertEquals(2, rs.getInt(2))
                        assertNotNull("进度快照要能落盘", rs.getString(3))
                    }
                }
            }
        } finally {
            runCatching { database.close() }
        }
    }

    @Test
    fun `换源保留分组：旧行在组里，新行落进同组（R33）`() {
        val database = freshDb()
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        try {
            val group = database.createBookGroup("换源组")
            database.saveBookshelf(BookshelfWriteRequest(oldSource, oldBook, "测试书", "作者", oldBook), null)
            assertNotNull("组内挂书应返回书架条目", database.assignBookGroup(oldSource, oldBook, group.id))

            database.switchBookshelf(
                oldSourceId = oldSource,
                oldBookUrl = oldBook,
                request = BookshelfWriteRequest(newSource, newBook, "测试书", "作者", newBook),
                cover = null,
            )

            // 换源后新行必须落在原组：上游 Book.migrateTo 拷 group，旧实现这里漏了。
            var newGroupId = -1L
            database.forEachBookshelfEntry { entry ->
                if (entry.bookUrl == newBook) newGroupId = entry.phoneGroupId
            }
            assertEquals(group.id, newGroupId)

            // 旧键必须清空，且归档里也带着组号留痕。
            var oldFound = false
            database.forEachBookshelfEntry { entry -> if (entry.bookUrl == oldBook) oldFound = true }
            assertFalse("旧键必须被换掉", oldFound)
        } finally {
            runCatching { database.close() }
        }
    }

    @Test
    fun `新目录对不上标题时笔记标 stale 且不搬 position_checksum`() {
        val database = freshDb()
        val oldSource = "https://old.example.com"
        val oldBook = "https://old.example.com/book/1"
        val newSource = "https://new.example.com"
        val newBook = "https://new.example.com/book/1"
        try {
            database.saveBookshelf(BookshelfWriteRequest(oldSource, oldBook, "测试书", null, oldBook), null)
            database.saveTocCache(
                oldSource,
                oldBook,
                listOf(Chapter(0, "第1章 开端", "$oldBook/1"), Chapter(1, "第2章 落雪", "$oldBook/2")),
            )
            // 旧进度/笔记带着「看起来精确」的校验值：迁移时若不清理，它会把用户钉死在错误段落。
            database.saveProgress(
                ReadingProgress(
                    sourceId = oldSource, bookUrl = oldBook, chapterUrl = "$oldBook/2", chapterIndex = 1,
                    scrollPosition = 0.3, positionVersion = 2, positionChecksum = "checksum-old",
                ),
            )
            database.addNote(
                BookNoteWrite(
                    sourceId = oldSource, bookUrl = oldBook, chapterUrl = "$oldBook/1", chapterIndex = 0,
                    startOffset = 1, endOffset = 2, excerpt = "摘录", note = "批注",
                ),
            )

            val migration = database.switchBookshelf(
                oldSourceId = oldSource,
                oldBookUrl = oldBook,
                request = BookshelfWriteRequest(newSource, newBook, "测试书", null, "$newBook/toc"),
                cover = null,
                newChapterHints = listOf(SwitchTocHint(0, "卷一 缘起", "$newBook/x1"), SwitchTocHint(1, "卷二 风起", "$newBook/x2")),
            )

            assertEquals("标题全对不上 → 全部按章号近似", 2, migration.mapping.unmatched)
            assertEquals(1, migration.notes.migrated)
            assertEquals("低置信度笔记要标 stale 以便界面提示", 1, migration.notes.stale)

            val notes = database.listNotes(newSource, newBook)
            assertEquals(1, notes.size)
            assertTrue(notes.single().stale)
            assertNull("低置信度不搬 checksum", notes.single().positionChecksum)

            val progress = database.getProgress(newSource, newBook)
            assertNotNull(progress)
            assertNull("低置信度进度的 checksum 必须清空", progress!!.positionChecksum)
        } finally {
            runCatching { database.close() }
        }
    }
}
