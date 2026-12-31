package io.legado

import io.legado.cache.CoverCache
import io.legado.data.Database
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 封面缓存孤儿扫描的判据（R12）。
 *
 * 两类孤儿必须分开：登记了但文件没了 → 摘登记无害；文件在但没登记 → 只报不删，
 * 因为同一目录还存着正文配图（`cacheContentImage`），误删会让读者回到那章少图。
 */
class CoverCacheOrphanTest {

    private fun db(): Database =
        Database(Files.createTempFile("legado-cover-orphan", ".sqlite").toString()).apply { initialize() }

    private fun register(database: Database, key: String) {
        database.write { conn ->
            conn.prepareStatement("insert into cover_cache(cache_key, content_type) values(?, ?)").use {
                it.setString(1, key)
                it.setString(2, "image/png")
                it.executeUpdate()
            }
        }
    }

    @Test
    fun `登记了但没文件的算悬空，文件在但没登记的只报告不删`() {
        val directory = Files.createTempDirectory("legado-cover-orphan")
        val database = db()
        val cache = CoverCache(directory) { "image/png" to byteArrayOf(1, 2, 3) }

        // 在用封面：文件与登记都在。
        val live = cache.cache("https://example.com/live.png")
        register(database, live.key)
        // 悬空登记：只有行，没有文件。
        register(database, "a".repeat(64))
        // 未登记文件：模拟正文配图，看起来像 64 位键但没有登记。
        val stray = directory.resolve("b".repeat(64))
        Files.write(stray, ByteArray(2048))

        val report = cache.scanOrphans(database)
        assertEquals("悬空登记 1 条", 1, report.danglingRows)
        assertEquals("未登记文件 1 个", 1, report.unreferencedFiles)
        assertEquals("未登记文件字节数", 2048L, report.unreferencedBytes)

        assertEquals("只摘悬空登记", 1, cache.purgeDanglingRows(database))
        assertEquals("再扫没有悬空", 0, cache.scanOrphans(database).danglingRows)
        assertNotNull("在用封面文件不动", cache.file(live.key))
        assertTrue("未登记文件不删", Files.exists(stray))

        // 目录里还有封面文件和 stray，deleteIfExists 删非空目录会抛 DirectoryNotEmptyException。
        directory.toFile().deleteRecursively()
    }
}
