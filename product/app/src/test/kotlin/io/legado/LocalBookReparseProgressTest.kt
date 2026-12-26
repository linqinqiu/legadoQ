package io.legado

import io.legado.data.Database
import io.legado.data.clampBookshelfProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.file.Files

/**
 * R36 B2：换规则重切目录（`clampBookshelfProgress`）后，章号夹回新范围并把
 * 偏移/段落锚点/校验值归零 —— 旧字位在新章节里没有意义，留着会让读者停错位置。
 */
class LocalBookReparseProgressTest {

    private fun db(): Database = Database(Files.createTempFile("legado-reparse-progress", ".sqlite").toString()).also { it.initialize() }

    private fun seed(db: Database, index: Int, scroll: Int, offset: Int) {
        db.write { c ->
            c.prepareStatement(
                "insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset," +
                    "paragraph_anchor,position_version,position_checksum,position_epoch,updated_at) values(?,?,?,?,?,?,?,?,?,?,?)",
            ).use {
                it.setString(1, "local://books"); it.setString(2, "local://books/b1"); it.setString(3, "local://ch/$index")
                it.setInt(4, index); it.setInt(5, scroll); it.setInt(6, offset)
                it.setString(7, "para-1"); it.setInt(8, 3); it.setString(9, "checksum"); it.setInt(10, 2); it.setLong(11, 123L)
                it.executeUpdate()
            }
        }
    }

    @Test
    fun `reparse resets offsets and anchors and clamps chapter index`() {
        val db = db()
        seed(db, index = 9, scroll = 480, offset = 120)
        db.clampBookshelfProgress("local://books", "local://books/b1", 3)
        db.connect { c ->
            c.prepareStatement("select chapter_index,scroll_position,char_offset,paragraph_anchor,position_version,position_checksum from reading_progress where book_url=?").use {
                it.setString(1, "local://books/b1")
                it.executeQuery().use { rs ->
                    rs.next()
                    assertEquals("章号夹到末章", 2, rs.getInt(1))
                    assertEquals("滚动位置归零", 0, rs.getInt(2))
                    assertEquals("字偏移归零", 0, rs.getInt(3))
                    assertNull("段落锚点清空", rs.getString(4))
                    assertEquals(0, rs.getInt(5))
                    assertNull("校验值清空", rs.getString(6))
                }
            }
        }
    }

    @Test
    fun `reparse keeps chapter index in range but still zeroes offsets`() {
        val db = db()
        seed(db, index = 1, scroll = 300, offset = 50)
        db.clampBookshelfProgress("local://books", "local://books/b1", 8)
        db.connect { c ->
            c.prepareStatement("select chapter_index,scroll_position,char_offset from reading_progress where book_url=?").use {
                it.setString(1, "local://books/b1")
                it.executeQuery().use { rs ->
                    rs.next()
                    assertEquals("范围内章号保留", 1, rs.getInt(1))
                    assertEquals(0, rs.getInt(2))
                    assertEquals(0, rs.getInt(3))
                }
            }
        }
    }
}
