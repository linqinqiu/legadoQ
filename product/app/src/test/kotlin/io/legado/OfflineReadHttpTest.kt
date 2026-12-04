package io.legado

import io.ktor.client.call.body
import io.ktor.client.statement.bodyAsText
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.testing.testApplication
import io.legado.data.Database
import io.legado.data.cacheBookContent
import io.legado.data.saveBookshelf
import io.legado.data.saveTocCache
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.BookshelfWriteRequest
import io.legado.model.ContentRequest
import io.legado.model.ImportRequest
import io.legado.model.ImportResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path

/**
 * 离线可读：缓存里已有的章，正文接口必须直接回缓存，**一次都不回源**。
 *
 * 判据用「源地址根本解析不了」来区分两条路：书源写成 `https://offline.invalid`，
 * 若接口真去抓，DNS 立刻失败 → 非 200；若命中缓存，则 200 且正文就是当初缓存的那段。
 * 同一本书里再请求一个**没缓存**的章，用非 200 证明这条源确实抓不动 —— 否则上面那条
 * 「命中缓存」的断言可能只是因为源碰巧能连上。
 */
class OfflineReadHttpTest {

    @Test
    fun `cached chapter is served from cache while uncached one still fails`() = testApplication {
        val dbPath = Files.createTempFile("legado-offline-read", ".sqlite").toString()
        val tempDir = Files.createTempDirectory("legado-offline-read-covers")
        val sourceId = "https://offline.invalid"
        val bookUrl = "https://offline.invalid/book/1"
        Database(dbPath).use { seed ->
            seed.initialize()
            seed.saveTocCache(sourceId, "$sourceId/toc", listOf(
                Chapter(1, "第一章", "$sourceId/1"),
                Chapter(2, "第二章", "$sourceId/2"),
            ))
            seed.cacheBookContent(sourceId, bookUrl, "$sourceId/1", ChapterContent(content = "缓存里的第一章正文"), 1)
            seed.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "离线探针", null, "$sourceId/toc"), null)
        }
        try {
            val config = ServerConfig(
                host = "0.0.0.0", port = 8080, databasePath = dbPath, allowExternalBind = true,
                coverCacheDirectory = tempDir,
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

            // 正文接口先查 getSource，源必须真的在库里；导入只校验结构，不会去连它。
            val importResp = client.post("/api/sources/import") {
                contentType(ContentType.Application.Json)
                setBody(ImportRequest(listOf(
                    """{"bookSourceUrl":"$sourceId","bookSourceName":"离线探针源","searchUrl":"/s?q={{key}}","ruleSearch":{"bookList":"$$.data","name":"$$.title","bookUrl":"/b/{{$$.id}}"}}"""
                )))
            }
            assertEquals(HttpStatusCode.OK, importResp.status)
            assertEquals(1, importResp.body<ImportResponse>().imported)

            val cached = client.post("/api/books/content") {
                contentType(ContentType.Application.Json)
                setBody(ContentRequest(sourceId, "$sourceId/1", bookUrl))
            }
            assertEquals("命中缓存时不该因为源连不上而失败", HttpStatusCode.OK, cached.status)
            val body = cached.body<ChapterContent>()
            assertEquals("缓存里的第一章正文", body.content)

            val uncached = client.post("/api/books/content") {
                contentType(ContentType.Application.Json)
                setBody(ContentRequest(sourceId, "$sourceId/2", bookUrl))
            }
            assertNotEquals("没有缓存的章必须真的回源，回源失败就该报错", HttpStatusCode.OK, uncached.status)
            assertTrue("失败时不该把别的章的正文当作这一章", !uncached.bodyAsText().contains("缓存里的第一章正文"))
        } finally {
            runCatching { Files.deleteIfExists(Path.of(dbPath)) }
            runCatching { tempDir.toFile().deleteRecursively() }
        }
    }
}
