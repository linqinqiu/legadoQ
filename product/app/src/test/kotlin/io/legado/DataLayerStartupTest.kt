package io.legado

import io.legado.data.core.DbSnapshot
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import java.sql.Connection
import java.sql.DriverManager

/**
 * 启动顺序的回归用例：**待恢复标记必须早于日志开库消费**。
 *
 * 这条顺序没法用「跑起来看看」发现——反序时服务照样启动，只是恢复把日志连接正开着的
 * 库文件搬走/替换掉，日志写进一个已经不在原路径的 inode。所以用真 SQLite、真快照、
 * 真 `applyPendingRestore`，只在「日志开库」那一下留一个观察点。
 */
class DataLayerStartupTest {

    private fun seeded(dir: Path): Pair<Connection, String> {
        val dbPath = dir.resolve("legado.sqlite").toString()
        val conn = DriverManager.getConnection("jdbc:sqlite:$dbPath")
        conn.createStatement().use {
            it.execute("pragma journal_mode=wal")
            it.execute("create table t(id integer primary key, v text)")
            it.execute("insert into t(v) values('hello')")
        }
        return conn to dbPath
    }

    private fun removeDb(dbPath: String) {
        Files.deleteIfExists(Paths.get(dbPath))
        Files.deleteIfExists(Paths.get("$dbPath-wal"))
        Files.deleteIfExists(Paths.get("$dbPath-shm"))
    }

    private fun pendingMarker(dbPath: String): Path =
        DbSnapshot.backupsDirOf(dbPath).resolve(".pending-restore")

    @Test
    fun `恢复在日志开库之前落好快照，且不留空库副本`() {
        val dir = Files.createTempDirectory("legado-start-order")
        val (conn, dbPath) = seeded(dir)
        val snap = DbSnapshot.run(conn, dbPath, keep = 5)!!
        conn.close()
        // 现场：库文件已被移走（用户换了目录 / 上一次启动失败），只剩快照与待恢复标记。
        removeDb(dbPath)
        assertTrue(DbSnapshot.scheduleRestore(dbPath, snap.fileName.toString()))

        var dbExistedAtOpen = false
        var markerExistedAtOpen = true
        val restored = initializeDataLayer(dbPath) { path ->
            dbExistedAtOpen = Files.exists(Paths.get(path))
            markerExistedAtOpen = Files.exists(pendingMarker(path))
        }

        assertTrue("有待恢复标记时应报告已恢复", restored)
        assertTrue("日志开库那一刻，快照应已落成主库", dbExistedAtOpen)
        assertFalse("日志开库那一刻，待恢复标记应已清除", markerExistedAtOpen)
        // 原本没有旧库，就不该凭空造出一个 pre-restore 空库
        val preRestore = Files.list(DbSnapshot.backupsDirOf(dbPath)).use { s ->
            s.anyMatch { it.fileName.toString().startsWith("pre-restore-") }
        }
        assertFalse("无旧库时不应留下 pre-restore 副本", preRestore)
    }

    @Test
    fun `坏快照放弃恢复时，不先开出一个空库`() {
        val dir = Files.createTempDirectory("legado-start-bad")
        val (conn, dbPath) = seeded(dir)
        val snap = DbSnapshot.run(conn, dbPath, keep = 5)!!
        conn.close()
        removeDb(dbPath)
        assertTrue(DbSnapshot.scheduleRestore(dbPath, snap.fileName.toString()))
        // 排定之后快照坏了：哈希对不上，恢复必须放弃且不碰库。
        val bytes = Files.readAllBytes(snap)
        bytes[bytes.size / 2] = (bytes[bytes.size / 2].toInt() xor 0xFF).toByte()
        Files.write(snap, bytes)

        var dbExistedAtOpen = true
        val restored = initializeDataLayer(dbPath) { path ->
            dbExistedAtOpen = Files.exists(Paths.get(path))
        }

        assertFalse("坏快照不应被应用", restored)
        assertFalse("恢复放弃时，日志不应先开出一个空库", dbExistedAtOpen)
        assertFalse("主库不应被创建", Files.exists(Paths.get(dbPath)))
        assertTrue(
            "放弃原因应留档为 .failed",
            Files.exists(DbSnapshot.backupsDirOf(dbPath).resolve(".pending-restore.failed")),
        )
    }
}