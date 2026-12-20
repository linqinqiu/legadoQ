package io.legado.shelf

import io.legado.cache.BookCacheService
import io.legado.cache.CoverCache
import io.legado.data.BookshelfRepository
import io.legado.data.Database
import io.legado.data.batchUpdateSources
import io.legado.data.listBookUrlImportSourceRecords
import io.legado.data.saveSource
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import io.legado.model.SourceRecord
import io.legado.rules.RuleRunner
import io.legado.source.SourceCodec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class BookUrlImportRuleRunnerTest {

    private fun record(id: String, name: String, nameRule: String, extraRules: String = ""): SourceRecord =
        SourceRecord(
            id = id,
            json = """
                {
                  "bookSourceUrl":"https://book.example",
                  "bookSourceName":${quote(name)},
                  "ruleBookInfo":{
                    "name":${quote(nameRule)}
                    $extraRules
                  }
                }
            """.trimIndent(),
            version = 1,
            updatedAt = 1,
        )

    private fun quote(value: String): String =
        "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun item(request: BookshelfWriteRequest) = BookshelfItem(
        sourceId = request.sourceId,
        bookUrl = request.bookUrl,
        name = request.name,
        author = request.author,
        tocUrl = request.tocUrl,
        lastReadAt = 1,
    )

    @Test
    fun `详情规则未命中时不落占位书名并继续尝试下一书源`() = runBlocking {
        val page = """
            <html><body>
              <h1 class="book-title">真正的书名</h1>
              <span class="author">真正的作者</span>
              <a class="toc" href="/book/1/toc">目录</a>
            </body></html>
        """.trimIndent()
        val fetched = mutableListOf<String>()
        val saved = mutableListOf<BookshelfWriteRequest>()
        val runner = RuleRunner { url ->
            fetched += url
            page
        }
        val useCase = BookUrlImportUseCase.fromRuleRunner(
            runner = runner,
            listSources = {
                listOf(
                    record("first", "规则不匹配", "@css:h1.missing-title@text"),
                    record(
                        id = "second",
                        name = "规则匹配",
                        nameRule = "@css:h1.book-title@text",
                        extraRules = """,
                            "author":"@css:span.author@text",
                            "tocUrl":"@css:a.toc@href"
                        """.trimIndent(),
                    ),
                )
            },
            addBook = { request ->
                saved += request
                AddBookToShelfOutcome.Added(item(request))
            },
            findExistingBook = { _, _ -> null },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        val added = outcome as BookUrlImportOutcome.Added
        assertEquals("second", added.sourceId)
        assertEquals(2, added.attempted)
        assertEquals(listOf("https://book.example/book/1", "https://book.example/book/1"), fetched)
        assertEquals("真正的书名", saved.single().name)
        assertEquals("真正的作者", saved.single().author)
        assertEquals("https://book.example/book/1/toc", saved.single().tocUrl)
    }

    @Test
    fun `全部书源都只解析出占位书名时不落库`() = runBlocking {
        val page = """<html><body><span>这不是书籍详情页</span></body></html>"""
        var added = false
        val useCase = BookUrlImportUseCase.fromRuleRunner(
            runner = RuleRunner { page },
            listSources = {
                listOf(
                    record("first", "规则不匹配一", "@css:h1.first@text"),
                    record("second", "规则不匹配二", "@css:h1.second@text"),
                )
            },
            addBook = {
                added = true
                error("占位书名不能落库")
            },
            findExistingBook = { _, _ -> null },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        assertEquals(BookUrlImportOutcome.DetailsFailed(attempted = 2), outcome)
        assertEquals(false, added)
    }

    @Test
    fun `真实规则解析结果原子落库且再次导入不再请求详情页`() = runBlocking {
        val directory = Files.createTempDirectory("legado-url-import-e2e")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val coverCache = CoverCache(directory.resolve("covers"))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val cache = BookCacheService(database, RuleRunner { "" }, coverCache) {}
        try {
            database.initialize()
            val sourceId = "https://book.example"
            database.saveSource(
                SourceCodec.parse(
                    """
                        {
                          "bookSourceUrl":"$sourceId",
                          "bookSourceName":"端到端测试源",
                          "ruleBookInfo":{
                            "name":"@css:h1.book-title@text",
                            "author":"@css:span.author@text",
                            "tocUrl":"@css:a.toc@href"
                          }
                        }
                    """.trimIndent(),
                ),
                null,
            )
            database.batchUpdateSources(listOf(sourceId), "enable")

            val page = """
                <html><body>
                  <h1 class="book-title">端到端书名</h1>
                  <span class="author">端到端作者</span>
                  <a class="toc" href="/book/1/toc">目录</a>
                </body></html>
            """.trimIndent()
            var fetches = 0
            val runner = RuleRunner { url ->
                assertEquals("$sourceId/book/1", url)
                fetches += 1
                page
            }
            val repository = BookshelfRepository(
                database,
                cache,
                coverCache,
                directory.resolve("books"),
            )
            val addUseCase = AddBookToShelfUseCase(repository, coverCache, scope)
            val importUseCase = BookUrlImportUseCase.fromRuleRunner(
                runner = runner,
                listSources = database::listBookUrlImportSourceRecords,
                addBook = addUseCase::executeIfAbsent,
                findExistingBook = repository::getBook,
            )
            val bookUrl = "$sourceId/book/1"

            val first = importUseCase.execute(bookUrl)
            val second = importUseCase.execute(bookUrl)

            assertTrue(first is BookUrlImportOutcome.Added)
            assertTrue(second is BookUrlImportOutcome.AlreadyOnShelf)
            assertEquals(1, fetches)
            val saved = repository.listBooks().single()
            assertEquals("端到端书名", saved.name)
            assertEquals("端到端作者", saved.author)
            assertEquals("$sourceId/book/1/toc", saved.tocUrl)
        } finally {
            scope.cancel()
            cache.stop()
            runCatching { database.close() }
            directory.toFile().deleteRecursively()
        }
    }
}
