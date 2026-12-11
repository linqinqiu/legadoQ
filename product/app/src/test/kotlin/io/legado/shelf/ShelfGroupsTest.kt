package io.legado.shelf

import io.legado.cache.BookCacheService
import io.legado.cache.CoverCache
import io.legado.data.BookshelfRepository
import io.legado.data.Database
import io.legado.data.listBookshelf
import io.legado.model.BookshelfWriteRequest
import io.legado.rules.RuleRunner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 分组三端点（建/删/移）从路由直连 DAO 改为走仓储后的回归判据。
 *
 * 这几条钉的是「DAO 语义不能被仓储的守卫改掉」的两处细节：
 *  1. `deleteGroup(0)`：DAO 返回 false（路由回 404），仓储抛 `IllegalArgumentException` —— 路由先挡 0；
 *  2. `moveBookToGroup(..., 0)`：0 与 null 一样表示「移出分组」，**不是**「分组不存在」。
 */
class ShelfGroupsTest {

    private class Fixture(val database: Database, val repository: BookshelfRepository, val directory: java.nio.file.Path) {
        fun close() {
            runCatching { database.close() }
            directory.toFile().deleteRecursively()
        }
    }

    private fun fixture(name: String): Fixture {
        val directory = Files.createTempDirectory(name)
        val database = Database(directory.resolve("legado.sqlite").toString())
        database.initialize()
        val coverCache = CoverCache(directory.resolve("covers"), { null })
        val cache = BookCacheService(database, RuleRunner(), coverCache) {}
        val repository = BookshelfRepository(database, cache, coverCache, directory.resolve("books"))
        return Fixture(database, repository, directory)
    }

    private fun addBook(f: Fixture, url: String = "https://book.example/1") =
        f.database.let {
            f.repository.addOrUpdateBook(
                BookshelfWriteRequest(
                    sourceId = "https://source.example",
                    bookUrl = url,
                    name = "探针书",
                    tocUrl = "$url/toc",
                ),
            )
        }

    @Test
    fun `建组会去空白，同名（忽略大小写）返回同一个组`() {
        val f = fixture("shelf-groups-create")
        try {
            val created = f.repository.createGroup("  科幻  ")
            assertEquals("科幻", created.name)
            val again = f.repository.createGroup("科幻")
            assertEquals(created.id, again.id)
            val caseInsensitive = f.repository.createGroup("科幻".uppercase())
            assertEquals(created.id, caseInsensitive.id)
        } finally {
            f.close()
        }
    }

    @Test
    fun `空白或超 24 字的分组名被仓储拒绝`() {
        val f = fixture("shelf-groups-invalid")
        try {
            assertThrows<IllegalArgumentException> { f.repository.createGroup("   ") }
            assertThrows<IllegalArgumentException> { f.repository.createGroup("一".repeat(25)) }
        } finally {
            f.close()
        }
    }

    @Test
    fun `删组把组内书退回未分组，删不存在的组返回 false`() {
        val f = fixture("shelf-groups-delete")
        try {
            val group = f.repository.createGroup("待删组")
            val book = addBook(f)
            f.repository.moveBookToGroup(book.sourceId, book.bookUrl, group.id)

            assertTrue(f.repository.deleteGroup(group.id))
            val after = f.database.listBookshelf().first { it.bookUrl == book.bookUrl }
            assertEquals(0L, after.groupId)
            assertFalse(f.repository.deleteGroup(group.id))
        } finally {
            f.close()
        }
    }

    @Test
    fun `groupId 为 0 表示移出分组而不是分组不存在`() {
        val f = fixture("shelf-groups-zero")
        try {
            val group = f.repository.createGroup("分组")
            val book = addBook(f)
            val moved = f.repository.moveBookToGroup(book.sourceId, book.bookUrl, group.id)
            assertEquals(group.id, moved?.groupId)

            val ungrouped = f.repository.moveBookToGroup(book.sourceId, book.bookUrl, 0L)
            assertNotNull("0 必须被当作「移出分组」并成功返回书架项", ungrouped)
            assertEquals(0L, ungrouped!!.groupId)

            assertNull("不存在的分组号仍要返回 null", f.repository.moveBookToGroup(book.sourceId, book.bookUrl, 9999L))
        } finally {
            f.close()
        }
    }

    private inline fun <reified T : Throwable> assertThrows(block: () -> Unit) {
        try {
            block()
        } catch (error: Throwable) {
            if (error is T) return
            throw AssertionError("期望 ${T::class.simpleName}，实际 ${error::class.simpleName}: ${error.message}", error)
        }
        throw AssertionError("期望抛 ${T::class.simpleName}，实际没有抛")
    }
}
