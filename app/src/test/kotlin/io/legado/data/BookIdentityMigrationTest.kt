package io.legado.data

import io.legado.data.db.BookIdentityMigration
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T1-1：书架身份约束与 durChapterPos 原始坐标的迁移判据。
 *
 * 这里不拿正式库做实验：每个用例都在临时目录里重建一个 v6 形状的库，再让产品自己的
 * `Database.initialize()` 走 v6 → v7。
 */
class BookIdentityMigrationTest {

    private class Fixture(val directory: Path, val path: String) : AutoCloseable {
        override fun close() {
            directory.toFile().deleteRecursively()
        }
    }

    private fun fixture(name: String): Fixture {
        val directory = Files.createTempDirectory(name)
        val path = directory.resolve("legado.sqlite").toString()
        Database(path).use { it.initialize() }
        downgradeToV6(path)
        return Fixture(directory, path)
    }

    private fun raw(path: String, block: (Connection) -> Unit) {
        DriverManager.getConnection("jdbc:sqlite:$path").use(block)
    }

    private fun Connection.columns(table: String): List<String> =
        createStatement().use { st ->
            st.executeQuery("pragma table_info($table)").use { rs ->
                buildList { while (rs.next()) add(rs.getString("name")) }
            }
        }

    private fun Connection.columnInfo(table: String): List<Triple<String, Boolean, Int>> =
        createStatement().use { st ->
            st.executeQuery("pragma table_info($table)").use { rs ->
                buildList {
                    while (rs.next()) add(Triple(rs.getString("name"), rs.getInt("notnull") != 0, rs.getInt("pk")))
                }
            }
        }

    private fun Connection.userVersion(): Int =
        createStatement().use { st -> st.executeQuery("pragma user_version").use { if (it.next()) it.getInt(1) else 0 } }

    /** 把一个刚建好的 v7 库退回 v6 的形状：旧身份主键、可空 author、无 dur_chapter_pos。 */
    private fun downgradeToV6(path: String) {
        raw(path) { db ->
            db.autoCommit = false
            db.createStatement().use { st ->
                st.executeUpdate(
                    """
                    create table book_shelf_v6 (
                      source_id text not null, book_url text not null, name text not null,
                      author text, toc_url text not null, cover_url text, cover_key text,
                      last_read_at integer not null, completed integer not null default 0,
                      alternate_sources text, group_id integer not null default 0,
                      toc_rule text, sort_order integer,
                      primary key (source_id, book_url)
                    )
                    """.trimIndent(),
                )
                st.executeUpdate(
                    "insert into book_shelf_v6(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at," +
                        "completed,alternate_sources,group_id,toc_rule,sort_order) select source_id,book_url,name,author," +
                        "toc_url,cover_url,cover_key,last_read_at,completed,alternate_sources,group_id,toc_rule,sort_order from book_shelf",
                )
                st.executeUpdate("drop table book_shelf")
                st.executeUpdate("alter table book_shelf_v6 rename to book_shelf")
                st.executeUpdate("create index book_shelf_last_read_idx on book_shelf(last_read_at desc)")
                if ("dur_chapter_pos" in db.columns("reading_progress")) {
                    st.executeUpdate("alter table reading_progress drop column dur_chapter_pos")
                }
                st.executeUpdate("pragma user_version = 6")
            }
            db.commit()
        }
    }

    private fun row(
        source: String,
        url: String,
        name: String,
        author: String?,
        toc: String = url,
        lastRead: Long = 1L,
    ): String {
        val authorSql = if (author == null) "null" else "'${author.replace("'", "''")}'"
        return "insert into book_shelf(source_id,book_url,name,author,toc_url,last_read_at) values(" +
            "'${source.replace("'", "''")}','${url.replace("'", "''")}','${name.replace("'", "''")}'," +
            "$authorSql,'${toc.replace("'", "''")}',$lastRead)"
    }

    @Test
    fun `全新 v7 形状以 bookUrl 为主键且 name author 唯一`() {
        val fixture = Fixture(Files.createTempDirectory("legado-book-identity-fresh"), "")
        try {
            val path = fixture.directory.resolve("fresh.sqlite").toString()
            Database(path).use { it.initialize() }
            raw(path) { db ->
                assertEquals(7, db.userVersion())
                val info = db.columnInfo("book_shelf")
                assertEquals(listOf("book_url"), info.filter { it.third > 0 }.sortedBy { it.third }.map { it.first })
                assertTrue("author 必须非空", info.first { it.first == "author" }.second)
                assertTrue("reading_progress 要保留独立的上游坐标", "dur_chapter_pos" in db.columns("reading_progress"))
                db.createStatement().use { st ->
                    st.executeQuery("pragma index_list(book_shelf)").use { rs ->
                        val uniqueIndexes = buildList {
                            while (rs.next()) if (rs.getInt("unique") != 0) add(rs.getString("name"))
                        }
                        assertTrue("至少应有 name/author 与 source/book 两个唯一索引", uniqueIndexes.size >= 2)
                    }
                }
            }
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `v6 到 v7 保留全部书架行并把空作者归一为空串`() {
        val fixture = fixture("legado-book-identity-upgrade")
        try {
            raw(fixture.path) { db ->
                db.autoCommit = false
                db.createStatement().use { st ->
                    st.executeUpdate(row("s1", "https://u/1", "甲", null))
                    st.executeUpdate(row("s2", "https://u/2", "乙", "作者乙"))
                    st.executeUpdate(row("s3", "https://u/3", "丙", "作者丙"))
                    st.executeUpdate("insert into reading_progress(source_id,book_url,chapter_url,chapter_index,updated_at) " +
                        "values('s1','https://u/1','https://c/1',3,99)")
                }
                db.commit()
            }

            Database(fixture.path).use { it.initialize() }

            raw(fixture.path) { db ->
                assertEquals(7, db.userVersion())
                db.createStatement().use { st ->
                    st.executeQuery("select count(*) from book_shelf").use { rs ->
                        assertTrue(rs.next()); assertEquals(3, rs.getInt(1))
                    }
                    st.executeQuery("select coalesce(author,'<null>') from book_shelf where book_url='https://u/1'").use { rs ->
                        assertTrue(rs.next()); assertEquals("", rs.getString(1))
                    }
                    st.executeQuery("select count(*) from reading_progress where book_url='https://u/1'").use { rs ->
                        assertTrue(rs.next()); assertEquals(1, rs.getInt(1))
                    }
                }
                val info = db.columnInfo("book_shelf")
                assertEquals(listOf("book_url"), info.filter { it.third > 0 }.sortedBy { it.third }.map { it.first })
                assertTrue(info.first { it.first == "author" }.second)
                assertTrue("dur_chapter_pos", "dur_chapter_pos" in db.columns("reading_progress"))

                assertThrows(java.sql.SQLException::class.java) {
                    db.createStatement().use {
                        it.executeUpdate(row("s4", "https://u/1", "另一本", "另一作者"))
                    }
                }
                assertThrows(java.sql.SQLException::class.java) {
                    db.createStatement().use {
                        it.executeUpdate(row("s5", "https://u/5", "甲", ""))
                    }
                }
            }
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `v7 预检发现重复身份时抛脱敏报告且不执行 DDL`() {
        val fixture = fixture("legado-book-identity-conflict")
        try {
            raw(fixture.path) { db ->
                db.autoCommit = false
                db.createStatement().use { st ->
                    st.executeUpdate(row("s1", "https://dup/1", "冲突书甲", "作者甲"))
                    st.executeUpdate(row("s2", "https://dup/1", "冲突书乙", "作者乙"))
                    st.executeUpdate(row("s3", "https://other/3", "冲突书甲", "作者甲"))
                }
                db.commit()
            }

            val error = assertThrows(IllegalStateException::class.java) {
                Database(fixture.path).use { it.initialize() }
            }
            val message = error.message.orEmpty()
            assertTrue("错误必须说明冲突身份", message.contains("book_shelf 身份冲突"))
            assertTrue("冲突时不得执行 v7 DDL", message.contains("v7 DDL 未执行"))
            assertTrue("报告要含脱敏样本", message.contains("bookUrl:"))
            assertFalse("不能输出书名明文", message.contains("冲突书甲"))
            assertFalse("不能输出 URL 明文", message.contains("https://dup/1"))

            raw(fixture.path) { db ->
                assertEquals("失败的迁移不得推进版本号", 6, db.userVersion())
                assertFalse("冲突库不得新增 dur_chapter_pos", "dur_chapter_pos" in db.columns("reading_progress"))
                assertFalse("冲突库不得留下身份表", db.tableExists("book_shelf_identity_v7"))
                db.createStatement().use { st ->
                    st.executeQuery("select count(*) from book_shelf").use { rs ->
                        assertTrue(rs.next()); assertEquals(3, rs.getInt(1))
                    }
                }
                assertEquals(1, db.reportConflictUrls())
                assertEquals(1, db.reportConflictNames())
            }
        } finally {
            fixture.close()
        }
    }

    private fun Connection.tableExists(table: String): Boolean =
        createStatement().use { st ->
            st.executeQuery("select 1 from sqlite_master where type='table' and name='$table'").use { it.next() }
        }

    private fun Connection.reportConflictUrls(): Int =
        createStatement().use { st ->
            st.executeQuery("select count(*) from (select book_url from book_shelf group by book_url having count(*) > 1)").use {
                if (it.next()) it.getInt(1) else 0
            }
        }

    private fun Connection.reportConflictNames(): Int =
        createStatement().use { st ->
            st.executeQuery("select count(*) from (select name, coalesce(author,'') from book_shelf group by name, coalesce(author,'') having count(*) > 1)").use {
                if (it.next()) it.getInt(1) else 0
            }
        }
}
