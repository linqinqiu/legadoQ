package io.legado.shelf

import io.legado.model.SourceRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BookUrlSourceMatcherTest {

    private fun source(
        id: String,
        sourceUrl: String = id,
        bookUrlPattern: String? = null,
    ): BookUrlSourceCandidate {
        val pattern = bookUrlPattern?.let { ""","bookUrlPattern":${quote(it)}""" }.orEmpty()
        val json = """{"bookSourceUrl":${quote(sourceUrl)},"bookSourceName":${quote(id)}$pattern}"""
        return BookUrlSourceMatcher.fromRecord(
            SourceRecord(id = id, json = json, version = 1, updatedAt = 1),
        ) ?: error("fixture source should parse")
    }

    private fun quote(value: String): String =
        "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    @Test
    fun `空白或非 HTTP 地址返回 InvalidUrl`() {
        for (url in listOf("", "   ", "ftp://book.example/1", "not-a-url", "/relative")) {
            assertEquals(BookUrlMatchOutcome.InvalidUrl, BookUrlSourceMatcher.match(url, emptyList()))
        }
    }

    @Test
    fun `同站点书源优先且顺序稳定去重`() {
        val exactA = source("source-a", "https://book.example")
        val exactB = source("source-b", "https://BOOK.EXAMPLE:443/")
        val patternOnly = source("source-p", "https://other.example", """.*/book/\d+""")
        val other = source("source-x", "https://elsewhere.example")

        val outcome = BookUrlSourceMatcher.match(
            "https://book.example:443/2026/book/42",
            listOf(other, patternOnly, exactB, exactA),
        )

        val matched = outcome as BookUrlMatchOutcome.Matched
        assertEquals(listOf("source-b", "source-a", "source-p"), matched.candidates.map { it.id })
    }

    @Test
    fun `bookUrlPattern 必须完整匹配并忽略 NONE 与非法正则`() {
        val partial = source("partial", "https://other.example", """https://book\.example/book/""")
        val exact = source("exact", "https://other.example", """https://book\.example/book/\d+""")
        val disabledPattern = source("none", "https://other.example", "NONE")
        val invalid = source("invalid", "https://other.example", "([")

        val matched = BookUrlSourceMatcher.match(
            "https://book.example/book/42/extra",
            listOf(partial, disabledPattern, invalid),
        )
        assertEquals(BookUrlMatchOutcome.NoMatch, matched)

        val exactMatched = BookUrlSourceMatcher.match(
            "https://book.example/book/42",
            listOf(partial, exact),
        ) as BookUrlMatchOutcome.Matched
        assertEquals(listOf("exact"), exactMatched.candidates.map { it.id })
    }

    @Test
    fun `显式 sourceId 优先于站点和模式匹配`() {
        val requested = source("requested", "https://elsewhere.example")
        val sameOrigin = source("same-origin", "https://book.example")

        val matched = BookUrlSourceMatcher.match(
            "https://book.example/book/1",
            listOf(sameOrigin, requested),
            requestedSourceId = " requested ",
        ) as BookUrlMatchOutcome.Matched

        assertEquals(listOf("requested"), matched.candidates.map { it.id })
    }

    @Test
    fun `URL 尾部 origin 参数通过模式校验后优先且兼容宽松 JSON`() {
        val embedded = source(
            "https://source.example/embedded",
            "https://elsewhere.example",
            """https://book\.example/book/\d+(?:,\s*\{.*\})?""",
        )
        val sameOrigin = source("same-origin", "https://book.example")

        for (url in listOf(
            """https://book.example/book/1, {"origin":"https://source.example/embedded"}""",
            """https://book.example/book/1, {'origin': 'https://source.example/embedded'}""",
        )) {
            val matched = BookUrlSourceMatcher.match(url, listOf(sameOrigin, embedded)) as BookUrlMatchOutcome.Matched
            assertEquals(listOf(embedded.id, sameOrigin.id), matched.candidates.map { it.id })
        }
    }

    @Test
    fun `URL 尾部 origin 模式不匹配或无模式时回退到后续候选`() {
        val mismatched = source(
            "https://source.example/embedded",
            "https://elsewhere.example",
            """https://other\.example/book/\d+""",
        )
        val noPattern = source("https://source.example/empty", "https://elsewhere.example")
        val sameOrigin = source("same-origin", "https://book.example")
        val pattern = source(
            "pattern",
            "https://third.example",
            """https://book\.example/book/\d+(?:,\s*\{.*\})?""",
        )

        for (embedded in listOf(mismatched, noPattern)) {
            val url = """https://book.example/book/1, {"origin":"${embedded.id}"}"""
            val matched = BookUrlSourceMatcher.match(url, listOf(sameOrigin, embedded, pattern)) as BookUrlMatchOutcome.Matched
            assertEquals(listOf(sameOrigin.id, pattern.id), matched.candidates.map { it.id })
        }
    }

    @Test
    fun `无模式书源仍可靠同站点命中`() {
        val sameOrigin = source("same-origin", "https://book.example")
        val matched = BookUrlSourceMatcher.match(
            "https://book.example/book/1",
            listOf(sameOrigin),
        ) as BookUrlMatchOutcome.Matched
        assertEquals(listOf(sameOrigin.id), matched.candidates.map { it.id })
    }

    @Test
    fun `指定书源不存在时返回 NoMatch 而不是回退猜测`() {
        val outcome = BookUrlSourceMatcher.match(
            "https://book.example/book/1",
            listOf(source("same-origin", "https://book.example")),
            requestedSourceId = "missing",
        )
        assertEquals(BookUrlMatchOutcome.NoMatch, outcome)
        assertFalse(outcome is BookUrlMatchOutcome.Matched)
        assertTrue(BookUrlSourceMatcher.fromRecord(SourceRecord("bad", "[]", 1, 1)) == null)
    }

    @Test
    fun `恶意回溯模式耗尽预算后快速放弃且不阻断后续正常书源`() {
        val hostile = source(
            "hostile",
            "https://other.example",
            """https://book\.example/book/\d+/(a+)+$""",
        )
        val normal = source(
            "normal",
            "https://other.example",
            """https://book\.example/book/\d+/.*""",
        )
        val url = "https://book.example/book/42/" + "a".repeat(80) + "!"
        val startedAt = System.nanoTime()

        val matched = BookUrlSourceMatcher.match(url, listOf(hostile, normal))

        val elapsedMs = (System.nanoTime() - startedAt) / 1_000_000
        assertTrue("正则预算应在 1000ms 内结束，实际 ${elapsedMs}ms", elapsedMs < 1_000)
        assertEquals(
            listOf("normal"),
            (matched as BookUrlMatchOutcome.Matched).candidates.map { it.id },
        )
    }

    @Test
    fun `安全预算不误伤常见长链接的完整匹配`() {
        val longUrlSource = source(
            "long-url",
            "https://other.example",
            """https://book\.example/books/\d+/.{1,4096}""",
        )
        val url = "https://book.example/books/42/" + "a".repeat(4096)

        val matched = BookUrlSourceMatcher.match(url, listOf(longUrlSource))

        assertEquals(
            listOf("long-url"),
            (matched as BookUrlMatchOutcome.Matched).candidates.map { it.id },
        )
    }
}
