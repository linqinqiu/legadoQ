package io.legado

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.net.ssl.SSLHandshakeException
import java.net.UnknownHostException
import io.legado.rules.RuleRunner
import io.legado.rules.RuleExecutionException
import io.legado.source.SourceHealth

/**
 * 体检判据的回归锁：结论必须来自「实跑搜索能否解析出条目」，
 * 失败原因要分档（连不上 / 证书 / 零结果 / 结构错误），不许再一律压成 failed。
 */
class SourceHealthTest {

    private fun source(
        extra: String = "",
        bookSourceUrl: String = "https://source.example",
        searchUrl: String = "/search?keyword={{key}}&pi={{page}}",
    ) = """{
        "bookSourceUrl":"$bookSourceUrl",
        "searchUrl":"$searchUrl",
        "ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/books/{{$.book_id}}"$extra}
    }"""

    private val hits = """{"data":[{"book_id":"1","title":"甲"}]}"""

    @Test
    fun `grades a source as valid when the search actually parses entries`() = runBlocking {
        val health = SourceHealth(RuleRunner { hits })
        val result = health.probe("https://source.example", "假源", source(), "都市")
        assertEquals("valid", result.statusCategory)
        assertTrue(result.ok)
        assertTrue("结论里要写清搜到了几条: ${result.error}", result.error!!.contains("1 条"))
    }

    @Test
    fun `a valid source with a utf-8 bom is still checked normally`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner { url -> fetched += url; hits })
        val result = health.probe("https://source.example", "带 BOM 的源", "\uFEFF" + source(), "都市")

        assertEquals("带 BOM 的合法源仍应实跑搜索", 1L, fetched.size.toLong())
        assertEquals("valid", result.statusCategory)
        assertTrue(result.ok)
    }

    @Test
    fun `a non-http source still searches but cannot be fully validated`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner { url -> fetched += url; hits })
        val result = health.probe(
            "local-source", "本地规则源",
            source(bookSourceUrl = "local://check-source", searchUrl = "https://search.example/search?keyword={{key}}"),
            "都市",
        )

        assertEquals("只应实跑搜索，不应另探源地址", 1L, fetched.size.toLong())
        assertTrue("请求应是绝对搜索地址: $fetched", fetched.single().startsWith("https://search.example/"))
        assertEquals("uncheckable", result.statusCategory)
        assertFalse(result.ok)
        assertTrue("结论要说明源地址不是 HTTP: ${result.error}", result.error!!.contains("不是 HTTP"))
        assertTrue("搜索成功的事实仍要保留: ${result.error}", result.error!!.contains("1 条"))
    }

    @Test
    fun `non-http sources keep search failures instead of hiding them as uncheckable`() = runBlocking {
        val raw = source(bookSourceUrl = "file:///books/source.json", searchUrl = "https://search.example/search?keyword={{key}}")

        val empty = SourceHealth(RuleRunner { """{"data":[]}""" }).probe("file-source", "文件源", raw, "都市")
        assertEquals("empty", empty.statusCategory)
        assertFalse(empty.ok)

        val dns = SourceHealth(RuleRunner { throw UnknownHostException("search.example") })
            .probe("file-source", "文件源", raw, "都市")
        assertEquals("unreachable", dns.statusCategory)
        assertFalse(dns.ok)
    }

    @Test
    fun `malformed http source urls are broken before any search request`() = runBlocking {
        var calls = 0
        val health = SourceHealth(RuleRunner { calls++; hits })

        for (url in listOf("http://[", "https://", "http:///missing-host")) {
            val result = health.probe(
                url, "畸形地址",
                source(bookSourceUrl = url, searchUrl = "https://search.example/search?keyword={{key}}"),
                "都市",
            )
            assertEquals(url, "broken", result.statusCategory)
            assertFalse(url, result.ok)
        }
        assertEquals("畸形源地址不应发出搜索请求", 0, calls)
    }

    @Test
    fun `a source that answers but parses nothing is empty, not dead`() = runBlocking {
        val health = SourceHealth(RuleRunner { """{"data":[]}""" })
        val result = health.probe("https://source.example", "假源", source(), "都市")
        assertEquals("empty", result.statusCategory)
        assertFalse(result.ok)
    }

    @Test
    fun `connection failures keep their own cause instead of a generic failed`() = runBlocking {
        val dns = SourceHealth(RuleRunner { throw UnknownHostException("source.example") })
            .probe("https://source.example", "假源", source(), "都市")
        assertEquals("unreachable", dns.statusCategory)

        val tls = SourceHealth(RuleRunner { throw SSLHandshakeException("PKIX path building failed") })
            .probe("https://source.example", "假源", source(), "都市")
        assertEquals("tls", tls.statusCategory)
    }

    /**
     * 限流（429 / 站点节奏太勤）是「你来得太急」，不是站点死、不是规则坏：
     * 单独一档 `rate_limited`，不许被一键停用圈进 bad。这是审计点名的误杀路径。
     */
    @Test
    fun `a 429 upstream answers as rate_limited, not broken or blocked`() = runBlocking {
        val health = SourceHealth(RuleRunner { throw RuleExecutionException("上游返回 HTTP 429") })
        val result = health.probe("https://source.example", "假源", source(), "都市")
        assertEquals("rate_limited", result.statusCategory)
        assertFalse(result.ok)
    }

    @Test
    fun `a too-many-requests hint is rate_limited`() = runBlocking {
        val health = SourceHealth(RuleRunner { throw RuleExecutionException("上游返回 HTTP 429 Too Many Requests") })
        val result = health.probe("https://source.example", "假源", source(), "都市")
        assertEquals("rate_limited", result.statusCategory)
    }

    @Test
    fun `a local concurrent-rate wait budget blowup is rate_limited`() = runBlocking {
        val health = SourceHealth(
            RuleRunner { throw RuleExecutionException("书源并发率限制：需等待 3000 毫秒，已超出本次等待预算 0 毫秒（concurrentRate=5/10000）") },
        )
        val result = health.probe("https://source.example", "假源", source(), "都市")
        assertEquals("rate_limited", result.statusCategory)
    }

    @Test
    fun `401 and 403 stay blocked, 5xx and rule errors stay broken`() = runBlocking {
        val unauthorized = SourceHealth(RuleRunner { throw RuleExecutionException("上游返回 HTTP 401") })
            .probe("https://source.example", "假源", source(), "都市")
        assertEquals("blocked", unauthorized.statusCategory)

        val forbidden = SourceHealth(RuleRunner { throw RuleExecutionException("上游返回 HTTP 403") })
            .probe("https://source.example", "假源", source(), "都市")
        assertEquals("blocked", forbidden.statusCategory)

        val serverError = SourceHealth(RuleRunner { throw RuleExecutionException("上游返回 HTTP 500") })
            .probe("https://source.example", "假源", source(), "都市")
        assertEquals("broken", serverError.statusCategory)
    }

    @Test
    fun `prefers the source's own checkKeyWord over the caller's keyword`() = runBlocking {
        var fetched = ""
        val health = SourceHealth(RuleRunner { url -> fetched = url; hits })
        health.probe("https://source.example", "假源", source(",\"checkKeyWord\":\"灵魔\""), "都市")
        assertTrue("应该用源自带的测试词「灵魔」: $fetched", fetched.contains("%E7%81%B5%E9%AD%94"))
    }

    @Test
    fun `a source that fails structure never reaches the network`() = runBlocking {
        var calls = 0
        val health = SourceHealth(RuleRunner { calls++; hits })
        val result = health.probe("https://source.example", "坏源", """{"bookSourceName":""}""", "都市")
        assertEquals("invalid", result.statusCategory)
        assertEquals(0, calls)
    }

    /**
     * 「书源的体检当前出了问题」（用户 2026-10-03）。本机实测：5,574 个源里 652 个顶层
     * `searchUrl` 是空的（`ruleSearch.url` 全库皆空 —— Legado 把搜索地址放在顶层），
     * 以前让 `runner.search()` 抛「该书源未配置 searchUrl」，`classify()` 落到 else → `broken`
     * → 界面「连不上」→ 被「一键停用 / 一键删除」圈走。一个请求都没发过的源不该叫"连不上"。
     */
    @Test
    fun `a source without a search url is not reported as unreachable`() = runBlocking {
        var calls = 0
        val health = SourceHealth(RuleRunner { calls++; hits })

        val exploreOnly = health.probe(
            "https://source.example", "只有发现页",
            """{"bookSourceUrl":"https://source.example","exploreUrl":"分类::/cat/{{cat}}"}""", "都市",
        )
        assertEquals("explore_only", exploreOnly.statusCategory)
        assertFalse(exploreOnly.ok)
        assertTrue("要说清它还能浏览: ${exploreOnly.error}", exploreOnly.error!!.contains("发现页"))

        val useless = health.probe("https://source.example", "什么都没配", """{"bookSourceUrl":"https://source.example"}""", "都市")
        assertEquals("no_search", useless.statusCategory)

        assertEquals("两类都不该发出网络请求", 0, calls)
    }
}
