package io.legado.data.db

import io.legado.data.Database
import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Paths
import java.nio.file.StandardCopyOption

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
}
