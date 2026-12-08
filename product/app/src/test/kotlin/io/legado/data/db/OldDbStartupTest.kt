package io.legado.data.db

import io.legado.data.Database
import io.legado.data.getProgress
import io.legado.data.saveProgress
import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Paths
import java.nio.file.StandardCopyOption
import java.sql.DriverManager

/**
 * B1-1（G2）：残留未 checkpoint 的 `-wal` 在**正常启动**时能被读出。
 *
 * 现场形态：进程崩溃后 `legado.sqlite-wal` 还在，下次启动直接打开库。
 * `DbSnapshotTest` 只验证了「快照恢复」路径，不覆盖这条合并路径；
 * 这里补一条：写 → 留 `-wal` → 干净关闭（会 checkpoint 并删 `-wal`）→ 放回 → 重新启动 → 读到。
 */
class OldDbStartupTest {

    @Test
    fun `残留 -wal 在正常启动时被读出`() {
        val dir = Files.createTempDirectory("legado-wal-startup")
        val dbPath = dir.resolve("legado.sqlite").toString()
        val walPath = Paths.get("$dbPath-wal")
        val stash = dir.resolve("stashed-wal.bin")

        val first = Database(dbPath)
        first.initialize()
        first.write { conn ->
            conn.createStatement().use {
                it.execute("insert or replace into app_meta(key, value) values ('wal_probe', 'written-in-wal')")
            }
        }

        // 真实现场是「进程崩溃留下未合并的 -wal」：先留一份，干净关闭会 checkpoint 并删掉它，再放回去。
        Files.copy(walPath, stash, StandardCopyOption.REPLACE_EXISTING)
        first.close()
        Files.copy(stash, walPath, StandardCopyOption.REPLACE_EXISTING)

        val second = Database(dbPath)
        try {
            second.initialize()
            val value = second.connect { conn ->
                conn.createStatement().use { st ->
                    st.executeQuery("select value from app_meta where key = 'wal_probe'").use { rs ->
                        if (rs.next()) rs.getString(1) else null
                    }
                }
            }
            assertEquals("残留 -wal 里的写入应在启动后可见", "written-in-wal", value)
        } finally {
            second.close()
        }
    }

    /**
     * B1-2（G1）：旧形状库文件经 `Database.initialize()` 建表→迁移→可读，且可重入。
     *
     * `SchemaVersionTest`/`MigrationTest` 都只喂一个 `Connection`，不覆盖「真实旧库文件 +
     * 正常启动」这条合并路径；这里造一个缺逻辑位置五列的旧 `reading_progress`，直接开库读回。
     */
    @Test
    fun `旧库文件经正常启动升级后数据不丢且可重入`() {
        val dir = Files.createTempDirectory("legado-old-db-startup")
        val dbPath = dir.resolve("legado.sqlite").toString()

        // 旧形状：只有 0.5 之前的五列（没有 scroll_position / char_offset / paragraph_anchor / version / checksum）
        DriverManager.getConnection("jdbc:sqlite:$dbPath").use { conn ->
            conn.createStatement().use { st ->
                st.executeUpdate("create table reading_progress (source_id text not null, book_url text not null, chapter_url text, chapter_index integer, updated_at integer, primary key (source_id, book_url))")
                st.executeUpdate("insert into reading_progress values ('source', 'book', 'chapter-2', 2, 1)")
            }
        }

        val first = Database(dbPath)
        first.initialize()
        val progress = first.getProgress("source", "book")!!
        assertEquals("旧库的章节索引必须读得到", 2, progress.chapterIndex)
        assertEquals("缺省滚动位置按 0 处理", 0.0, progress.scrollPosition, 0.0001)
        first.saveProgress(progress.copy(scrollPosition = 0.42))
        first.close()

        // 重入：第二次 initialize 不该因「列已存在/库已升级」炸，也不能丢刚写的值。
        val second = Database(dbPath)
        try {
            second.initialize()
            assertEquals("升级后的库重开仍可读", 0.42, second.getProgress("source", "book")!!.scrollPosition, 0.0001)
        } finally {
            second.close()
            dir.toFile().deleteRecursively()
        }
    }
}
