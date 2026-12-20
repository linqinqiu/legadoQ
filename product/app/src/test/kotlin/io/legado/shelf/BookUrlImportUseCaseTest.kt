package io.legado.shelf

import io.legado.model.BookDetails
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import io.legado.model.SourceRecord
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BookUrlImportUseCaseTest {

    private fun record(
        id: String,
        sourceUrl: String = id,
        pattern: String? = null,
    ): SourceRecord {
        val patternJson = pattern?.let { ""","bookUrlPattern":${quote(it)}""" }.orEmpty()
        return SourceRecord(
            id = id,
            json = """{"bookSourceUrl":${quote(sourceUrl)},"bookSourceName":${quote(id)}$patternJson}""",
            version = 1,
            updatedAt = 1,
        )
    }

    private fun quote(value: String): String =
        "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun details(name: String = "书") = BookDetails(
        sourceId = "ignored",
        name = name,
        author = "作者",
        tocUrl = "https://book.example/book/1/toc",
        coverUrl = "https://book.example/cover.jpg",
    )

    private fun item(request: BookshelfWriteRequest) = BookshelfItem(
        sourceId = request.sourceId,
        bookUrl = request.bookUrl,
        name = request.name,
        author = request.author,
        tocUrl = request.tocUrl,
        lastReadAt = 1,
    )

    @Test
    fun `首个候选失败后继续下一个并记录实际书源`() = runBlocking {
        val calls = mutableListOf<String>()
        var saved: BookshelfWriteRequest? = null
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example"), record("b", "https://book.example")) },
            fetchDetails = { candidate, _ ->
                calls += candidate.id
                if (candidate.id == "a") error("first source failed")
                details("第二源")
            },
            addBook = { request ->
                saved = request
                AddBookToShelfOutcome.Added(item(request))
            },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        val added = outcome as BookUrlImportOutcome.Added
        assertEquals(listOf("a", "b"), calls)
        assertEquals("b", added.sourceId)
        assertEquals(2, added.attempted)
        assertEquals("b", saved?.sourceId)
        assertEquals("https://book.example/book/1", saved?.bookUrl)
        assertEquals("第二源", saved?.name)
    }

    @Test
    fun `候选已落库时直接返回既有书架项且不抓取详情`() = runBlocking {
        val expected = item(
            BookshelfWriteRequest(
                sourceId = "a",
                bookUrl = "https://book.example/book/1",
                name = "已在书架",
                tocUrl = "https://book.example/book/1/toc",
            ),
        )
        var fetched = false
        var added = false
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example")) },
            fetchDetails = { _, _ ->
                fetched = true
                error("already on shelf")
            },
            addBook = {
                added = true
                error("already on shelf")
            },
            findExistingBook = { sourceId, bookUrl ->
                if (sourceId == expected.sourceId && bookUrl == expected.bookUrl) expected else null
            },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        assertEquals(BookUrlImportOutcome.AlreadyOnShelf(expected), outcome)
        assertEquals(false, fetched)
        assertEquals(false, added)
    }

    @Test
    fun `查重覆盖全部候选后再决定是否抓取`() = runBlocking {
        val expected = item(
            BookshelfWriteRequest(
                sourceId = "b",
                bookUrl = "https://book.example/book/1",
                name = "第二源已有",
                tocUrl = "https://book.example/book/1/toc",
            ),
        )
        var fetched = false
        val useCase = BookUrlImportUseCase(
            listSources = {
                listOf(
                    record("a", "https://book.example"),
                    record("b", "https://book.example"),
                )
            },
            fetchDetails = { _, _ ->
                fetched = true
                error("already on shelf")
            },
            addBook = { error("already on shelf") },
            findExistingBook = { sourceId, _ -> expected.takeIf { it.sourceId == sourceId } },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        assertEquals(BookUrlImportOutcome.AlreadyOnShelf(expected), outcome)
        assertEquals(false, fetched)
    }

    @Test
    fun `同一链接挂在其他书源下不视为重复`() = runBlocking {
        val fetched = mutableListOf<String>()
        var saved: BookshelfWriteRequest? = null
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example")) },
            fetchDetails = { candidate, _ ->
                fetched += candidate.id
                details("新加条目")
            },
            addBook = { request ->
                saved = request
                AddBookToShelfOutcome.Added(item(request))
            },
            findExistingBook = { sourceId, _ ->
                if (sourceId == "other-source") {
                    item(
                        BookshelfWriteRequest(
                            sourceId = "other-source",
                            bookUrl = "https://book.example/book/1",
                            name = "其他书源条目",
                            tocUrl = "https://book.example/book/1/toc",
                        ),
                    )
                } else {
                    null
                }
            },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        assertTrue(outcome is BookUrlImportOutcome.Added)
        assertEquals(listOf("a"), fetched)
        assertEquals("a", saved?.sourceId)
    }

    @Test
    fun `抓取期间被抢先加入时返回已有项而不是覆盖`() = runBlocking {
        val expected = item(
            BookshelfWriteRequest(
                sourceId = "a",
                bookUrl = "https://book.example/book/1",
                name = "并发请求先加入",
                tocUrl = "https://book.example/book/1/original-toc",
            ),
        )
        var fetched = false
        var attemptedSave = false
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example")) },
            fetchDetails = { _, _ ->
                fetched = true
                details("较晚抓到的详情")
            },
            addBook = {
                attemptedSave = true
                AddBookToShelfOutcome.Existing(expected)
            },
            findExistingBook = { _, _ -> null },
        )

        val outcome = useCase.execute("https://book.example/book/1")

        assertEquals(BookUrlImportOutcome.AlreadyOnShelf(expected), outcome)
        assertTrue(fetched)
        assertTrue(attemptedSave)
    }

    @Test
    fun `全部候选失败返回 DetailsFailed`() = runBlocking {
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example"), record("b", "https://book.example")) },
            fetchDetails = { _, _ -> error("network failed") },
            addBook = { error("must not add") },
        )

        assertEquals(
            BookUrlImportOutcome.DetailsFailed(attempted = 2),
            useCase.execute("https://book.example/book/1"),
        )
    }

    @Test
    fun `取消原样传播且不请求后续候选`() = runBlocking {
        val calls = mutableListOf<String>()
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example"), record("b", "https://book.example")) },
            fetchDetails = { candidate, _ ->
                calls += candidate.id
                throw CancellationException("cancelled")
            },
            addBook = { error("must not add") },
        )

        var cancelled = false
        try {
            useCase.execute("https://book.example/book/1")
        } catch (_: CancellationException) {
            cancelled = true
        }

        assertTrue(cancelled)
        assertEquals(listOf("a"), calls)
    }

    @Test
    fun `详情返回前已取消则不再落库`() = runBlocking {
        var attemptedSave = false
        var caughtCancellation = false

        val job = launch {
            val useCase = BookUrlImportUseCase(
                listSources = { listOf(record("a", "https://book.example")) },
                fetchDetails = { _, _ ->
                    currentCoroutineContext().cancel()
                    details()
                },
                addBook = {
                    attemptedSave = true
                    error("must not add")
                },
            )
            try {
                useCase.execute("https://book.example/book/1")
            } catch (_: CancellationException) {
                caughtCancellation = true
            }
        }
        job.join()

        assertTrue(job.isCancelled)
        assertTrue(caughtCancellation)
        assertFalse(attemptedSave)
    }

    @Test
    fun `无效详情不能误报为已加入`() = runBlocking {
        val useCase = BookUrlImportUseCase(
            listSources = { listOf(record("a", "https://book.example")) },
            fetchDetails = { _, _ -> details().copy(tocUrl = " ") },
            addBook = { AddBookToShelfOutcome.Invalid },
        )

        assertEquals(
            BookUrlImportOutcome.DetailsFailed(attempted = 1),
            useCase.execute("https://book.example/book/1"),
        )
    }
}
