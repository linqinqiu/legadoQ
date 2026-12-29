package io.legado.data

import io.legado.model.BookNoteWrite
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 阅读成就（服务端口径）：七项指标从 reading_log / book_shelf / book_note 全时段聚合。
 * 不经过 HTTP；路由挂载与契约计数由 ApiContractTest / ApiCatalog.test.ts 另钉。
 */
class AchievementTest {

    private fun withDb(name: String, block: (Database) -> Unit) {
        val dir = Files.createTempDirectory(name)
        val db = Database(dir.resolve("test.sqlite").toString())
        try {
            db.initialize()
            block(db)
        } finally {
            runCatching { db.close() }
            dir.toFile().deleteRecursively()
        }
    }

    private fun Database.seedLog(day: String, seconds: Int, bookUrl: String = "b1") = write { conn ->
        conn.prepareStatement(
            "insert into reading_log(day,source_id,book_url,book_name,chapter_index,seconds,updated_at) values(?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, day); st.setString(2, "src"); st.setString(3, bookUrl); st.setString(4, "书甲")
            st.setInt(5, 0); st.setInt(6, seconds); st.setLong(7, 0L)
            st.executeUpdate()
        }
    }

    private fun Database.seedShelf(bookUrl: String, completed: Boolean) = write { conn ->
        conn.prepareStatement(
            "insert into book_shelf(source_id,book_url,name,author,toc_url,last_read_at,completed) values(?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, "src"); st.setString(2, bookUrl); st.setString(3, bookUrl); st.setString(4, "")
            st.setString(5, "$bookUrl/toc"); st.setLong(6, 0L); st.setInt(7, if (completed) 1 else 0)
            st.executeUpdate()
        }
    }

    @Test
    fun `七项指标按真实表聚合：时长跨档、连续天数、读完、藏书、笔记与书签`() = withDb("achievement-values") { db ->
        db.seedLog("2026-12-01", 1800)
        db.seedLog("2026-12-02", 1800)
        db.seedLog("2026-12-03", 3600, "b2")
        db.seedLog("2026-12-10", 600)
        db.seedShelf("b1", completed = true)
        db.seedShelf("b2", completed = false)
        db.addNote(BookNoteWrite("src", "b1", "书甲", "ch1", 0, 0, 3, "摘", "第一条"))
        db.addNote(BookNoteWrite("src", "b1", "书甲", "ch1", 0, 10, 13, "摘", ""))
        db.addNote(BookNoteWrite("src", "b1", "书甲", "ch2", 1, 0, 3, "摘", "", bookmark = true))

        val list = db.achievementStatuses()
        assertEquals(
            listOf("reading-time", "reading-days", "reading-streak", "finished-books", "shelf-books", "notes", "bookmarks"),
            list.map { it.id },
        )
        val byId = list.associateBy { it.id }

        val time = byId.getValue("reading-time")
        assertEquals(7800L, time.value)
        assertEquals(4, time.tiers.size)
        assertEquals(0, time.tierIndex)
        assertEquals(36000L, time.nextTarget)
        assertTrue(time.unlocked)
        assertEquals(0.1296, time.tierProgress, 0.0002)

        val days = byId.getValue("reading-days")
        assertEquals(4L, days.value)
        assertEquals(-1, days.tierIndex)
        assertEquals(7L, days.nextTarget)
        assertFalse(days.unlocked)

        val streak = byId.getValue("reading-streak")
        assertEquals(3L, streak.value)
        assertEquals(0, streak.tierIndex)
        assertEquals(7L, streak.nextTarget)

        assertEquals(1L, byId.getValue("finished-books").value)
        assertEquals(0, byId.getValue("finished-books").tierIndex)
        assertEquals(2L, byId.getValue("shelf-books").value)
        assertEquals(-1, byId.getValue("shelf-books").tierIndex)
        assertEquals(2L, byId.getValue("notes").value)
        assertEquals("notes", byId.getValue("notes").unit)
        assertEquals(1L, byId.getValue("bookmarks").value)
        assertEquals("bookmarks", byId.getValue("bookmarks").unit)
    }

    @Test
    fun `空库七项全锁且档位进度为 0；连续天数助手处理断档与重复日`() = withDb("achievement-empty") { db ->
        val list = db.achievementStatuses()
        assertEquals(7, list.size)
        for (item in list) {
            assertEquals(0L, item.value)
            assertEquals(-1, item.tierIndex)
            assertFalse(item.unlocked)
            assertEquals(0.0, item.tierProgress, 0.0)
            assertEquals(item.tiers.first(), item.nextTarget)
        }
        assertEquals(0, longestReadingStreak(emptyList()))
        assertEquals(3, longestReadingStreak(listOf("2026-11-30", "2026-12-01", "2026-12-02", "bad-day")))
        assertEquals(2, longestReadingStreak(listOf("2026-12-01", "2026-12-03", "2026-12-04", "2026-12-04")))
    }

    @Test
    fun `跨档与全档达成：nextTarget 为 null、进度为 1`() = withDb("achievement-tiers") { db ->
        db.seedLog("2026-12-01", 36000) // 10 小时整：第二档，下一档 100 小时
        db.seedShelf("b1", completed = true)
        var list = db.achievementStatuses().associateBy { it.id }
        val time = list.getValue("reading-time")
        assertEquals(1, time.tierIndex)
        assertEquals(360000L, time.nextTarget)
        assertEquals(0.0, time.tierProgress, 0.0)

        db.seedLog("2026-12-02", 3600 * 1000 - 36000) // 累计 1000 小时：第四档上限
        list = db.achievementStatuses().associateBy { it.id }
        val done = list.getValue("reading-time")
        assertEquals(3, done.tierIndex)
        assertNull(done.nextTarget)
        assertEquals(1.0, done.tierProgress, 0.0)
        assertTrue(done.unlocked)
    }
}
