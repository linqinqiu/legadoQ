package io.legado

import org.junit.Assert.*
import org.junit.Test
import io.legado.rules.RuleRunner

class RuleRunnerExtendedTest {

    @Test
    fun `css selector translation for class and tag ordinals and negations`() {
        val html = """
            <div class="content">
                <div class="header">标题</div>
                <div class="item"><a href="/book/1">项目 1</a></div>
                <div class="item"><a href="/book/2">项目 2</a></div>
                <div class="item"><a href="/book/3">项目 3</a></div>
                <p class="intro">简介文字</p>
                <a class="chapter" href="/ch/1">第一章</a>
                <a class="chapter" href="/ch/2">第二章</a>
            </div>
        """.trimIndent()

        val sourceJson = """{
            "bookSourceUrl": "https://css.example",
            "searchUrl": "/search?k={{key}}",
            "ruleSearch": {
                "bookList": ".content .item",
                "name": "a@text",
                "bookUrl": "a@href"
            },
            "ruleBookInfo": {
                "name": "class.header@text",
                "intro": "p.intro@text",
                "tocUrl": "/toc"
            },
            "ruleToc": {
                "chapterList": "a.chapter",
                "chapterName": "text",
                "chapterUrl": "href"
            },
            "ruleContent": {
                "content": ".content@html"
            }
        }"""

        val runner = RuleRunner { _ -> html }
        val searchResults = runner.search(sourceJson, "测试")
        assertEquals(3, searchResults.size)
        assertEquals("项目 1", searchResults[0].name)
        assertEquals("https://css.example/book/1", searchResults[0].bookUrl)

        val details = runner.details(sourceJson, "https://css.example/book/1")
        assertEquals("标题", details.name)
        assertEquals("简介文字", details.intro)

        val chapters = runner.chapters(sourceJson, "https://css.example/toc")
        assertEquals(2, chapters.size)
        assertEquals("第一章", chapters[0].title)
        assertEquals("https://css.example/ch/1", chapters[0].url)
    }

    @Test
    fun `rule runner content fallback when extracted text is short but paragraph tags exist`() {
        // 段落兜底有 200 字下限（PARAGRAPH_FALLBACK_MIN_CHARS，6b037a7）：候选产出必须达到
        // max(200, 3×规则输出) 才算救场。五段合计必须 ≥ 200 字，否则兜底被正确拒绝，
        // 断言反而因「未提取到内容」抛异常。
        val html = """
            <html>
            <body>
                <div id="content"></div>
                <p>第一段：天地初开，混沌未分，鸿蒙之中清浊未辨，万物尚未成形，岁月无从计数。</p>
                <p>第二段：盘古生于其中，沉睡万八千岁，一朝醒转，见四下昏昧，遂挥斧而立，辟开天地。</p>
                <p>第三段：天地开辟之后，阳清之气上浮为天，每日升高一丈，苍茫辽远，星辰由此渐渐铺陈开来。</p>
                <p>第四段：阴浊之气下沉为地，每日亦厚一丈，山川河岳从此各得其位，草木禽兽随之而生。</p>
                <p>第五段：盘古在其中一日九变，神于天而圣于地，其身躯终化为山岳江河，滋养后世万灵。</p>
                <p>按←键返回上一页</p>
            </body>
            </html>
        """.trimIndent()

        val sourceJson = """{
            "bookSourceUrl": "https://p.example",
            "ruleContent": {
                "content": "#content@text"
            }
        }"""

        val runner = RuleRunner { _ -> html }
        val content = runner.content(sourceJson, "https://p.example/c1")
        assertTrue(content.content.contains("第一段"))
        assertTrue(content.content.contains("第五段"))
        assertFalse(content.content.contains("按←键返回"))
    }

    @Test
    fun `js source runner with full lifecycle search, details, chapters, content`() {
        val jsSource = """{
            "bookSourceUrl": "https://js.example",
            "mainJs": "function search(k, p) { return [{ name: 'JS书名:' + k, author: 'JS作者', bookUrl: 'https://js.example/book/1', coverUrl: 'https://js.example/c.jpg', intro: 'JS简介' }]; }\nfunction getBookInfo(b) { return { name: 'JS书名', author: 'JS作者', intro: 'JS详细简介', tocUrl: 'https://js.example/toc' }; }\nfunction getChapters(t) { return [{ title: 'JS第一章', url: 'https://js.example/c1' }, { title: 'JS第二章', url: 'https://js.example/c2' }]; }\nfunction getContent(c, b, p) { return 'JS正文内容：大道至简。'; }"
        }"""

        val runner = RuleRunner()
        val results = runner.search(jsSource, "仙侠")
        assertEquals(1, results.size)
        assertEquals("JS书名:仙侠", results[0].name)

        val details = runner.details(jsSource, "https://js.example/book/1")
        assertEquals("JS书名", details.name)
        assertEquals("https://js.example/toc", details.tocUrl)

        val chapters = runner.chapters(jsSource, "https://js.example/toc")
        assertEquals(2, chapters.size)
        assertEquals("JS第一章", chapters[0].title)

        val content = runner.content(jsSource, "https://js.example/c1")
        assertEquals("JS正文内容：大道至简。", content.content)
    }

    /**
     * `contentBatch` 的边界（研究-R04B §3 J-3）：字段**透传**进 JS，但**不执行**。
     *
     * 上游 2026-09-07 引入批量取正文（`BatchContentContext` + `java.cacheContent(chapter, content)`），
     * 本服务端没有对应执行点。把现状钉成判据，是为了防止两种回归：
     * 1. 有人顺手补了 `java.cacheContent` 却没实现回存 —— 源作者会以为批量生效了；
     * 2. 有人「清理无用字段」时把 `source.ruleContent.contentBatch` 摘掉 —— 已导出的源读不到自己的配置。
     * 导入侧的点名告警见 `SourceCodecTest`。
     */
    @Test
    fun `contentBatch is passed through to JS but cacheContent is not implemented`() {
        val source = """{
            "bookSourceUrl": "https://batch-probe.example",
            "bookSourceName": "批量透传探针",
            "ruleContent": {
                "content": "@js: 'cacheContent=' + (typeof java.cacheContent) + '|batch=' + String(source.ruleContent.contentBatch) + '|max=' + String(source.ruleContent.maxBatchSize)",
                "contentBatch": "batch-rule-text",
                "maxBatchSize": 3
            }
        }"""

        val content = RuleRunner { "<html><body><p>正文</p></body></html>" }
            .content(source, "https://batch-probe.example/ch/1")

        assertEquals("cacheContent=undefined|batch=batch-rule-text|max=3", content.content)
    }
}
