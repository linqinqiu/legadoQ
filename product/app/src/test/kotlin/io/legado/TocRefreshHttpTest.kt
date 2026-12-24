package io.legado

import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.*
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation as ServerContentNegotiation
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import io.legado.data.Database
import io.legado.data.cacheBookContent
import io.legado.data.cachedContent
import io.legado.data.listBookshelf
import io.legado.data.removeBookshelf
import io.legado.data.saveBookshelf
import io.legado.data.saveSource
import io.legado.data.saveTocCache
import io.legado.data.getBookshelfItem
import io.legado.data.getTocCache
import io.legado.data.switchBookshelf
import io.legado.cache.BookCacheService
import io.legado.cache.CoverCache
import io.legado.http.bookContentRoutes
import io.legado.model.BookRequest
import io.legado.model.BookshelfWriteRequest
import io.legado.model.CachedBookRequest
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.rules.RuleRunner
import io.legado.source.SourceCodec
import io.legado.localbook.LocalBookParser
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.Closeable
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class TocRefreshHttpTest {
    @Test
    fun `force 刷新回传新目录地址并只更新已有书架指针`() = Fixture().use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val cached = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl)))
            }
            assertEquals(HttpStatusCode.OK, cached.status)
            assertTrue("普通请求必须继续返回章节数组", Json.parseToJsonElement(cached.bodyAsText()) is kotlinx.serialization.json.JsonArray)

            val before = f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.OK, response.status)
            val body = Json.parseToJsonElement(response.bodyAsText()).jsonObject
            assertEquals(f.newTocUrl, body.getValue("tocUrl").jsonPrimitive.content)
            val chapters = Json.decodeFromString<List<Chapter>>(body.getValue("chapters").toString())
            assertEquals(listOf("新第一章"), chapters.map { it.title })
            assertEquals(f.newTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.tocUrl)
            assertEquals(before.lastReadAt, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.lastReadAt)
            assertEquals(chapters, f.db.getTocCache(f.sourceId, f.newTocUrl))
            assertEquals(chapters, f.db.getTocCache(f.sourceId, f.bookUrl))
            assertNull(f.db.getTocCache(f.sourceId, f.oldTocUrl))
        }
    }

    @Test
    fun `普通冷请求回源后仍返回数组并缓存书页与目录地址`() = Fixture(seedCache = false).use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.OK, response.status)
            val chapters = Json.decodeFromString<List<Chapter>>(response.bodyAsText())
            assertEquals(listOf("新第一章"), chapters.map { it.title })
            assertEquals(chapters, f.db.getTocCache(f.sourceId, f.bookUrl))
            assertEquals(chapters, f.db.getTocCache(f.sourceId, f.newTocUrl))
        }
    }

    @Test
    fun `force 空目录返回502且不回落旧正文缓存`() = Fixture(tocJson = """{"data":[]}""").use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.BadGateway, response.status)
            assertTrue(response.bodyAsText().contains("空目录"))
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.oldTocUrl))
            assertEquals(f.oldTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.tocUrl)
        }
    }

    @Test
    fun `force 上游异常返回502且不回落旧正文缓存`() = Fixture(failToc = true).use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.BadGateway, response.status)
            assertTrue(!response.bodyAsText().contains("缓存旧章"))
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.oldTocUrl))
            assertEquals(f.oldTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.tocUrl)
        }
    }

    @Test
    fun `force 写入失败回滚旧缓存与书架指针`() = Fixture().use { f ->
        f.db.transaction { db ->
            db.createStatement().use { statement ->
                statement.executeUpdate("""create trigger reject_toc_refresh before update of toc_url on book_shelf
                    begin select raise(abort, 'synthetic shelf failure'); end""")
            }
        }
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.BadGateway, response.status)
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.oldTocUrl))
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.bookUrl))
            assertEquals(f.oldTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.tocUrl)
            assertNull(f.db.getTocCache(f.sourceId, f.newTocUrl))
        }
    }

    @Test
    fun `force 超时返回502且保留旧目录`() = Fixture(fetchDelayMs = 5_000).use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.BadGateway, response.status)
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.oldTocUrl))
            assertEquals(f.oldChapters, f.db.getTocCache(f.sourceId, f.bookUrl))
            assertEquals(f.oldTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)!!.tocUrl)
            assertNull(f.db.getTocCache(f.sourceId, f.newTocUrl))
        }
    }

    @Test
    fun `force 刷新未加架书籍不插入书架记录`() = Fixture(addToShelf = false).use { f ->
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.OK, response.status)
            assertNull(f.db.getBookshelfItem(f.sourceId, f.bookUrl))
            assertEquals(1, f.db.getTocCache(f.sourceId, f.newTocUrl)?.size)
        }
    }

    @Test
    fun `force 刷新不误删同前缀其他书籍的目录缓存`() = Fixture().use { f ->
        val siblingBookUrl = "${f.bookUrl}0"
        val siblingTocUrl = "${f.bookUrl}0/toc"
        val siblingChapters = listOf(Chapter(0, "另一本书", "$f.sourceId/chapter/sibling"))
        f.db.saveTocCache(f.sourceId, siblingBookUrl, siblingChapters)
        f.db.saveTocCache(f.sourceId, siblingTocUrl, siblingChapters)
        testApplication {
            application {
                install(ServerContentNegotiation) { json() }
                routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
            }
            val client = createClient { install(ContentNegotiation) { json() } }
            val response = client.post("/api/books/chapters") {
                contentType(ContentType.Application.Json)
                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
            }
            assertEquals(response.bodyAsText(), HttpStatusCode.OK, response.status)
            assertEquals(siblingChapters, f.db.getTocCache(f.sourceId, siblingBookUrl))
            assertEquals(siblingChapters, f.db.getTocCache(f.sourceId, siblingTocUrl))
        }
    }

    @Test
    fun `本地书 force 刷新返回502且不回落正文缓存`() {
        val directory = Files.createTempDirectory("legado-local-toc-refresh-")
        val db = Database(directory.resolve("test.sqlite").toString()).also { it.initialize() }
        try {
            val bookUrl = "local://toc-refresh"
            db.cacheBookContent(LocalBookParser.LOC_BOOK_SOURCE_ID, bookUrl, "$bookUrl/chapter/1", ChapterContent("缓存旧章", "旧正文"))
            testApplication {
                application {
                    install(ServerContentNegotiation) { json() }
                    routing { route("/api") { bookContentRoutes(db, RuleRunner { error("本地书不应回源") }) } }
                }
                val client = createClient { install(ContentNegotiation) { json() } }
                val response = client.post("/api/books/chapters") {
                    contentType(ContentType.Application.Json)
                    setBody(Json.encodeToString(BookRequest(LocalBookParser.LOC_BOOK_SOURCE_ID, bookUrl, force = true)))
                }
                assertEquals(response.bodyAsText(), HttpStatusCode.BadGateway, response.status)
                assertTrue(response.bodyAsText().contains("本地书籍"))
            }
        } finally {
            db.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `并发 force 刷新按书互斥，前一次完成前后一次不抓取`() {
        val firstStarted = CountDownLatch(1)
        val releaseFirst = CountDownLatch(1)
        Fixture(pauseFirstBookFetch = firstStarted, resumeFirstBookFetch = releaseFirst).use { f ->
            testApplication {
                application {
                    install(ServerContentNegotiation) { json() }
                    routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
                }
                val client = createClient { install(ContentNegotiation) { json() } }
                coroutineScope {
                    val first = async {
                        client.post("/api/books/chapters") {
                            contentType(ContentType.Application.Json)
                            setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
                        }
                    }
                    withTimeout(10_000) {
                        while (firstStarted.count > 0) delay(10)
                    }
                    val second = async {
                        client.post("/api/books/chapters") {
                            contentType(ContentType.Application.Json)
                            setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
                        }
                    }
                    delay(300)
                    assertFalse("第二次刷新必须等待第一次释放目录锁", second.isCompleted)
                    assertEquals("等待锁期间不能发起第二次详情抓取", 1, f.bookFetchCalls.get())

                    releaseFirst.countDown()
                    val firstResponse = first.await()
                    val secondResponse = second.await()
                    assertEquals(firstResponse.bodyAsText(), HttpStatusCode.OK, firstResponse.status)
                    assertEquals(secondResponse.bodyAsText(), HttpStatusCode.OK, secondResponse.status)
                    assertEquals("新第一章", f.db.getTocCache(f.sourceId, f.bookUrl)?.single()?.title)
                    assertEquals(f.newTocUrl, f.db.getBookshelfItem(f.sourceId, f.bookUrl)?.tocUrl)
                }
            }
        }
    }

    @Test
    fun `force 抓取期间删书返回409且不复活旧目录`() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        Fixture(pauseFirstBookFetch = started, resumeFirstBookFetch = release).use { f ->
            testApplication {
                application {
                    install(ServerContentNegotiation) { json() }
                    routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
                }
                val client = createClient { install(ContentNegotiation) { json() } }
                coroutineScope {
                    val pending = async {
                        client.post("/api/books/chapters") {
                            contentType(ContentType.Application.Json)
                            setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
                        }
                    }
                    withTimeout(10_000) {
                        while (started.count > 0) delay(10)
                    }
                    f.db.removeBookshelf(f.sourceId, f.bookUrl)
                    release.countDown()

                    val response = pending.await()
                    assertEquals(response.bodyAsText(), HttpStatusCode.Conflict, response.status)
                    assertTrue(response.bodyAsText().contains("toc_refresh_conflict"))
                    assertNull(f.db.getBookshelfItem(f.sourceId, f.bookUrl))
                    assertNull(f.db.getTocCache(f.sourceId, f.bookUrl))
                    assertNull(f.db.getTocCache(f.sourceId, f.newTocUrl))
                }
            }
        }
    }

    @Test
    fun `force 抓取期间换源返回409且旧源目录不写入新记录`() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        Fixture(pauseFirstBookFetch = started, resumeFirstBookFetch = release).use { f ->
            val targetSourceId = "https://switch-target.example"
            val targetBookUrl = "$targetSourceId/book/1"
            val targetTocUrl = "$targetSourceId/toc/1"
            testApplication {
                application {
                    install(ServerContentNegotiation) { json() }
                    routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
                }
                val client = createClient { install(ContentNegotiation) { json() } }
                coroutineScope {
                    val pending = async {
                        client.post("/api/books/chapters") {
                            contentType(ContentType.Application.Json)
                            setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
                        }
                    }
                    withTimeout(10_000) {
                        while (started.count > 0) delay(10)
                    }
                    f.db.switchBookshelf(
                        f.sourceId,
                        f.bookUrl,
                        BookshelfWriteRequest(targetSourceId, targetBookUrl, "换源后的书", tocUrl = targetTocUrl),
                        null,
                    )
                    release.countDown()

                    val response = pending.await()
                    assertEquals(response.bodyAsText(), HttpStatusCode.Conflict, response.status)
                    assertNull(f.db.getBookshelfItem(f.sourceId, f.bookUrl))
                    assertEquals(targetBookUrl, f.db.getBookshelfItem(targetSourceId, targetBookUrl)?.bookUrl)
                    assertNull(f.db.getTocCache(f.sourceId, f.newTocUrl))
                    assertNull(f.db.getTocCache(targetSourceId, targetBookUrl))
                }
            }
        }
    }

    @Test
    fun `后台目录缓存等待手动刷新并按最新目录地址抓取`() {
        val forceStarted = CountDownLatch(1)
        val releaseForce = CountDownLatch(1)
        Fixture(pauseFirstBookFetch = forceStarted, resumeFirstBookFetch = releaseForce).use { f ->
            val service = BookCacheService(
                f.db,
                f.runner,
                CoverCache(Files.createTempDirectory("legado-toc-refresh-cover")),
                {},
            )
            try {
                testApplication {
                    application {
                        install(ServerContentNegotiation) { json() }
                        routing { route("/api") { bookContentRoutes(f.db, f.runner) } }
                    }
                    val client = createClient { install(ContentNegotiation) { json() } }
                    coroutineScope {
                        val forced = async {
                            client.post("/api/books/chapters") {
                                contentType(ContentType.Application.Json)
                                setBody(Json.encodeToString(BookRequest(f.sourceId, f.bookUrl, force = true)))
                            }
                        }
                        withTimeout(10_000) {
                            while (forceStarted.count > 0) delay(10)
                        }
                        service.enqueue(CachedBookRequest(f.sourceId, f.bookUrl, f.oldTocUrl))
                        delay(300)
                        assertTrue("手动刷新持锁期间后台任务不能读旧目录", f.tocFetchUrls.isEmpty())

                        releaseForce.countDown()
                        val forcedResponse = forced.await()
                        assertEquals(forcedResponse.bodyAsText(), HttpStatusCode.OK, forcedResponse.status)
                        withTimeout(10_000) {
                            while (f.db.listBookshelf().single().cacheState != "ready") delay(20)
                        }

                        assertEquals(setOf(f.newTocUrl), f.tocFetchUrls)
                        val chapters = f.db.getTocCache(f.sourceId, f.bookUrl)!!
                        assertEquals(listOf("新第一章"), chapters.map { it.title })
                        assertEquals(
                            "新正文",
                            f.db.cachedContent(f.sourceId, f.bookUrl, chapters.single().url)?.content,
                        )
                    }
                }
            } finally {
                service.stop()
            }
        }
    }

    private class Fixture(
        private val tocJson: String = """{"data":[{"title":"新第一章","url":"/chapter/new-1"}]}""",
        private val failToc: Boolean = false,
        private val addToShelf: Boolean = true,
        private val fetchDelayMs: Long = 0,
        private val seedCache: Boolean = true,
        private val pauseFirstBookFetch: CountDownLatch? = null,
        private val resumeFirstBookFetch: CountDownLatch? = null,
    ) : Closeable {
        private val directory: Path = Files.createTempDirectory("legado-toc-refresh-")
        val db = Database(directory.resolve("test.sqlite").toString())
        val sourceId = "https://toc-refresh.example"
        val bookUrl = "$sourceId/book/1"
        val oldTocUrl = "$sourceId/toc/old"
        val newTocUrl = "$sourceId/toc/new"
        val oldChapters = listOf(Chapter(0, "旧第一章", "$sourceId/chapter/old-1"))
        private val fetchFinished = CountDownLatch(1)
        val bookFetchCalls = AtomicInteger()
        val tocFetchUrls: MutableSet<String> = ConcurrentHashMap.newKeySet()
        val runner: RuleRunner

        init {
            db.initialize()
            db.saveSource(SourceCodec.parse("""{
                "bookSourceUrl":"$sourceId",
                "bookSourceName":"目录刷新测试源",
                "ruleBookInfo":{"init":"$.data","name":"$.title","tocUrl":"$.toc"},
                "ruleToc":{"chapterList":"$.data","chapterName":"$.title","chapterUrl":"$.url","preUpdateJs":"throw new Error('preUpdateJs must not run')"},
                "ruleContent":{"content":"$.content"}
            }"""), null)
            if (addToShelf) {
                db.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "测试书", tocUrl = oldTocUrl), null)
            }
            if (seedCache) {
                db.saveTocCache(sourceId, oldTocUrl, oldChapters)
                db.saveTocCache(sourceId, bookUrl, oldChapters)
            }
            db.cacheBookContent(sourceId, bookUrl, oldChapters.single().url, ChapterContent("缓存旧章", "旧正文"))
            runner = RuleRunner { url ->
                try {
                    if (fetchDelayMs > 0) Thread.sleep(fetchDelayMs)
                    when (url) {
                        bookUrl -> {
                            val fetchCall = bookFetchCalls.incrementAndGet()
                            if (fetchCall == 1 && (pauseFirstBookFetch != null || resumeFirstBookFetch != null)) {
                                pauseFirstBookFetch?.countDown()
                                check(resumeFirstBookFetch?.await(5, TimeUnit.SECONDS) == true)
                            }
                            """{"data":{"title":"测试书","toc":"/toc/new"}}"""
                        }
                        newTocUrl -> {
                            tocFetchUrls.add(url)
                            if (failToc) error("目录上游不可用") else tocJson
                        }
                        oldTocUrl -> {
                            tocFetchUrls.add(url)
                            """{"data":[{"title":"旧第一章","url":"/chapter/old-1"}]}"""
                        }
                        else if url.endsWith("/chapter/new-1") -> """{"content":"新正文"}"""
                        else -> error("unexpected URL: $url")
                    }
                } finally {
                    fetchFinished.countDown()
                }
            }
        }

        override fun close() {
            fetchFinished.await(6, TimeUnit.SECONDS)
            db.close()
            directory.toFile().deleteRecursively()
        }
    }
}
