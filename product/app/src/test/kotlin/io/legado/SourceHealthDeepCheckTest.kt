package io.legado

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import io.legado.rules.RuleRunner
import io.legado.source.SourceHealth

/**
 * 深度体检的判据：默认只跑搜索；开了 `deep` 就沿「第一条搜索结果 → 详情 → 目录 → 首章正文」
 * 往下走，停在第一个失败的环节，并把环节写进 `deepCheck`（界面上单独显示 `partial`）。
 *
 * 关键约束是**请求数**：深度体检等于把一个源从 1 次请求变成 4 次，所以默认必须不发多余请求。
 */
class SourceHealthDeepCheckTest {

    private val source = """{
        "bookSourceUrl":"https://source.example",
        "bookSourceName":"深度体检假源",
        "searchUrl":"https://source.example/search?keyword={{key}}",
        "ruleSearch":{"bookList":"$.data","name":"$.title","bookUrl":"/books/{{$.book_id}}"},
        "ruleBookInfo":{"init":"$.data","name":"$.title","author":"$.author","tocUrl":"https://source.example/toc"},
        "ruleToc":{"chapterList":"@css:.chapter","chapterName":"@css:a@text","chapterUrl":"@css:a@href"},
        "ruleContent":{"content":"@css:#content@text"}
    }"""

    private val searchHits = """{"data":[{"book_id":"1","title":"甲"}]}"""
    private val detailsBody = """{"data":{"title":"甲","author":"乙"}}"""
    private val tocBody = """<html><body><div class="chapter"><a href="/c/1">第一章</a></div></body></html>"""
    private val contentBody = """<html><body><div id="content">正文第一段</div></body></html>"""

    /** 四个入口按 URL 分发；`override` 让单个用例改坏某一环。 */
    private fun fetcher(
        fetched: MutableList<String>,
        details: String = detailsBody,
        toc: String = tocBody,
        content: String = contentBody,
    ): (String) -> String = { url ->
        fetched += url
        when {
            url.contains("/search") -> searchHits
            url.contains("/toc") -> toc
            url.contains("/c/") -> content
            url.contains("/books/") -> details
            else -> error("未预期的抓取地址：$url")
        }
    }

    @Test
    fun `deep is off by default and only the search request is made`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner(fetcher(fetched)))
        val result = health.probe("https://source.example", "深度体检假源", source, "都市")

        assertEquals("默认不能多打请求", 1L, fetched.size.toLong())
        assertNull("没开 deep 不该有深度结论", result.deepCheck)
        assertEquals("valid", result.statusCategory)
    }

    @Test
    fun `deep check walks details toc and first chapter`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner(fetcher(fetched)))
        val result = health.probe("https://source.example", "深度体检假源", source, "都市", deep = true)

        assertEquals("搜索 + 详情 + 目录 + 正文", 4L, fetched.size.toLong())
        val deep = result.deepCheck!!
        assertTrue("三环都过: ${deep.error}", deep.ok)
        assertEquals("content", deep.stage)
        assertEquals("valid", result.statusCategory)
        assertTrue(result.ok)
        assertTrue("结论要写清三环都过: ${result.error}", result.error!!.contains("均通过"))
        assertTrue("深度体检的耗时也要算进去: ${result.latencyMs}", result.latencyMs >= 0)
    }

    @Test
    fun `a details failure stops at the details stage`() = runBlocking {
        val health = SourceHealth(
            RuleRunner { url ->
                if (url.contains("/books/")) error("详情页打不开") else searchHits
            },
        )
        val result = health.probe("https://source.example", "深度体检假源", source, "都市", deep = true)

        val deep = result.deepCheck!!
        assertFalse(deep.ok)
        assertEquals("details", deep.stage)
        assertEquals("partial", result.statusCategory)
        assertFalse(result.ok)
        assertTrue("要说清失败在哪一环: ${result.error}", result.error!!.contains("详情页解析"))
        assertTrue("原始异常要带出来: ${deep.error}", deep.error!!.contains("详情页打不开"))
    }

    @Test
    fun `an empty toc is a failure of its own`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner(fetcher(fetched, toc = "<html><body>没有章节</body></html>")))
        val result = health.probe("https://source.example", "深度体检假源", source, "都市", deep = true)

        val deep = result.deepCheck!!
        assertFalse(deep.ok)
        assertEquals("toc", deep.stage)
        assertEquals("partial", result.statusCategory)
        assertTrue("要说明目录为空: ${deep.error}", deep.error!!.contains("目录"))
        assertEquals("目录为空后不该再抓正文", 3L, fetched.size.toLong())
    }

    @Test
    fun `a blank first chapter is a failure of its own`() = runBlocking {
        val fetched = mutableListOf<String>()
        val health = SourceHealth(RuleRunner(fetcher(fetched, content = "<html><body><div id=\"content\"></div></body></html>")))
        val result = health.probe("https://source.example", "深度体检假源", source, "都市", deep = true)

        val deep = result.deepCheck!!
        assertFalse(deep.ok)
        assertEquals("content", deep.stage)
        assertEquals("partial", result.statusCategory)
        assertTrue("要说明正文为空: ${deep.error}", deep.error!!.contains("正文"))
    }
}
