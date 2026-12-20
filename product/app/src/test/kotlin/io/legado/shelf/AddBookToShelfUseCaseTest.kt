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
import java.nio.file.Path

/**
 * 书架域第一个用例（`AddBookToShelfUseCase`）的判据。
 *
 * 盯的是「从 `ShelfRoutes` 搬到用例层时最容易搬丢」的三件事：
 * 校验口径、写书架立即返回、封面后台补。这三件一旦漂移，界面只会「加书慢一点/封面空着」，
 * 不会报错，真浏览器脚本也不一定抓得住，所以必须在纯单测里钉住。
 */
class AddBookToShelfUseCaseTest {

    private class Fixture(
        val database: Database,
        val directory: Path,
        val coverCache: CoverCache,
        val cache: BookCacheService,
        val scope: CoroutineScope,
        val useCase: AddBookToShelfUseCase,
    ) {
        fun close() {
            scope.cancel()
            cache.stop()
            runCatching { database.close() }
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * @param fetcher 非 null 时，`CoverCache.cache()` 不真的发网络，直接返回这张图。
     */
    private fun fixture(name: String, fetcher: ((String) -> Pair<String, ByteArray>)? = null): Fixture {
        val directory = Files.createTempDirectory(name)
        val database = Database(directory.resolve("legado.sqlite").toString())
        database.initialize()
        val coverCache = CoverCache(directory.resolve("covers"), { null }, fetcher)
        val cache = BookCacheService(database, RuleRunner(), coverCache) {}
        val repository = BookshelfRepository(database, cache, coverCache, directory.resolve("books"))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        return Fixture(database, directory, coverCache, cache, scope, AddBookToShelfUseCase(repository, coverCache, scope))
    }

    private fun request(
        url: String = "https://book.example/1",
        tocUrl: String = "$url/toc",
        coverUrl: String? = null,
        name: String = "探针书",
        author: String? = null,
    ) = BookshelfWriteRequest(
        sourceId = SOURCE,
        bookUrl = url,
        name = name,
        author = author,
        tocUrl = tocUrl,
        coverUrl = coverUrl,
    )

    @Test
    fun `缺必填字段返回 Invalid 且不落库`() {
        val f = fixture("shelf-add-invalid")
        try {
            val blankName = request().copy(name = " ")
            assertEquals(AddBookToShelfOutcome.Invalid, f.useCase.execute(blankName))
            assertEquals(AddBookToShelfOutcome.Invalid, f.useCase.execute(request(tocUrl = "")))
            assertTrue(
                "校验失败时不得写书架",
                f.database.listBookshelf().isEmpty(),
            )
        } finally {
            f.close()
        }
    }

    @Test
    fun `合法请求返回 Added 且能在书架查到`() {
        val f = fixture("shelf-add-ok")
        try {
            val outcome = f.useCase.execute(request())
            assertTrue(outcome is AddBookToShelfOutcome.Added)
            val item = (outcome as AddBookToShelfOutcome.Added).item
            assertEquals(SOURCE, item.sourceId)
            assertEquals("https://book.example/1", item.bookUrl)
            assertEquals(1, f.database.listBookshelf().size)
        } finally {
            f.close()
        }
    }

    @Test
    fun `缓存已有封面时立即带回，不依赖后台任务`() {
        // 命中路径用注入的 fetcher 预先写一张真图：`Cache.cache` 不发网络，但也不许走 DNS。
        val f = fixture("shelf-add-cover-hit") { "image/png" to byteArrayOf(9) }
        try {
            val cached = f.coverCache.cache("https://img.example/cover.png")
            val outcome = f.useCase.execute(request(coverUrl = "https://img.example/cover.png"))
            val item = (outcome as AddBookToShelfOutcome.Added).item
            assertEquals(cached.key, item.coverKey)
        } finally {
            f.close()
        }
    }

    @Test
    fun `写书架不阻塞：返回时封面尚未抓取，随后由后台回填`() {
        // 抓图故意放慢 300ms：如果用例在写路径上同步抓封面，这次 execute 也会跟着慢。
        val slowFetcher: (String) -> Pair<String, ByteArray> = {
            Thread.sleep(300)
            "image/png" to byteArrayOf(1, 2, 3)
        }
        val f = fixture("shelf-add-cover-async", slowFetcher)
        try {
            val started = System.nanoTime()
            val outcome = f.useCase.execute(request(coverUrl = "https://img.example/slow.png"))
            val elapsedMs = (System.nanoTime() - started) / 1_000_000
            val item = (outcome as AddBookToShelfOutcome.Added).item
            assertNull("写路径上不该同步抓封面", item.coverKey)
            assertTrue("写书架耗时 ${elapsedMs}ms，明显被封面抓取拖住了", elapsedMs < 250)

            // 后台回填是有界等待：最多 5 秒，每 50ms 查一次。
            val deadline = System.currentTimeMillis() + 5_000
            var backfilled: String? = null
            while (System.currentTimeMillis() < deadline && backfilled == null) {
                backfilled = f.database.listBookshelf()
                    .firstOrNull { it.bookUrl == "https://book.example/1" }
                    ?.coverKey
                if (backfilled == null) Thread.sleep(50)
            }
            assertNotNull("后台任务应在有界时间内把封面写回书架记录", backfilled)
            assertFalse(backfilled!!.isBlank())
        } finally {
            f.close()
        }
    }

    @Test
    fun `普通加书继续覆盖已有条目元数据`() {
        val f = fixture("shelf-add-update")
        try {
            assertTrue(
                f.useCase.execute(request(name = "原书名", author = "原作者")) is AddBookToShelfOutcome.Added,
            )

            val outcome = f.useCase.execute(
                request(
                    name = "新书名",
                    author = "新作者",
                    tocUrl = "https://book.example/1/updated-toc",
                ),
            )

            assertTrue(outcome is AddBookToShelfOutcome.Added)
            val stored = f.database.listBookshelf().single()
            assertEquals("新书名", stored.name)
            assertEquals("新作者", stored.author)
            assertEquals("https://book.example/1/updated-toc", stored.tocUrl)
        } finally {
            f.close()
        }
    }

    @Test
    fun `仅新建模式遇到已有条目时返回原项且不覆盖`() {
        val f = fixture("shelf-add-if-absent-existing")
        try {
            assertTrue(
                f.useCase.execute(request(name = "原书名", author = "原作者")) is AddBookToShelfOutcome.Added,
            )

            val outcome = f.useCase.executeIfAbsent(
                request(
                    name = "导入书名",
                    author = "导入作者",
                    tocUrl = "https://book.example/1/imported-toc",
                ),
            )

            assertTrue(outcome is AddBookToShelfOutcome.Existing)
            val existing = (outcome as AddBookToShelfOutcome.Existing).item
            val stored = f.database.listBookshelf().single()
            assertEquals("原书名", stored.name)
            assertEquals("原作者", stored.author)
            assertEquals("https://book.example/1/toc", stored.tocUrl)
            assertEquals(SOURCE, existing.sourceId)
            assertEquals("原书名", existing.name)
            assertEquals("原作者", existing.author)
            assertEquals("https://book.example/1/toc", existing.tocUrl)
        } finally {
            f.close()
        }
    }

    private companion object {
        const val SOURCE = "https://source.example"
    }
}
