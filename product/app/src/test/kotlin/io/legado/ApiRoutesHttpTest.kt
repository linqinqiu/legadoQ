package io.legado

import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.plugins.cookies.*
import io.ktor.client.plugins.websocket.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.testing.*
import io.ktor.websocket.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import io.legado.cache.CoverCache
import io.legado.model.AboutInfo
import io.legado.model.ApiError
import io.legado.model.BatchSourceRequest
import io.legado.model.BatchSourceResponse
import io.legado.model.BookRequest
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfSourceSwitchRequest
import io.legado.model.BookshelfStatusRequest
import io.legado.model.BookshelfWriteRequest
import io.legado.model.SourceSwitchResponse
import io.legado.model.ContentRequest
import io.legado.model.CachedChaptersResponse
import io.legado.model.CachedChapterTextsResponse
import io.legado.data.Database
import io.legado.data.cacheBookContent
import io.legado.data.saveBookshelf
import io.legado.data.saveTocCache
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReviewsRequest
import io.legado.model.GlobalCookieListResponse
import io.legado.model.ImportRequest
import io.legado.model.ImportResponse
import io.legado.model.ReadingProgress
import io.legado.model.ProgressConflict
import io.legado.model.SearchRequest
import io.legado.model.SourceHealthCheckRequest
import io.legado.model.SourceHealthCheckResponse
import io.legado.model.SourceRecord
import io.legado.model.SourceSubscription
import io.legado.model.SourceSummary
import io.legado.model.SourceValidateRequest
import io.legado.model.SourceWriteRequest
import io.legado.model.SubscriptionWriteRequest
import io.legado.model.ValidateResponse

class ApiRoutesHttpTest {


    @Test
    fun `healthz endpoint returns ok status`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-health", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
            }

            val resp = client.get("/healthz")
            assertEquals(HttpStatusCode.OK, resp.status)
            assertTrue(resp.bodyAsText().contains("ok"))
            // 内部构建号与对外版本一起报：版本号相同但包是旧的时，只靠 version 分不出来。
            // 读不到 meta/build-info.properties 时 BuildInfo 会回落 "0"，两边仍然一致。
            val health = client.get("/healthz").body<io.legado.model.HealthStatus>()
            assertEquals(BuildInfo.buildNumber, health.build)
            assertTrue("build 应为非负整数，实际 ${health.build}", health.build.matches(Regex("\\d+")))

            val about = client.get("/api/about").body<AboutInfo>()
            assertEquals(BuildInfo.version, about.version)
            assertEquals(BuildInfo.buildNumber, about.build)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `source management endpoints full crud, validate, export and import`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-sources", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }

            // 1. 服务不设身份（绑定地址是唯一的门）：不带任何凭据的读请求就是 200 公开读，
            //    这里原按"将要做认证层"写成期望 401 —— 认证层从未实现，401 在服务端根本不存在。
            val publicResp = client.get("/api/sources")
            assertEquals(HttpStatusCode.OK, publicResp.status)
            assertEquals(0, publicResp.body<List<SourceSummary>>().size)


            // 2. Import valid sources
            val sampleSource1 = """{"bookSourceUrl":"https://source1.com","bookSourceName":"测试源1","searchUrl":"/search?k={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"}}"""
            val sampleSource2 = """{"bookSourceUrl":"https://source2.com","bookSourceName":"测试源2","searchUrl":"/search?k={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"},"ruleToc":{"preUpdateJs":"java.refreshTocUrl()"}}"""

            val importResp = client.post("/api/sources/import") {
                contentType(ContentType.Application.Json)
                setBody(ImportRequest(listOf(sampleSource1, sampleSource2)))
            }
            assertEquals(HttpStatusCode.OK, importResp.status)
            val importResult = importResp.body<ImportResponse>()
            assertEquals(2, importResult.imported)
            assertTrue(importResult.warnings.any { it.contains("测试源2") && it.contains("preUpdateJs") })

            // 3. List sources
            val listResp = client.get("/api/sources")
            assertEquals(HttpStatusCode.OK, listResp.status)
            val sources = listResp.body<List<SourceSummary>>()
            assertEquals(2, sources.size)

            // 4. Filter sources with query parameter
            val queryResp = client.get("/api/sources?q=测试源1")
            assertEquals(HttpStatusCode.OK, queryResp.status)
            val querySources = queryResp.body<List<SourceSummary>>()
            assertEquals(1, querySources.size)
            assertEquals("测试源1", querySources[0].name)

            // 5. Get source by ID
            val getResp = client.get("/api/sources/https%3A%2F%2Fsource1.com")
            assertEquals(HttpStatusCode.OK, getResp.status)
            val sourceRecord = getResp.body<SourceRecord>()
            assertEquals("https://source1.com", sourceRecord.id)

            // Get non-existent source by ID -> 404
            val notFoundResp = client.get("/api/sources/https%3A%2F%2Fnonexistent.com")
            assertEquals(HttpStatusCode.NotFound, notFoundResp.status)

            // 6. Validate source
            val validateResp = client.post("/api/sources/https%3A%2F%2Fsource1.com/validate") {
            }
            assertEquals(HttpStatusCode.OK, validateResp.status)
            val validateResult = validateResp.body<ValidateResponse>()
            assertTrue(validateResult.valid)

            // 6b. 带草稿时校验未保存内容：编辑器里写坏的结构必须当场暴露，不能去看库里的旧副本
            val draftResp = client.post("/api/sources/https%3A%2F%2Fsource1.com/validate") {
                contentType(ContentType.Application.Json)
                setBody(SourceValidateRequest("""{"bookSourceName":"缺少地址的草稿"}"""))
            }
            assertEquals(HttpStatusCode.OK, draftResp.status)
            assertEquals(false, draftResp.body<ValidateResponse>().valid)

            // 7. Update source (PUT)
            val updatedJson = """{"bookSourceUrl":"https://source1.com","bookSourceName":"更新后的源1","searchUrl":"/s?k={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"}}"""
            val putResp = client.put("/api/sources/https%3A%2F%2Fsource1.com") {
                contentType(ContentType.Application.Json)
                setBody(SourceWriteRequest(updatedJson, sourceRecord.version))
            }
            assertEquals(HttpStatusCode.OK, putResp.status)

            // Update with conflicting version -> 409
            val conflictResp = client.put("/api/sources/https%3A%2F%2Fsource1.com") {
                contentType(ContentType.Application.Json)
                setBody(SourceWriteRequest(updatedJson, 999))
            }
            assertEquals(HttpStatusCode.Conflict, conflictResp.status)

            // 8. Export sources
            val exportResp = client.get("/api/sources/export")
            assertEquals(HttpStatusCode.OK, exportResp.status)
            assertTrue(exportResp.bodyAsText().contains("https://source1.com"))

            val exportSingleResp = client.get("/api/sources/export?id=https%3A%2F%2Fsource1.com")
            assertEquals(HttpStatusCode.OK, exportSingleResp.status)
            assertTrue(exportSingleResp.bodyAsText().contains("更新后的源1"))

            // 9. Delete source
            val deleteResp = client.delete("/api/sources/https%3A%2F%2Fsource2.com") {
            }
            assertEquals(HttpStatusCode.NoContent, deleteResp.status)

            // Delete already deleted source -> 404
            val deleteAgainResp = client.delete("/api/sources/https%3A%2F%2Fsource2.com") {
            }
            assertEquals(HttpStatusCode.NotFound, deleteAgainResp.status)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `bookshelf crud, reading progress, status and source switch routes`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-shelf", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            // The successful switch below must have a real target TOC, not an empty one.
            Database(dbPath).apply {
                initialize()
                saveTocCache(
                    "https://newsrc.com",
                    "https://newsrc.com/toc/1",
                    (0..4).map { index -> Chapter(index, "第${index + 1}章", "https://newsrc.com/c/${index + 1}") },
                )
                close()
            }
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            // 1. Initial bookshelf empty
            val initialShelfResp = client.get("/api/bookshelf")
            assertEquals(HttpStatusCode.OK, initialShelfResp.status)
            assertEquals(0, initialShelfResp.body<List<BookshelfItem>>().size)

            // 2. Add book to bookshelf
            val addShelfResp = client.post("/api/bookshelf") {
                contentType(ContentType.Application.Json)
                setBody(
                    BookshelfWriteRequest(
                        sourceId = "https://src.com",
                        bookUrl = "https://src.com/book/1",
                        name = "修仙奇传",
                        author = "仙人",
                        tocUrl = "https://src.com/toc/1",
                    )
                )
            }
            assertEquals(HttpStatusCode.OK, addShelfResp.status)
            val addedItem = addShelfResp.body<BookshelfItem>()
            assertEquals("修仙奇传", addedItem.name)

            // 3. Update reading progress
            val saveProgressResp = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                setBody(
                    ReadingProgress(
                        sourceId = "https://src.com",
                        bookUrl = "https://src.com/book/1",
                        chapterUrl = "https://src.com/c/5",
                        chapterIndex = 4,
                        scrollPosition = 0.5,
                    )
                )
            }
            assertEquals(HttpStatusCode.OK, saveProgressResp.status)

            // 4. Get reading progress
            val getProgressResp = client.get("/api/reading-progress?sourceId=https%3A%2F%2Fsrc.com&bookUrl=https%3A%2F%2Fsrc.com%2Fbook%2F1")
            assertEquals(HttpStatusCode.OK, getProgressResp.status)
            val loadedProgress = getProgressResp.body<ReadingProgress>()
            assertEquals(4, loadedProgress.chapterIndex)
            assertEquals(0.5, loadedProgress.scrollPosition, 0.001)

            // Get progress for non-existent book -> 204 NoContent
            val nonExistentProgress = client.get("/api/reading-progress?sourceId=https%3A%2F%2Fsrc.com&bookUrl=https%3A%2F%2Fnone.com")
            assertEquals(HttpStatusCode.NoContent, nonExistentProgress.status)

            // 5. Update completed status
            val setCompletedResp = client.put("/api/bookshelf/status") {
                contentType(ContentType.Application.Json)
                setBody(BookshelfStatusRequest("https://src.com", "https://src.com/book/1", completed = true))
            }
            assertEquals(HttpStatusCode.OK, setCompletedResp.status)
            assertTrue(setCompletedResp.body<BookshelfItem>().completed)

            // 5b. An empty target TOC is a recoverable 409, and the old progress survives.
            val emptyTargetResp = client.post("/api/bookshelf/switch-source") {
                contentType(ContentType.Application.Json)
                setBody(
                    BookshelfSourceSwitchRequest(
                        oldSourceId = "https://src.com",
                        oldBookUrl = "https://src.com/book/1",
                        book = BookshelfWriteRequest(
                            sourceId = "https://empty.com",
                            bookUrl = "https://empty.com/book/1",
                            name = "修仙奇传",
                            author = "仙人",
                            tocUrl = "https://empty.com/toc/1",
                        )
                    )
                )
            }
            assertEquals(HttpStatusCode.Conflict, emptyTargetResp.status)
            assertEquals("switch_toc_empty", emptyTargetResp.body<ApiError>().code)
            val progressAfterConflict = client.get("/api/reading-progress?sourceId=https%3A%2F%2Fsrc.com&bookUrl=https%3A%2F%2Fsrc.com%2Fbook%2F1")
            assertEquals(HttpStatusCode.OK, progressAfterConflict.status)
            assertEquals(4, progressAfterConflict.body<ReadingProgress>().chapterIndex)

            // 6. Switch source
            val switchResp = client.post("/api/bookshelf/switch-source") {
                contentType(ContentType.Application.Json)
                setBody(
                    BookshelfSourceSwitchRequest(
                        oldSourceId = "https://src.com",
                        oldBookUrl = "https://src.com/book/1",
                        book = BookshelfWriteRequest(
                            sourceId = "https://newsrc.com",
                            bookUrl = "https://newsrc.com/book/1",
                            name = "修仙奇传",
                            author = "仙人",
                            tocUrl = "https://newsrc.com/toc/1",
                        )
                    )
                )
            }
            assertEquals(HttpStatusCode.OK, switchResp.status)
            // 契约：换源现在回迁移说明（item/mapping/notes/archive），不再是裸书架行。
            val switched = switchResp.body<SourceSwitchResponse>()
            val switchedItem = switched.item
            assertEquals("https://newsrc.com", switchedItem.sourceId)

            // 7. Bookshelf cache endpoints
            val queueCacheResp = client.post("/api/bookshelf/cache") {
                contentType(ContentType.Application.Json)
                setBody(BookRequest("https://newsrc.com", "https://newsrc.com/book/1"))
            }
            assertEquals(HttpStatusCode.Accepted, queueCacheResp.status)

            val cancelCacheResp = client.delete("/api/bookshelf/cache?sourceId=https%3A%2F%2Fnewsrc.com&bookUrl=https%3A%2F%2Fnewsrc.com%2Fbook%2F1") {
            }
            assertEquals(HttpStatusCode.NoContent, cancelCacheResp.status)

            // 8. Delete book from bookshelf
            val deleteShelfResp = client.delete("/api/bookshelf?sourceId=https%3A%2F%2Fnewsrc.com&bookUrl=https%3A%2F%2Fnewsrc.com%2Fbook%2F1") {
            }
            assertEquals(HttpStatusCode.NoContent, deleteShelfResp.status)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }


    @Test
    fun `bookshelf export returns attachment, txt and validation errors`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-book-export", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        // 先把书、目录和两章正文写进库，再起服务 —— 导出走的是同一份 SQLite。
        Database(dbPath).use { seed ->
            seed.initialize()
            val sourceId = "https://src.com"
            val bookUrl = "https://src.com/book/1"
            seed.saveTocCache(sourceId, "https://src.com/toc", listOf(
                Chapter(1, "第一章", "https://src.com/1"),
                Chapter(2, "第二章", "https://src.com/2"),
            ))
            seed.cacheBookContent(sourceId, bookUrl, "https://src.com/1", ChapterContent(content = "第一章正文"), 1)
            seed.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "导出书", null, "https://src.com/toc"), null)
        }
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }
            // 1. 缺参数是 400，不是 500 或空文件。
            val missing = client.get("/api/bookshelf/export")
            assertEquals(HttpStatusCode.BadRequest, missing.status)
            assertTrue(missing.bodyAsText().contains("invalid_bookshelf"))

            // 2. 书在架上但一章正文都没有 → 409，并在响应里说清楚原因。
            val source = "https%3A%2F%2Fsrc.com"
            val book = "https%3A%2F%2Fsrc.com%2Fbook%2F1"
            val empty = client.get("/api/bookshelf/export?format=epub&sourceId=$source&bookUrl=https%3A%2F%2Fsrc.com%2Fbook%2Fmissing")
            assertEquals(HttpStatusCode.Conflict, empty.status)
            assertTrue(empty.bodyAsText().contains("no_cached_chapters"))

            // 3. 有缓存 → 200 + 附件头 + epub 字节。
            val epub = client.get("/api/bookshelf/export?format=epub&sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.OK, epub.status)
            assertEquals(ContentType.parse("application/epub+zip"), epub.contentType()?.withoutParameters())
            assertTrue(epub.headers[HttpHeaders.ContentDisposition]!!.contains("attachment"))
            assertTrue(epub.headers[HttpHeaders.ContentDisposition]!!.contains("filename*=UTF-8''"))
            assertTrue(epub.bodyAsBytes().size > 200)

            // 4. format=txt 走文本分支，正文按目录顺序只包含已缓存那一章。
            val txt = client.get("/api/bookshelf/export?format=txt&sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.OK, txt.status)
            assertEquals("text/plain; charset=utf-8", txt.headers[HttpHeaders.ContentType]!!.lowercase())
            assertTrue(txt.bodyAsText().contains("第一章正文"))
            assertFalse(txt.bodyAsText().contains("第二章正文"))

            // 5. 笔记导出：缺参 400、无笔记 409，写一条划线后能导成 Markdown 附件。
            val invalidNote = client.get("/api/notes/export")
            assertEquals(HttpStatusCode.BadRequest, invalidNote.status)
            assertTrue(invalidNote.bodyAsText().contains("invalid_note"))
            val noNotes = client.get("/api/notes/export?sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.Conflict, noNotes.status)
            assertTrue(noNotes.bodyAsText().contains("no_notes"))
            val writeNote = client.post("/api/notes") {
                contentType(ContentType.Application.Json)
                setBody(
                    """{"sourceId":"https://src.com","bookUrl":"https://src.com/book/1","bookName":"第一章","chapterUrl":"https://src.com/c1","chapterIndex":0,"startOffset":0,"endOffset":4,"excerpt":"第一章正文","note":"记一笔"}""",
                )
            }
            assertEquals(HttpStatusCode.OK, writeNote.status)
            val markdown = client.get("/api/notes/export?sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.OK, markdown.status)
            assertTrue(markdown.headers[HttpHeaders.ContentDisposition]!!.contains("%E7%AC%94%E8%AE%B0.md"))
            assertTrue(markdown.bodyAsText().contains("记一笔"))
            assertTrue(markdown.bodyAsText().contains("第一章正文"))
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `cached chapters routes report tocKnown and validate export params`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-cache-health", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }
            val source = "https%3A%2F%2Fsrc.com"
            val book = "https%3A%2F%2Fsrc.com%2Fbook%2F1"

            // 1. 未知书籍不是「没有旧缓存」：列表必须显式说 tocKnown=false，别让界面上报「干净」。
            val listResp = client.get("/api/bookshelf/cached-chapters?sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.OK, listResp.status)
            val info = listResp.body<CachedChaptersResponse>()
            assertFalse("拿不到目录时不能假装目录是空的", info.tocKnown)
            assertEquals(0, info.orphanChapters.size)
            assertEquals(0, info.cachedCount)

            // 2. 缺参数要 400，不能返回一份空快照让前端以为成功。
            val missing = client.get("/api/bookshelf/cached-chapters/export")
            assertEquals(HttpStatusCode.BadRequest, missing.status)
            assertTrue(missing.bodyAsText().contains("invalid_bookshelf"))

            // 3. 未知书籍导出：200 + tocKnown=false + 空列表（接口契约的默认值）。
            val exportResp = client.get("/api/bookshelf/cached-chapters/export?sourceId=$source&bookUrl=$book")
            assertEquals(HttpStatusCode.OK, exportResp.status)
            val texts = exportResp.body<CachedChapterTextsResponse>()
            assertFalse(texts.tocKnown)
            assertTrue(texts.chapters.isEmpty())
            assertFalse(texts.truncated)

            // 4. limit 越界由路由夹住（1..200），不报错。
            val clamped = client.get("/api/bookshelf/cached-chapters/export?sourceId=$source&bookUrl=$book&limit=0")
            assertEquals(HttpStatusCode.OK, clamped.status)
            assertTrue(clamped.body<CachedChapterTextsResponse>().chapters.isEmpty())
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `subscriptions crud and update endpoints`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-subs", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            // 1. Initial list empty
            val listResp = client.get("/api/subscriptions")
            assertEquals(HttpStatusCode.OK, listResp.status)
            assertEquals(0, listResp.body<List<SourceSubscription>>().size)

            // 2. Add subscription with invalid URL -> 400
            val invalidAddResp = client.post("/api/subscriptions") {
                contentType(ContentType.Application.Json)
                setBody(SubscriptionWriteRequest("not-a-valid-url", enabled = true))
            }
            assertEquals(HttpStatusCode.BadRequest, invalidAddResp.status)

            // 3. Add subscription with valid URL; only validate/store it, never fetch.
            // A public IP literal keeps this CRUD test independent of the machine's DNS.
            val validAddResp = client.post("/api/subscriptions") {
                contentType(ContentType.Application.Json)
                setBody(SubscriptionWriteRequest("https://8.8.8.8/sources.json", enabled = true))
            }
            assertEquals(HttpStatusCode.OK, validAddResp.status)
            val sub = validAddResp.body<SourceSubscription>()
            assertEquals("https://8.8.8.8/sources.json", sub.url)

            // 4. Delete subscription
            val deleteSubResp = client.delete("/api/subscriptions/${sub.id}") {
            }
            assertEquals(HttpStatusCode.NoContent, deleteSubResp.status)

            // Delete non-existent subscription -> 404
            val deleteNonExistent = client.delete("/api/subscriptions/99999") {
            }
            assertEquals(HttpStatusCode.NotFound, deleteNonExistent.status)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `search, debug, book details, chapters and content routes`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-books", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            // 1. Search with blank keyword -> 400
            val blankSearchResp = client.post("/api/search") {
                contentType(ContentType.Application.Json)
                setBody(SearchRequest(keyword = "   "))
            }
            assertEquals(HttpStatusCode.BadRequest, blankSearchResp.status)

            // 2. Import a test source
            val sourceJson = """{
                "bookSourceUrl":"https://testbook.com",
                "bookSourceName":"书籍测试源",
                "searchUrl":"/search?k={{key}}",
                "ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"},
                "ruleBookInfo":{"name":"$.title","tocUrl":"/toc/1"},
                "ruleToc":{"chapterList":"$.chapters","chapterName":"$.title","chapterUrl":"$.url"},
                "ruleContent":{"content":"$.content"}
            }"""
            client.post("/api/sources/import") {
                contentType(ContentType.Application.Json)
                setBody(ImportRequest(listOf(sourceJson)))
            }

            // 3. Debug SSE endpoint
            val debugResp = client.get("/api/sources/https%3A%2F%2Ftestbook.com/debug?keyword=测试")
            assertEquals(HttpStatusCode.OK, debugResp.status)
            assertTrue(debugResp.bodyAsText().contains("event:"))

            // Debug non-existent source -> 404
            val debugNotFound = client.get("/api/sources/https%3A%2F%2Fnone.com/debug")
            assertEquals(HttpStatusCode.NotFound, debugNotFound.status)

            // 4. Books content endpoint validations
            val invalidContentResp = client.post("/api/books/content") {
                contentType(ContentType.Application.Json)
                setBody(ContentRequest(sourceId = "", chapterUrl = ""))
            }
            assertEquals(HttpStatusCode.BadRequest, invalidContentResp.status)

            val notFoundContentResp = client.post("/api/books/content") {
                contentType(ContentType.Application.Json)
                setBody(ContentRequest(sourceId = "https://nonexistent.com", chapterUrl = "https://nonexistent.com/c1"))
            }
            assertEquals(HttpStatusCode.NotFound, notFoundContentResp.status)

            // 4b. 段评只读路由（S0/C-03）：空参 400、书源不存在 404。
            // 200 解析路径由 ChapterReviewTest 用替身抓取覆盖，这里不打真网络。
            val invalidReviewsResp = client.post("/api/books/reviews") {
                contentType(ContentType.Application.Json)
                setBody(ReviewsRequest(sourceId = "", url = ""))
            }
            assertEquals(HttpStatusCode.BadRequest, invalidReviewsResp.status)

            val notFoundReviewsResp = client.post("/api/books/reviews") {
                contentType(ContentType.Application.Json)
                setBody(ReviewsRequest(sourceId = "https://nonexistent.com", url = "https://nonexistent.com/reviews"))
            }
            assertEquals(HttpStatusCode.NotFound, notFoundReviewsResp.status)

            // 5. Covers endpoint (non-existent key -> 404)
            val coverNotFoundResp = client.get("/api/covers/nonexistent-key-1234")
            assertEquals(HttpStatusCode.NotFound, coverNotFoundResp.status)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `adding book to bookshelf returns immediately without blocking and caches cover asynchronously`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-bookshelf-async", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            val startTime = System.currentTimeMillis()
            val addResp = client.post("/api/bookshelf") {
                contentType(ContentType.Application.Json)
                setBody(
                    BookshelfWriteRequest(
                        sourceId = "https://src.com",
                        bookUrl = "https://src.com/book/async-cover",
                        name = "异步封面测试",
                        author = "测试作者",
                        tocUrl = "https://src.com/toc/1",
                        coverUrl = "https://src.com/cover.jpg"
                    )
                )
            }
            val elapsed = System.currentTimeMillis() - startTime
            assertEquals(HttpStatusCode.OK, addResp.status)
            val addedItem = addResp.body<BookshelfItem>()
            assertEquals("异步封面测试", addedItem.name)
            // Immediately upon post, coverKey is null (non-blocking)
            assertNull(addedItem.coverKey)

            // Bookshelf list shows the book immediately
            val shelfResp = client.get("/api/bookshelf")
            assertEquals(HttpStatusCode.OK, shelfResp.status)
            val shelfList = shelfResp.body<List<BookshelfItem>>()
            assertEquals(1, shelfList.size)
            assertEquals("异步封面测试", shelfList.first().name)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `adding book to bookshelf uses locally cached cover immediately`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-bookshelf-hit", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            // Pre-seed cover in local cache
            val coverCache = CoverCache(tempDir) { "image/png" to byteArrayOf(1, 2, 3) }
            val cachedCover = coverCache.cache("https://src.com/cached-cover.png")

            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            val addResp = client.post("/api/bookshelf") {
                contentType(ContentType.Application.Json)
                setBody(
                    BookshelfWriteRequest(
                        sourceId = "https://src.com",
                        bookUrl = "https://src.com/book/cached-cover-book",
                        name = "秒开封面书",
                        author = "作者",
                        tocUrl = "https://src.com/toc/1",
                        coverUrl = "https://src.com/cached-cover.png"
                    )
                )
            }
            assertEquals(HttpStatusCode.OK, addResp.status)
            val addedItem = addResp.body<BookshelfItem>()
            assertEquals("秒开封面书", addedItem.name)
            // Immediately returns cached cover key
            assertEquals(cachedCover.key, addedItem.coverKey)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `batch source operations and health check endpoint`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-source-batch", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
                install(HttpCookies)
            }


            // 1. Import test sources
            val sources = listOf(
                """{"bookSourceUrl":"https://batch1.com","bookSourceName":"批量源1","bookSourceGroup":"旧分组","searchUrl":"/search?key={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"}}""",
                """{"bookSourceUrl":"https://batch2.com","bookSourceName":"批量源2","bookSourceGroup":"旧分组","searchUrl":"/search?key={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"}}""",
                """{"bookSourceUrl":"https://batch3.com","bookSourceName":"批量源3","searchUrl":"/search?key={{key}}","ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/b/{{$.id}}"}}"""
            )
            val importResp = client.post("/api/sources/import") {
                contentType(ContentType.Application.Json)
                setBody(ImportRequest(sources))
            }
            assertEquals(HttpStatusCode.OK, importResp.status)

            // 2. Batch Disable
            val disableResp = client.post("/api/sources/batch") {
                contentType(ContentType.Application.Json)
                setBody(BatchSourceRequest(action = "disable", ids = listOf("https://batch1.com", "https://batch2.com")))
            }
            assertEquals(HttpStatusCode.OK, disableResp.status)
            val disableBody = disableResp.body<BatchSourceResponse>()
            assertTrue(disableBody.ok)
            assertEquals(2, disableBody.affected)

            // Verify list sources reflects disabled
            val listResp1 = client.get("/api/sources")
            val list1 = listResp1.body<List<SourceSummary>>()
            assertFalse(list1.first { it.id == "https://batch1.com" }.enabled)
            assertFalse(list1.first { it.id == "https://batch2.com" }.enabled)
            assertTrue(list1.first { it.id == "https://batch3.com" }.enabled)

            // 3. Batch Enable
            val enableResp = client.post("/api/sources/batch") {
                contentType(ContentType.Application.Json)
                setBody(BatchSourceRequest(action = "enable", ids = listOf("https://batch1.com")))
            }
            assertEquals(HttpStatusCode.OK, enableResp.status)
            val enableBody = enableResp.body<BatchSourceResponse>()
            assertEquals(1, enableBody.affected)

            // 4. Batch Set Group
            val groupResp = client.post("/api/sources/batch") {
                contentType(ContentType.Application.Json)
                setBody(BatchSourceRequest(action = "set_group", ids = listOf("https://batch1.com", "https://batch3.com"), group = "精品新组"))
            }
            assertEquals(HttpStatusCode.OK, groupResp.status)
            val groupBody = groupResp.body<BatchSourceResponse>()
            assertEquals(2, groupBody.affected)

            val listResp2 = client.get("/api/sources")
            val list2 = listResp2.body<List<SourceSummary>>()
            assertEquals("精品新组", list2.first { it.id == "https://batch1.com" }.group)
            assertEquals("精品新组", list2.first { it.id == "https://batch3.com" }.group)
            assertEquals("旧分组", list2.first { it.id == "https://batch2.com" }.group)

            // 5. Health Check Endpoint
            val healthResp = client.post("/api/sources/health-check") {
                contentType(ContentType.Application.Json)
                setBody(SourceHealthCheckRequest(ids = listOf("https://batch1.com"), timeoutMs = 1000L))
            }
            assertEquals(HttpStatusCode.OK, healthResp.status)
            val healthBody = healthResp.body<SourceHealthCheckResponse>()
            assertEquals(1, healthBody.total)
            assertEquals(1, healthBody.results.size)
            assertEquals("https://batch1.com", healthBody.results.first().id)

            // 6. Batch Delete
            val deleteResp = client.post("/api/sources/batch") {
                contentType(ContentType.Application.Json)
                setBody(BatchSourceRequest(action = "delete", ids = listOf("https://batch1.com", "https://batch2.com", "https://batch3.com")))
            }
            assertEquals(HttpStatusCode.OK, deleteResp.status)
            val deleteBody = deleteResp.body<BatchSourceResponse>()
            assertEquals(3, deleteBody.affected)

            val listResp3 = client.get("/api/sources")
            val list3 = listResp3.body<List<SourceSummary>>()
            assertEquals(0, list3.size)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `global cookie management list, write, detail and delete`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-cookies", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-routes-cookies-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                    runCatching { tempDir.toFile().deleteRecursively() }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
            }

            // 1. 空库：一条凭据都没有
            val empty = client.get("/api/cookies").body<GlobalCookieListResponse>()
            assertEquals(0, empty.count)

            // 2. 非法站点输入在 HTTP 边界被拒绝，不能靠数据层的宽容解析写进伪桶
            for (badUrl in listOf(
                "not a url",
                "ftp://example.com",
                "http://",
                "https://-bad.example",
                "https://example..com",
                "https://example.com:99999",
            )) {
                val rejected = client.post("/api/cookies") {
                    contentType(ContentType.Application.Json)
                    setBody("""{"url":"$badUrl","cookie":"sid=1"}""")
                }
                assertEquals("非法 url 应返回 400：$badUrl", HttpStatusCode.BadRequest, rejected.status)
                assertTrue(rejected.bodyAsText().contains("invalid_url"))
            }
            assertEquals(0, client.get("/api/cookies").body<GlobalCookieListResponse>().count)

            // 3. 写入：按注册域归桶（www 与裸域同一桶），回合并后的键数
            val write = client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"https://www.example.com/login","cookie":"sid=1; token=2"}""")
            }
            assertEquals(HttpStatusCode.OK, write.status)
            val written = write.body<CookieWriteResponse>()
            assertTrue(written.ok)
            assertEquals("example.com", written.domain)
            assertEquals(2, written.count)

            // 4. 列表只回域名与键名，不回值
            val listed = client.get("/api/cookies").body<GlobalCookieListResponse>()
            assertEquals(1, listed.count)
            assertEquals("example.com", listed.cookies[0].domain)
            assertEquals(listOf("sid", "token"), listed.cookies[0].keys)

            // 5. 详情回原文，u 与 url 两种参数写法等价
            val detail = client.get("/api/cookies/detail?u=example.com")
            assertEquals(HttpStatusCode.OK, detail.status)
            assertEquals("sid=1; token=2", detail.body<CookieDetailResponse>().cookie)
            val detailByUrl = client.get("/api/cookies/detail?url=example.com")
            assertEquals(HttpStatusCode.OK, detailByUrl.status)
            assertEquals("sid=1; token=2", detailByUrl.body<CookieDetailResponse>().cookie)

            // 6. 再写一次：同名覆盖、其余保留
            val merge = client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"example.com","cookie":"token=9; extra=3"}""")
            }
            assertEquals(HttpStatusCode.OK, merge.status)
            assertEquals(3, merge.body<CookieWriteResponse>().count)
            assertEquals(
                "sid=1; token=9; extra=3",
                client.get("/api/cookies/detail?u=example.com").body<CookieDetailResponse>().cookie,
            )

            // 7. IP + 端口是合法站点；缺参数 / 解析不出键值对：400
            val ipWrite = client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"127.0.0.1:8080","cookie":"ip=1"}""")
            }
            assertEquals(HttpStatusCode.OK, ipWrite.status)
            assertEquals("127.0.0.1", ipWrite.body<CookieWriteResponse>().domain)
            val ipDeleted = client.delete("/api/cookies?url=127.0.0.1")
            assertEquals(HttpStatusCode.OK, ipDeleted.status)
            assertTrue(ipDeleted.body<CookieDeleteResponse>().removed)
            assertEquals(HttpStatusCode.BadRequest, client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"example.com","cookie":"   "}""")
            }.status)
            assertEquals(HttpStatusCode.BadRequest, client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"","cookie":"a=1"}""")
            }.status)
            assertEquals(HttpStatusCode.BadRequest, client.delete("/api/cookies").status)

            // 8. 删除同时兼容 url / u；删完整桶后列表清空、详情 404
            val deleted = client.delete("/api/cookies?url=example.com")
            assertEquals(HttpStatusCode.OK, deleted.status)
            assertTrue(deleted.body<CookieDeleteResponse>().removed)
            assertEquals(0, client.get("/api/cookies").body<GlobalCookieListResponse>().count)
            assertEquals(HttpStatusCode.NotFound, client.get("/api/cookies/detail?u=example.com").status)

            val rewrite = client.post("/api/cookies") {
                contentType(ContentType.Application.Json)
                setBody("""{"url":"example.com","cookie":"sid=2"}""")
            }
            assertEquals(HttpStatusCode.OK, rewrite.status)
            val deletedByU = client.delete("/api/cookies?u=example.com")
            assertEquals(HttpStatusCode.OK, deletedByU.status)
            assertTrue(deletedByU.body<CookieDeleteResponse>().removed)
            assertEquals(0, client.get("/api/cookies").body<GlobalCookieListResponse>().count)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }
    @Test
    fun `reading progress epoch guard routes`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-epoch", ".sqlite").toString()
        val covers = Files.createTempDirectory("legado-routes-epoch-covers")
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath,
                coverCacheDirectory = covers, allowExternalBind = true
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
            }
            val body = """{"sourceId":"https://epoch.com","bookUrl":"https://epoch.com/book/1","chapterUrl":"https://epoch.com/book/1/c/0","chapterIndex":0,"scrollPosition":0.1}"""

            val bad = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                header("If-Match", "abc")
                setBody(body)
            }
            assertEquals(HttpStatusCode.BadRequest, bad.status)
            assertTrue(bad.bodyAsText().contains("invalid_epoch"))

            val first = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                header("If-Match", "\"0\"")
                setBody(body)
            }
            assertEquals(HttpStatusCode.OK, first.status)
            assertTrue(first.bodyAsText().contains("\"positionEpoch\":1"))

            val stale = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                header("If-Match", "\"99\"")
                setBody(body)
            }
            assertEquals(HttpStatusCode.OK, stale.status)
            assertTrue(stale.bodyAsText().contains("\"positionEpoch\":2"))
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { covers.toFile().deleteRecursively() }
        }
    }

    @Test
    fun `reading progress chapter reference routes normalize by current toc and reject missing or duplicate`() = testApplication {
        val dbPath = Files.createTempFile("legado-routes-progress-ref", ".sqlite").toString()
        val covers = Files.createTempDirectory("legado-routes-progress-ref-covers")
        val sourceId = "https://ref.test"
        val bookUrl = "https://ref.test/book/1"
        val duplicateBookUrl = "https://ref.test/book/duplicate"
        Database(dbPath).use { seed ->
            seed.initialize()
            seed.saveTocCache(sourceId, bookUrl, listOf(
                Chapter(0, "楔子", "x"),
                Chapter(1, "A", "a"),
                Chapter(2, "B", "b"),
            ))
            seed.saveTocCache(sourceId, duplicateBookUrl, listOf(
                Chapter(0, "A", "a"),
                Chapter(1, "B", "b"),
                Chapter(2, "B 副本", "b"),
            ))
        }
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath,
                coverCacheDirectory = covers, allowExternalBind = true,
            )
            application {
                legadoApplication(config)
                monitor.subscribe(io.ktor.server.application.ApplicationStopped) {
                    runCatching { Files.deleteIfExists(Path.of(dbPath)) }
                }
            }
            val client = createClient {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
            }
            fun body(forBook: String, chapterUrl: String, chapterIndex: Int) =
                """{"sourceId":"$sourceId","bookUrl":"$forBook","chapterUrl":"$chapterUrl","chapterIndex":$chapterIndex,"scrollPosition":0.1}"""

            // 客户端旧章序 1 + 当前目录 B 实际在第 2 位：HTTP 层返回归一化后的规范进度。
            val normalized = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                header("If-Match", "\"0\"")
                setBody(body(bookUrl, "b", 1))
            }
            assertEquals(HttpStatusCode.OK, normalized.status)
            val saved = normalized.body<ReadingProgress>()
            assertEquals("b", saved.chapterUrl)
            assertEquals(2, saved.chapterIndex)
            assertEquals(1, saved.positionEpoch)

            val missing = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                header("If-Match", "\"1\"")
                setBody(body(bookUrl, "gone", 0))
            }
            assertEquals(HttpStatusCode.Conflict, missing.status)
            val missingConflict = missing.body<ProgressConflict>()
            assertEquals("progress_chapter_missing", missingConflict.code)
            assertEquals(1, missingConflict.current?.positionEpoch)
            assertNotNull(missingConflict.message)
            assertTrue(missingConflict.message!!.isNotBlank())

            val ambiguous = client.put("/api/reading-progress") {
                contentType(ContentType.Application.Json)
                setBody(body(duplicateBookUrl, "b", 1))
            }
            assertEquals(HttpStatusCode.Conflict, ambiguous.status)
            val ambiguousConflict = ambiguous.body<ProgressConflict>()
            assertEquals("progress_chapter_ambiguous", ambiguousConflict.code)
            assertNull(ambiguousConflict.current)
            assertTrue(ambiguousConflict.message!!.isNotBlank())

            // 被拒绝的写入没有改动已有进度（URL、章序、epoch 与更新时间保持原值）。
            val after = client.get("/api/reading-progress") {
                parameter("sourceId", sourceId)
                parameter("bookUrl", bookUrl)
            }
            assertEquals(HttpStatusCode.OK, after.status)
            val current = after.body<ReadingProgress>()
            assertEquals(saved.chapterUrl, current.chapterUrl)
            assertEquals(saved.chapterIndex, current.chapterIndex)
            assertEquals(saved.scrollPosition, current.scrollPosition, 0.0)
            assertEquals(saved.positionEpoch, current.positionEpoch)
            assertEquals(saved.updatedAt, current.updatedAt)
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { covers.toFile().deleteRecursively() }
        }
    }
}

/** 只服务这条判据的回包形状；产品模型里没有它们（写入/删除走的是 Map 回包）。 */
@Serializable
private data class CookieWriteResponse(val ok: Boolean, val domain: String, val count: Int)

@Serializable
private data class CookieDetailResponse(val domain: String, val cookie: String)

@Serializable
private data class CookieDeleteResponse(val ok: Boolean, val removed: Boolean)
