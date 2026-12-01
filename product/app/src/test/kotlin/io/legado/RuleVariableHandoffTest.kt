package io.legado

import io.legado.rules.RuleRunner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 详情阶段 `@put` 的变量必须传到目录阶段。
 *
 * 上游把变量表挂在书这一级的 `RuleData` 上（`model/analyzeRule/RuleData.kt`），
 * 所以「详情 put、目录 get」天然合法。我们原来只在详情结束时回灌**搜索阶段**的变量：
 *
 *     rememberRuleData(tocUrl, recallRuleData(bookUrl))   // 缺 root.snapshotVariables()
 *
 * 漫画源正是这个形态（`ruleBookInfo.name` 里 put cid，`ruleToc.chapterUrl` 里 get cid），
 * 变量丢了就拼出 `comic_id=&chapter_id=…`，上游回 422，界面只看到「上游返回 HTTP 422」。
 *
 * 用 responseFetcher 注入假响应，不碰网络。
 */
class RuleVariableHandoffTest {

    private val bookPayload = """{"name":"测试书","id":100,"chapters":[{"title":"第一章","url":"/c1"}]}"""

    private val source = """
        {
          "bookSourceUrl":"https://handoff.example",
          "bookSourceName":"变量传递测试",
          "ruleBookInfo":{ "name":"$.name@put:{cid:$.id}" },
          "ruleToc":{ "chapterList":"$.chapters", "chapterName":"$.title",
                      "chapterUrl":"https://c.example/ch?cid=@get:{cid}&path={{$.url}}" }
        }
    """.trimIndent()

    /** 任何地址都回同一份 JSON：详情与目录读的是同一个 bookUrl。 */
    private fun runner() = RuleRunner({ _ -> bookPayload })

    @Test
    fun `详情阶段 put 的变量在目录阶段能 get 到`() {
        val runner = runner()
        val bookUrl = "https://handoff.example/book/1"
        val details = runner.details(source, bookUrl)
        assertEquals("测试书", details.name)

        val chapters = runner.chapters(source, details.tocUrl)
        assertEquals(1, chapters.size)
        assertTrue(
            "目录 URL 里应带上详情阶段 put 的 cid，实际：${chapters[0].url}",
            chapters[0].url.contains("cid=100"),
        )
        assertTrue("章内路径也要能取到：${chapters[0].url}", chapters[0].url.contains("path=/c1"))
    }

    @Test
    fun `搜索阶段 put 的变量仍然能传到目录（不回归）`() {
        // 这条守住原来的能力：搜索 @put → 目录 @get
        val searchable = """
            {
              "bookSourceUrl":"https://handoff.example",
              "bookSourceName":"搜索变量测试",
              "searchUrl":"https://handoff.example/search?key={{key}}",
              "ruleSearch":{ "bookList":"$.list", "name":"$.name", "bookUrl":"$.url@put:{bid:$.id}" },
              "ruleToc":{ "chapterList":"$.chapters", "chapterName":"$.title",
                          "chapterUrl":"https://c.example/ch?bid=@get:{bid}" }
            }
        """.trimIndent()
        val runner = RuleRunner({ url ->
            when {
                url.contains("/search") -> """{"list":[{"name":"书","url":"/b/1","id":42}]}"""
                else -> """{"chapters":[{"title":"第一章","url":"/c1"}]}"""
            }
        })
        runner.search(searchable, "测试")
        val chapters = runner.chapters(searchable, "https://handoff.example/b/1")
        assertEquals(1, chapters.size)
        assertTrue("搜索阶段 put 的 bid 应仍在：${chapters[0].url}", chapters[0].url.contains("bid=42"))
    }

    @Test
    fun `正文分页之间 @put 的章节变量能传到下一页`() {
        val source = """{
          "bookSourceUrl":"https://content-vars.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        val fetched = mutableListOf<String>()
        val runner = RuleRunner { url ->
            fetched += url
            when {
                url.endsWith("/book/1") -> """{"name":"测试书","token":"BASE"}"""
                url.endsWith("/page/1") -> """{"next":"/page/2","token":"ABC"}"""
                url.endsWith("/page/2") -> """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://content-vars.example/book/1"
        runner.details(source, bookUrl)
        fetched.clear()

        val result = runner.content(source, "https://content-vars.example/page/1", bookUrl = bookUrl)

        assertEquals(listOf("https://content-vars.example/page/1", "https://content-vars.example/page/2"), fetched)
        assertEquals("BASE\n\nABC", result.content)
    }

    @Test
    fun `正文 JS book putVariable 能供下一页模板取值使用`() {
        val source = """{
          "bookSourceUrl":"https://content-book-vars.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "nextContentUrl":"<js>book.putVariable('token', 'ABC'); '/page/2'</js>"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> """{"name":"测试书","token":"BASE"}"""
                url.endsWith("/page/1") -> """{}"""
                url.endsWith("/page/2") -> """{}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://content-book-vars.example/book/1"
        runner.details(source, bookUrl)

        val result = runner.content(source, "https://content-book-vars.example/page/1", bookUrl = bookUrl)

        assertEquals("BASE\n\nABC", result.content)
    }

    @Test
    fun `章节变量跨次读取保留且不会污染其他章节`() {
        val source = """{
          "bookSourceUrl":"https://chapter-vars.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        var chapterOneCalls = 0
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> """{"name":"测试书","token":"BASE"}"""
                url.endsWith("/chapter/1") -> if (chapterOneCalls++ == 0) {
                    """{"next":"","token":"A"}"""
                } else {
                    """{"next":""}"""
                }
                url.endsWith("/chapter/2") -> """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://chapter-vars.example/book/1"
        val chapterOneUrl = "https://chapter-vars.example/chapter/1"
        runner.details(source, bookUrl)

        assertEquals("BASE", runner.content(source, chapterOneUrl, bookUrl = bookUrl).content)
        assertEquals("BASE", runner.content(source, "https://chapter-vars.example/chapter/2", bookUrl = bookUrl).content)
        assertEquals("A", runner.content(source, chapterOneUrl, bookUrl = bookUrl).content)
        assertEquals("BASE", runner.content(source, chapterOneUrl, bookUrl = bookUrl).content)
    }

    @Test
    fun `同值章节 put 仍覆盖后续书籍变量`() {
        val source = """{
          "bookSourceUrl":"https://same-value-vars.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        var detailCalls = 0
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> if (detailCalls++ == 0) {
                    """{"name":"测试书","token":"BASE"}"""
                } else {
                    """{"name":"测试书","token":"NEW"}"""
                }
                url.endsWith("/chapter/1") -> """{"next":"","token":"BASE"}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://same-value-vars.example/book/1"
        val chapterUrl = "https://same-value-vars.example/chapter/1"
        runner.details(source, bookUrl)

        assertEquals("BASE", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
        runner.details(source, bookUrl)
        assertEquals("BASE", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
    }

    @Test
    fun `末页清空章节变量后标题不沿用第一页旧值`() {
        val source = """{
          "bookSourceUrl":"https://title-vars.example",
          "ruleContent":{
            "content":"正文{{token}}",
            "title":"标题@get:{token}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/page/1") -> """{"next":"/page/2","token":"FIRST"}"""
                url.endsWith("/page/2") -> """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }

        val result = runner.content(source, "https://title-vars.example/page/1", bookUrl = "https://title-vars.example/book/1")

        assertEquals("正文\n\n正文FIRST", result.content)
        assertEquals("标题", result.title)
    }

    /** 上游 `AnalyzeRule.get`: 章节空串回退书级，不是屏蔽书级。 */
    @Test
    fun `章节变量清空后 @get 回退书级变量`() {
        val source = """{
          "bookSourceUrl":"https://clear-fallback.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"正文@get:{token}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        var calls = 0
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> """{"name":"测试书","token":"BASE"}"""
                url.endsWith("/chapter/1") -> if (calls++ == 0) """{"next":"","token":"A"}""" else """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://clear-fallback.example/book/1"
        val chapterUrl = "https://clear-fallback.example/chapter/1"
        runner.details(source, bookUrl)

        // 第一次：书级；第二次：章节 A 覆盖；第三次：章节被清空，回退书级
        assertEquals("正文BASE", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
        assertEquals("正文A", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
        assertEquals("正文BASE", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
    }

    /** `{{token}}` 是变量引用，不能把页面 JSON 里的同名裸键当成它的值。 */
    @Test
    fun `页面 JSON 裸键不会被下一页当作模板变量读取`() {
        val source = """{
          "bookSourceUrl":"https://bare-key.example",
          "ruleContent":{
            "content":"正文{{token}}",
            "nextContentUrl":"$.next"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/page/1") -> """{"next":"/page/2","token":"FIRST"}"""
                url.endsWith("/page/2") -> """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        assertEquals("正文\n\n正文", runner.content(source, "https://bare-key.example/page/1").content)
    }

    /** 正文用页首快照，标题用章末快照；两者可以不同，这是有意时序。 */
    @Test
    fun `正文用页首快照而标题用章末快照`() {
        val source = """{
          "bookSourceUrl":"https://timing.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "title":"标题@get:{token}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> """{"name":"测试书","token":"BASE"}"""
                url.endsWith("/page/1") -> """{"next":"/page/2","token":"A"}"""
                url.endsWith("/page/2") -> """{"next":"","token":"A"}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookUrl = "https://timing.example/book/1"
        runner.details(source, bookUrl)

        val result = runner.content(source, "https://timing.example/page/1", bookUrl = bookUrl)
        // 正文第 1 页用页首快照（此时章变量还没 put，取书级 BASE）；标题用章末快照（A）。
        assertEquals("BASE\n\nA", result.content)
        assertEquals("标题A", result.title)
    }

    /** 标题里的 @put 发生在页快照之后，必须被收集并落盘。 */
    @Test
    fun `标题中的 @put 能持久化到下次读取`() {
        val source = """{
          "bookSourceUrl":"https://title-put.example",
          "ruleContent":{
            "content":"正文@get:{t}",
            "title":"标题@put:{t:$.token}"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/chapter/1") -> """{"token":"FIRST"}"""
                else -> error("unexpected url: $url")
            }
        }
        val chapterUrl = "https://title-put.example/chapter/1"
        val bookUrl = "https://title-put.example/book/1"

        assertEquals("正文", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
        assertEquals("正文FIRST", runner.content(source, chapterUrl, bookUrl = bookUrl).content)
    }

    /** 章节变量必须按 bookUrl 隔离，不能跨书串。 */
    @Test
    fun `章节变量按 bookUrl 隔离开`() {
        val source = """{
          "bookSourceUrl":"https://cross-book.example",
          "ruleBookInfo":{"name":"$.name@put:{token:$.token}"},
          "ruleContent":{
            "content":"{{token}}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/book/1") -> """{"name":"书甲","token":"A"}"""
                url.endsWith("/book/2") -> """{"name":"书乙","token":"B"}"""
                url.endsWith("/chapter/1") -> """{"next":"","token":"FROM_A"}"""
                url.endsWith("/chapter/2") -> """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        val bookA = "https://cross-book.example/book/1"
        val bookB = "https://cross-book.example/book/2"
        runner.details(source, bookA)
        runner.details(source, bookB)

        // 书甲的章节写入 FROM_A；书乙读取时不能看到它
        runner.content(source, "https://cross-book.example/chapter/1", bookUrl = bookA)
        assertEquals("B", runner.content(source, "https://cross-book.example/chapter/2", bookUrl = bookB).content)
    }

    /** bookUrl 缺失时无法区分书，宁可不落章节缓存，也不能让两本书串变量。 */
    @Test
    fun `bookUrl 缺失时章节变量不落缓存`() {
        val source = """{
          "bookSourceUrl":"https://no-book-url.example",
          "ruleContent":{
            "content":"正文{{token}}",
            "nextContentUrl":"$.next@put:{token:$.token}"
          }
        }"""
        var calls = 0
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/chapter/1") -> if (calls++ == 0) """{"next":"","token":"A"}""" else """{"next":""}"""
                else -> error("unexpected url: $url")
            }
        }
        val chapterUrl = "https://no-book-url.example/chapter/1"

        assertEquals("正文", runner.content(source, chapterUrl, bookName = "书甲").content)
        assertEquals("正文", runner.content(source, chapterUrl, bookName = "书乙").content)
    }

    /** 收窄语义不能误伤 `{{$.path}}` 与带点上下文。 */
    @Test
    fun `模板中的 JSONPath 与 book 上下文保持原语义`() {
        val source = """{
          "bookSourceUrl":"https://template-keep.example",
          "ruleContent":{
            "content":"{{$.token}}|{{book.name}}"
          }
        }"""
        val runner = RuleRunner { url ->
            when {
                url.endsWith("/chapter/1") -> """{"token":"FIRST","book":{"name":"书名"}}"""
                else -> error("unexpected url: $url")
            }
        }
        assertEquals("FIRST|书名", runner.content(
            source, "https://template-keep.example/chapter/1", bookName = "书名",
        ).content)
    }
}
