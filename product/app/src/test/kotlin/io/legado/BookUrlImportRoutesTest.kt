package io.legado

import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import io.legado.data.Database
import io.legado.data.batchUpdateSources
import io.legado.data.saveBookshelf
import io.legado.data.saveSource
import io.legado.http.BOOKSHELF_IMPORT_OUTCOME_HEADER
import io.legado.http.bookshelfImportOutcomeHeader
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import io.legado.source.SourceCodec
import io.legado.shelf.BookUrlImportOutcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * `POST /api/bookshelf/from-url` 的真装配验证：请求解析、链接校验、无匹配状态码与同源写闸。
 * 详情抓取依赖外部站点，放在 [io.legado.shelf.BookUrlImportUseCaseTest] 用假抓取器覆盖。
 */
class BookUrlImportRoutesTest {

    private fun config() = ServerConfig(
        host = "127.0.0.1",
        port = 8080,
        databasePath = Files.createTempFile("legado-from-url", ".sqlite").toString(),
        coverCacheDirectory = Files.createTempDirectory("legado-from-url-covers"),
    )

    private fun seededConfig(): ServerConfig {
        val config = config()
        val database = Database(config.databasePath)
        database.initialize()
        try {
            val sourceId = "http://127.0.0.1:1"
            database.saveSource(
                SourceCodec.parse(
                    """{"bookSourceUrl":"$sourceId","bookSourceName":"本地测试源","searchUrl":"/s","ruleSearch":{"bookList":"$.data"}}""",
                ),
                null,
            )
            database.batchUpdateSources(listOf(sourceId), "enable")
            database.saveBookshelf(
                BookshelfWriteRequest(
                    sourceId = sourceId,
                    bookUrl = "$sourceId/book/1",
                    name = "已在书架",
                    author = "作者",
                    tocUrl = "$sourceId/book/1/toc",
                ),
                null,
            )
        } finally {
            database.close()
        }
        return config
    }

    @Test
    fun `非法 JSON 请求体返回 400 invalid_request`() = testApplication {
        application { legadoApplication(config()) }
        val response = client.post("/api/bookshelf/from-url") {
            contentType(ContentType.Application.Json)
            setBody("{not json")
        }
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("invalid_request"))
    }

    @Test
    fun `非 HTTP 链接返回 400 invalid_bookshelf_url`() = testApplication {
        application { legadoApplication(config()) }
        val response = client.post("/api/bookshelf/from-url") {
            contentType(ContentType.Application.Json)
            setBody("""{"url":"ftp://book.example/1"}""")
        }
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("invalid_bookshelf_url"))
    }

    @Test
    fun `没有匹配的启用书源返回 404 no_matching_source`() = testApplication {
        application { legadoApplication(config()) }
        val response = client.post("/api/bookshelf/from-url") {
            contentType(ContentType.Application.Json)
            setBody("""{"url":"https://book.example/book/1"}""")
        }
        assertEquals(HttpStatusCode.NotFound, response.status)
        assertTrue(response.bodyAsText().contains("no_matching_source"))
    }

    @Test
    fun `书架已有同一复合键时直接返回既有条目而不抓取`() = testApplication {
        application { legadoApplication(seededConfig()) }
        val response = client.post("/api/bookshelf/from-url") {
            contentType(ContentType.Application.Json)
            setBody("""{"url":"http://127.0.0.1:1/book/1"}""")
        }
        assertEquals(HttpStatusCode.OK, response.status)
        assertEquals("existing", response.headers[BOOKSHELF_IMPORT_OUTCOME_HEADER])
        val body = response.bodyAsText()
        assertTrue(body.contains("已在书架"))
        assertTrue(body.contains("http://127.0.0.1:1/book/1"))
    }

    @Test
    fun `导入结果响应头区分新增与已在书架`() {
        val item = BookshelfItem(
            sourceId = "https://src.example",
            bookUrl = "https://book.example/1",
            name = "测试书",
            tocUrl = "https://book.example/1/toc",
            lastReadAt = 1,
        )

        assertEquals(
            "added",
            bookshelfImportOutcomeHeader(BookUrlImportOutcome.Added(item, "https://src.example", 1)),
        )
        assertEquals(
            "existing",
            bookshelfImportOutcomeHeader(BookUrlImportOutcome.AlreadyOnShelf(item)),
        )
        assertNull(bookshelfImportOutcomeHeader(BookUrlImportOutcome.DetailsFailed(1)))
    }

    @Test
    fun `跨站写请求在进入路由逻辑前被同源闸门拒绝`() = testApplication {
        application { legadoApplication(config()) }
        val response = client.post("/api/bookshelf/from-url") {
            header("Origin", "http://evil.example")
            header("Host", "127.0.0.1:8080")
            contentType(ContentType.Application.Json)
            setBody("""{"url":"https://book.example/book/1"}""")
        }
        assertEquals(HttpStatusCode.Forbidden, response.status)
        assertTrue(response.bodyAsText().contains("cross_origin"))
    }

}
