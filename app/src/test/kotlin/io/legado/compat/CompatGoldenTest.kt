package io.legado.compat

import io.legado.model.SourceLoginUiItem
import io.legado.rules.RuleRunner
import io.legado.rules.checkLoginStatus
import io.legado.rules.executeLoginAction
import io.legado.rules.executeLoginUiActionV2
import io.legado.rules.loginUiVersion
import io.legado.rules.parseLoginUi
import io.legado.rules.renderLoginUiV2
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * compat 金标准回归：固定输入 → 固定输出，锁住规则引擎六条链路当前行为。
 *
 * 骨架依据：`21` §4（S-1 采纳 L1–L4 分层断言）、`09` §2.2（8 条链路各 ≥1 样本）。
 * 本类覆盖现有 6 类 golden（search/details/chapters/content/rss/login×2）；
 * 补充样本（xpath / regex-allinone / js-list / putget-lifecycle / toc-paging / image-decode，见 `14` §5）
 * 在阶段 2 后续提交中逐个加入，每加一个 case 不改任何规则实现。
 *
 * 冻结口径（同原 GoldenRuleTest）：`expected.json` 是人工确认的期望，不是自动录制的当前输出；
 * 改引擎后本测试必须**先绿**才允许提交（08 D-5）。
 */
class CompatGoldenTest {

    private val h = CompatHarness

    @Test
    fun `search 链路：CSS 列表与字段提取（L2 结构化字段）`() {
        val dir = "rule-golden/search-css"
        val source = h.fixture("$dir/source.json")
        val page = h.fixture("$dir/page.html")
        val expected = h.expected("$dir/expected.json")

        val requested = mutableListOf<String>()
        val runner = RuleRunner({ url -> requested += url; page })

        val actual = runner.search(source, "测试")

        h.assertRequestedSingle("search", "https://golden.example/search?q=", requested)
        val items = expected.getValue("items").jsonArray
        assertEquals("条数应与金标准一致", expected.getValue("count").jsonPrimitive.int, actual.size)
        assertEquals("expected 自身条数应一致", items.size, actual.size)
        items.forEachIndexed { i, el ->
            val item = el.jsonObject
            h.assertFieldEquals("search", i, "name", item.getValue("name").jsonPrimitive.content, actual[i].name)
            h.assertFieldEquals("search", i, "author", item.getValue("author").jsonPrimitive.content, actual[i].author)
            h.assertFieldEquals("search", i, "bookUrl", item.getValue("bookUrl").jsonPrimitive.content, actual[i].bookUrl)
        }
    }

    @Test
    fun `details+toc 链路：JSON 规则与字段提取（L2）`() {
        val dir = "rule-golden/details-toc-json"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val routes = mapOf(
            "https://golden.example/book/1" to h.fixture("$dir/book.json"),
            "https://golden.example/toc/1" to h.fixture("$dir/toc.json"),
        )
        val runner = RuleRunner({ url -> routes[url] ?: error("未预期请求：$url") })

        val details = runner.details(source, "https://golden.example/book/1")
        assertEquals("详情书名", expected.getValue("name").jsonPrimitive.content, details.name)
        assertEquals("详情作者", expected.getValue("author").jsonPrimitive.content, details.author)
        assertEquals("目录地址", expected.getValue("tocUrl").jsonPrimitive.content, details.tocUrl)

        val chapters = runner.chapters(source, details.tocUrl)
        val expectedChapters = expected.getValue("chapters").jsonArray
        assertEquals("章数应与金标准一致", expectedChapters.size, chapters.size)
        expectedChapters.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 章标题", item.getValue("title").jsonPrimitive.content, chapters[i].title)
            assertEquals("第 ${i + 1} 章地址", item.getValue("url").jsonPrimitive.content, chapters[i].url)
        }
    }

    /**
     * 目录元数据的**规则取值**路径（不是 formatJs 改写）：isVolume / isVip / isPay / updateTime。
     * 此前只覆盖 formatJs，三件套规则零判据；isPay 连实现都没有（与 isVip 不对称）。
     */
    @Test
    fun `toc 目录元数据：isVolume、isVip、isPay、updateTime 规则取值（L2）`() {
        val dir = "rule-golden/toc-metadata-json"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val tocUrl = expected.getValue("tocUrl").jsonPrimitive.content
        val runner = h.offlineRunner(mapOf(tocUrl to h.fixture("$dir/toc.json")))

        val chapters = runner.chapters(source, tocUrl)

        val expectedChapters = expected.getValue("chapters").jsonArray
        assertEquals("章数应与金标准一致", expectedChapters.size, chapters.size)
        expectedChapters.forEachIndexed { i, el ->
            val item = el.jsonObject
            val chapter = chapters[i]
            assertEquals("第 ${i + 1} 章标题", item.getValue("title").jsonPrimitive.content, chapter.title)
            assertEquals("第 ${i + 1} 章地址", item.getValue("url").jsonPrimitive.content, chapter.url)
            listOf("isVolume", "isVip", "isPay").forEach { field ->
                val actual = when (field) {
                    "isVolume" -> chapter.isVolume
                    "isVip" -> chapter.isVip
                    else -> chapter.isPay
                }
                assertEquals(
                    "第 ${i + 1} 章 $field",
                    item.getValue(field).jsonPrimitive.content.toBoolean(),
                    actual,
                )
            }
            val expectedTime = item.getValue("updateTime")
            if (expectedTime is JsonNull) {
                assertNull("第 ${i + 1} 章 updateTime 应为 null", chapter.updateTime)
            } else {
                assertEquals("第 ${i + 1} 章 updateTime", expectedTime.jsonPrimitive.content, chapter.updateTime)
            }
        }
    }

    /**
     * `ruleContent.imageDecode`：二进制不进沙箱——`result` 是原图 Base64，脚本返回 data URL 也能解。
     *
     * 同时是 2026-12-09 缺陷的回归判据：`imageDecoder` 原来用 `string("ruleContent")` 取对象，
     * 永远拿到 null，等于所有源的 imageDecode 都被当成「没配」（字体加密站点的图原样返回）。
     */
    @Test
    fun `image-decode：原图 Base64 → JS → data URL 逐字节回环（L4）`() {
        val source = h.fixture("rule-golden/image-decode/source.json")
        val runner = RuleRunner { url -> error("image-decode 不应发起请求：$url") }
        val decoder = runner.imageDecoder(source) ?: error("书源配了 imageDecode，应能取到解密器")

        // ImageDecodeTest 用的同一段 PNG 头：只要字节原样回来，就说明 Base64 往返没被改动。
        val original = byteArrayOf(
            0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00,
        )
        h.assertBytesEquals("PNG 头 11 字节", original, decoder(original))
    }

    /**
     * `nextTocUrl` 链式翻页：顺序、`index` 连续、回环守卫与**请求序列**。
     *
     * 现有 `RuleRunnerTest` 只断言「三章都在」，既没断言顺序，也没断言只请求两次：
     * 改成「先抓完再排序」或回环守卫失效多抓一轮，它仍然通过。语料里 `nextTocUrl` 非空 1,515 源。
     */
    @Test
    fun `nexttoc-chain：翻页顺序、回环守卫与请求序列（L2 + L3）`() {
        val dir = "rule-golden/nexttoc-chain"
        val expected = h.expected("$dir/expected.json")
        val toc1 = expected.getValue("tocUrl").jsonPrimitive.content
        val toc2 = "https://pg.example/toc2"
        val requests = mutableListOf<String>()
        val runner = RuleRunner { url ->
            requests += url
            when (url) {
                toc1 -> h.fixture("$dir/toc1.html")
                toc2 -> h.fixture("$dir/toc2.html")
                else -> error("nexttoc-chain case 收到未预期请求：$url")
            }
        }

        val chapters = runner.chapters(h.fixture("$dir/source.json"), toc1)

        val expectedChapters = expected.getValue("chapters").jsonArray
        assertEquals("章数应与金标准一致", expectedChapters.size, chapters.size)
        expectedChapters.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 章标题", item.getValue("title").jsonPrimitive.content, chapters[i].title)
            assertEquals("第 ${i + 1} 章地址", item.getValue("url").jsonPrimitive.content, chapters[i].url)
            assertEquals("第 ${i + 1} 章 index 应连续", i, chapters[i].index)
        }
        assertEquals(
            "请求序列：第二页回环指回第一页，不得再抓一次",
            expected.getValue("requests").jsonArray.map { it.jsonPrimitive.content },
            requests,
        )
    }

    /**
     * AllInOne 正则列表（`:` 起头的列表规则）：一个条目 = 一次匹配的全部分组，字段规则写 `$1`/`$2`。
     *
     * 同一条链路上再钉 `&&` 是**多级正则**而不是并集：前一级把所有匹配整段拼起来交给下一级，
     * 条目分组只来自最后一级。语料里 `:` 起头的列表规则 35 条 / 34 源。
     */
    @Test
    fun `regex-allinone：冒号列表 + 分组 + 多级 &&（L2）`() {
        val dir = "rule-golden/regex-allinone"
        val expected = h.expected("$dir/expected.json")
        val tocUrl = expected.getValue("tocUrl").jsonPrimitive.content
        val expectedChapters = expected.getValue("chapters").jsonArray
        val requested = mutableListOf<String>()
        val runner = RuleRunner { url ->
            requested += url
            if (url == tocUrl) h.fixture("$dir/toc.html")
            else error("regex-allinone case 收到未预期请求：$url")
        }

        listOf("source.json", "source-multilevel.json").forEach { name ->
            val chapters = runner.chapters(h.fixture("$dir/$name"), tocUrl)
            assertEquals("$name 章数应与金标准一致", expectedChapters.size, chapters.size)
            expectedChapters.forEachIndexed { i, el ->
                val item = el.jsonObject
                assertEquals("$name 第 ${i + 1} 章标题", item.getValue("title").jsonPrimitive.content, chapters[i].title)
                assertEquals("$name 第 ${i + 1} 章地址", item.getValue("url").jsonPrimitive.content, chapters[i].url)
            }
        }
        assertEquals("两个源各请求一次目录，不重复", listOf(tocUrl, tocUrl), requested)
    }

    /**
     * 列表规则与字段规则都用**裸 XPath**（不带 `@xpath:` 前缀）：语料里列表 274 条、字段 1,284 条。
     *
     * 两种写法都要成立：`//a/text()`（绝对）与 `.//a/text()`（相对，见下一个 case）。
     * 曾经 `.//` 起头的规则被当成 CSS 选择器（`.//a` 当类名）取到 0 条 —— 症状是"整本书 0 章"。
     */
    @Test
    fun `xpath：列表与字段都用裸 XPath（L2）`() {
        val dir = "rule-golden/xpath"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val requested = mutableListOf<String>()
        val runner = RuleRunner { url ->
            requested += url
            if (url.startsWith("https://xpath.example/s?q=")) h.fixture("$dir/page.html")
            else error("xpath case 收到未预期请求：$url")
        }

        val found = runner.search(source, "测试")

        h.assertRequestedSingle("xpath 搜索", "https://xpath.example/s?q=", requested)
        val items = expected.getValue("items").jsonArray
        assertEquals("条数应与金标准一致", expected.getValue("count").jsonPrimitive.int, found.size)
        items.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 条 name", item.getValue("name").jsonPrimitive.content, found[i].name)
            assertEquals("第 ${i + 1} 条 bookUrl", item.getValue("bookUrl").jsonPrimitive.content, found[i].bookUrl)
        }
    }

    /**
     * 同一页、同样的结果，规则换成 `.//` 起头的**相对** XPath。
     *
     * 语料里 55 个裸 XPath 列表源有 4 个用 `.//`。它们以前落到 CSS 分支（`.//a` 被当类名），
     * Jsoup 选到 0 条 —— 不报错，只是整本书 0 章，从界面上看不出来是哪条规则的问题。
     * 这条判据钉的是「两种写法等价」，所以期望值直接复用绝对写法的 `expected.json`。
     */
    @Test
    fun `xpath：相对写法与绝对写法等价（L2）`() {
        val dir = "rule-golden/xpath"
        val source = h.fixture("$dir/source-relative.json")
        val expected = h.expected("$dir/expected.json")
        val runner = RuleRunner { url ->
            if (url.startsWith("https://xpath.example/s?q=")) h.fixture("$dir/page.html")
            else error("xpath 相对写法收到未预期请求：$url")
        }

        val found = runner.search(source, "测试")

        val items = expected.getValue("items").jsonArray
        assertEquals("`.//` 起头的列表规则也要选得出条目", expected.getValue("count").jsonPrimitive.int, found.size)
        items.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 条 name", item.getValue("name").jsonPrimitive.content, found[i].name)
            assertEquals("第 ${i + 1} 条 bookUrl", item.getValue("bookUrl").jsonPrimitive.content, found[i].bookUrl)
        }
    }

    /**
     * `bookList` 是 JS 时，脚本返回的 JSON 数组要逐项变成条目节点，字段规则再在节点上取**裸键**。
     *
     * 现有两条只测「`+@js:` 前缀被剥掉」与「脚本失败不返回整页」；这条路径退回「整串当 CSS」
     * 时症状是 0 条而不是报错，语料里 `bookList` 为 JS 的有 330 条、任一列表规则为 JS 的 773 源。
     */
    @Test
    fun `js-list：bookList 的 JS 数组 → 条目 → 裸键字段（L2）`() {
        val dir = "rule-golden/js-list"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val requested = mutableListOf<String>()
        val runner = RuleRunner { url ->
            requested += url
            if (url.startsWith("https://jslist.example/s?q=")) h.fixture("$dir/page.html")
            else error("js-list case 收到未预期请求：$url")
        }

        val found = runner.search(source, "测试")

        h.assertRequestedSingle("js-list 搜索", "https://jslist.example/s?q=", requested)
        val items = expected.getValue("items").jsonArray
        assertEquals("条数应与金标准一致", expected.getValue("count").jsonPrimitive.int, found.size)
        items.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 条 name", item.getValue("name").jsonPrimitive.content, found[i].name)
            assertEquals("第 ${i + 1} 条 author", item.getValue("author").jsonPrimitive.content, found[i].author)
            assertEquals("第 ${i + 1} 条 bookUrl", item.getValue("bookUrl").jsonPrimitive.content, found[i].bookUrl)
        }
    }

    /**
     * `@put` / `@get` 的**跨书源**隔离（RT-3，`RuleRunner.kt:147` 的 `(sourceId, url)` 复合键）。
     *
     * 现有 `RuleVariableHandoffTest` 只覆盖同一书源内「搜索 put → 目录 get」；跨源隔离零判据。
     * 两个书源指向**同一本书 URL** 时，乙源不得读到甲源刚 put 的变量。
     * 键退回纯 URL 时，本 case 的 `tocUrlB` 会变成 `…/toc/12345`，断言直接红。
     */
    @Test
    fun `putget 生命周期：@put 跨书源不串（L2 + 跨源隔离）`() {
        val dir = "rule-golden/putget-lifecycle"
        val sourceA = h.fixture("$dir/source.json")
        val sourceB = h.fixture("$dir/source-b.json")
        val expected = h.expected("$dir/expected.json")
        val bookUrl = expected.getValue("bookUrl").jsonPrimitive.content
        val tocUrlA = expected.getValue("tocUrlA").jsonPrimitive.content
        val requested = mutableListOf<String>()
        val runner = RuleRunner { url ->
            requested += url
            when {
                url.startsWith("https://putget.example/s?q=") -> h.fixture("$dir/search.json")
                url == bookUrl -> h.fixture("$dir/book.html")
                url == tocUrlA -> h.fixture("$dir/toc.html")
                else -> error("putget case 收到未预期请求：$url")
            }
        }

        // 甲源：搜索阶段 @put bid → 详情 tocUrl 的 @get 拼出目录地址
        val foundA = runner.search(sourceA, "test")
        h.assertRequestedSingle("putget 甲源搜索", "https://putget.example/s?q=", requested)
        assertEquals("甲源搜索条数", expected.getValue("searchCount").jsonPrimitive.int, foundA.size)
        assertEquals("搜索结果的 bookUrl", bookUrl, foundA[0].bookUrl)

        val detailsA = runner.details(sourceA, foundA[0].bookUrl)
        assertEquals("甲源 tocUrl 应带上 @put 的 bid", tocUrlA, detailsA.tocUrl)

        val chapters = runner.chapters(sourceA, detailsA.tocUrl)
        val expectedChapters = expected.getValue("chapters").jsonArray
        assertEquals("甲源章数应与金标准一致", expectedChapters.size, chapters.size)
        expectedChapters.forEachIndexed { i, el ->
            val item = el.jsonObject
            assertEquals("第 ${i + 1} 章标题", item.getValue("title").jsonPrimitive.content, chapters[i].title)
            assertEquals("第 ${i + 1} 章地址", item.getValue("url").jsonPrimitive.content, chapters[i].url)
        }

        // 乙源：同一搜索页、同一本书 URL，但规则里没有 @put —— 不得读到甲源的 bid
        val foundB = runner.search(sourceB, "test")
        assertEquals("乙源搜索条数", expected.getValue("searchCount").jsonPrimitive.int, foundB.size)
        val detailsB = runner.details(sourceB, foundB[0].bookUrl)
        assertEquals(
            "乙源不得读到甲源 @put 的 bid（跨源污染）",
            expected.getValue("tocUrlB").jsonPrimitive.content,
            detailsB.tocUrl,
        )
    }

    @Test
    fun `content 链路：CSS 正文不丢段落（L1 逐字符 + 中粒度 contains）`() {
        val dir = "rule-golden/content-css"
        val source = h.fixture("$dir/source.json")
        val page = h.fixture("$dir/page.html")
        val runner = RuleRunner({ _ -> page })

        val result = runner.content(source, "https://golden.example/c/1")

        // 中粒度：段落不丢、标签不残留（现有 golden 口径，见 GoldenRuleTest）
        listOf("第一段正文", "第二段正文", "第三段正文").forEach { p ->
            assertTrue("正文应包含「$p」，实际：${result.content}", result.content.contains(p))
        }
        assertFalse("正文不应残留 HTML 标签，实际：${result.content}", result.content.contains("<p>"))
        // L1 逐字符：expected.txt 是人工确认后的冻结输出（先绿再提交）
        val expected = h.fixture("$dir/expected.txt")
        assertEquals("正文应逐字符与金标准一致", expected, result.content)
    }

    /**
     * 真实书源里很常见的一类：章节页只是壳子，正文由 `ruleContent` 的 JS 用 `java.ajax` 去 JSON 接口取。
     *
     * 这条钉两个东西：① 离线装具的 `offlineRunner` 能喂「首屏 + 接口」两条路由（JS 里的二次抓取走的是
     * 同一个 fetch 端口，不会被当成外网泄漏）；② 二次抓到的字符串原样成为本章正文，不被首屏 HTML 污染。
     */
    @Test
    fun `content 链路：JS 规则用 java ajax 二次抓取正文（L1）`() {
        val dir = "rule-golden/js-ajax-fetch"
        val source = h.fixture("$dir/source.json")
        val runner = h.offlineRunner(
            mapOf(
                "https://ajax.example/c/1" to h.fixture("$dir/page.html"),
                "https://ajax.example/api/ch1.json" to h.fixture("$dir/ch1.json"),
            ),
        )

        val result = runner.content(source, "https://ajax.example/c/1")

        assertEquals("二次抓到的正文应原样成为本章正文", h.fixture("$dir/expected.txt"), result.content)
    }

    /**
     * 声明式书源（`@css:` 显式前缀 + 相对链接）走完详情→目录→正文三条链路。
     *
     * 语料里之前只有裸 CSS 与 JSON 两族；这一条把「显式前缀 + 相对 href 必须解析成绝对地址」钉住，
     * 因为下游目录缓存、章节去重全按绝对 URL 认章。
     */
    @Test
    fun `声明式 CSS 前缀书源详情目录正文全链路（L2）`() {
        val dir = "rule-golden/declarative-css"
        val source = h.fixture("$dir/source.json")
        val runner = h.offlineRunner(
            mapOf(
                "https://declarative.example/book/1" to h.fixture("$dir/details.html"),
                "https://declarative.example/toc.html" to h.fixture("$dir/toc.html"),
                "https://declarative.example/c/1.html" to h.fixture("$dir/content.html"),
            ),
        )

        val details = runner.details(source, "https://declarative.example/book/1")
        assertEquals("书名", "诛仙前传", details.name)
        assertEquals("作者", "萧鼎", details.author)
        assertEquals("目录地址应解析成绝对 URL", "https://declarative.example/toc.html", details.tocUrl)

        val chapters = runner.chapters(source, details.tocUrl)
        assertEquals("章节数", 2, chapters.size)
        assertEquals("首章标题", "第1章 草庙村", chapters[0].title)
        assertEquals("首章地址应解析成绝对 URL", "https://declarative.example/c/1.html", chapters[0].url)

        val content = runner.content(source, chapters[0].url)
        assertTrue("正文应含首段，实际：${content.content}", content.content.contains("草庙村是一个宁静的小村庄"))
        assertFalse("正文不应残留标签，实际：${content.content}", content.content.contains("<p>"))
    }

    @Test
    fun `rss 链路：列表与字段提取（L2）`() {
        val dir = "rule-golden/rss-articles"
        val source = h.fixture("$dir/source.json")
        val page = h.fixture("$dir/page.html")
        val runner = RuleRunner({ _ -> page })

        val articles = runner.rssArticles(source, "https://golden.example/rss")

        assertEquals("文章条数", 2, articles.size)
        assertEquals("第一篇标题", "文章一", articles[0].title)
        assertEquals("第一篇链接", "https://golden.example/a/1", articles[0].link)
        assertEquals("第一篇日期", "2026-11-01", articles[0].pubDate)
        assertEquals("第二篇标题", "文章二", articles[1].title)
        assertEquals("第二篇链接", "https://golden.example/a/2", articles[1].link)
        assertEquals("第二篇日期", "2026-11-02", articles[1].pubDate)
    }

    @Test
    fun `login v2 链路：两屏表单与命令（L2）`() {
        val dir = "rule-golden/login-v2-js"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val runner = RuleRunner { url -> error("登录链路不应发起请求：$url") }

        assertTrue("loginUrl 是整段 JS", runner.loginIsScript(source))
        assertEquals("应能打开登录入口", expected.getValue("canOpenBrowser").jsonPrimitive.content.toBoolean(), runner.loginCanOpenBrowser(source))
        assertEquals("登录脚本自报的浏览器地址", expected.getValue("browserStartUrl").jsonPrimitive.content, runner.loginBrowserStartUrl(source))
        assertEquals("协议版本", expected.getValue("uiVersion").jsonPrimitive.int, runner.loginUiVersion(source))

        val first = runner.renderLoginUiV2(source)
        assertNull("首屏不应报错，实际：${first.error}", first.error)
        assertLoginRows(expected.getValue("firstScreen").jsonArray, first.rows, "首屏")

        val missing = runner.executeLoginUiActionV2(source, "sendCode", "{}", emptyMap())
        assertEquals("手机号缺失的提示", expected.getValue("errorPhone").jsonPrimitive.content, missing.error["phone"])
        assertNull("校验失败不应产生下一屏", missing.state)

        val next = runner.executeLoginUiActionV2(source, "sendCode", "{}", mapOf("phone" to "13800000000"))
        val nextState = next.state
        assertTrue("填了手机号应换屏", nextState != null)
        val second = runner.renderLoginUiV2(source, nextState!!)
        assertNull("第二屏不应报错，实际：${second.error}", second.error)
        assertLoginRows(expected.getValue("secondScreen").jsonArray, second.rows, "第二屏")

        val wrong = runner.executeLoginUiActionV2(source, "submit", nextState, mapOf("code" to "0000"))
        assertEquals("验证码错误的提示", expected.getValue("errorCode").jsonPrimitive.content, wrong.error["code"])

        val done = runner.executeLoginUiActionV2(source, "submit", nextState, mapOf("code" to "1234"))
        assertTrue("提交应成功，实际：${done.message}", done.ok)
        assertTrue("应关闭浮层", done.close)
        assertEquals("未知命令只回报、不执行", expected.getValue("unknownKeys").jsonArray.map { it.jsonPrimitive.content }, done.unknownKeys)
        expected.getValue("loginInfo").jsonObject.forEach { (key, value) ->
            assertEquals("落库字段 $key", value.jsonPrimitive.content, done.updatedLoginInfo?.get(key))
        }

        val status = runner.checkLoginStatus(source)
        assertEquals("loginCheckJs 试判结果", expected.getValue("checkLoggedIn").jsonPrimitive.content.toBoolean(), status.loggedIn)
        assertTrue("有 loginCheckJs 时应标记为已校验", status.verified)
    }

    @Test
    fun `login v1 链路：静态表单与动作脚本（L2）`() {
        val dir = "rule-golden/login-v1-js"
        val source = h.fixture("$dir/source.json")
        val expected = h.expected("$dir/expected.json")
        val runner = RuleRunner { url -> error("登录链路不应发起请求：$url") }

        assertTrue("loginUrl 是整段 JS", runner.loginIsScript(source))
        assertEquals("协议版本", expected.getValue("uiVersion").jsonPrimitive.int, runner.loginUiVersion(source))
        assertLoginRows(expected.getValue("ui").jsonArray, runner.parseLoginUi(source), "v1 表单")

        val ok = runner.executeLoginAction(source, "login(true)", mapOf("user" to "admin", "pwd" to "123456"))
        assertTrue("登录应成功，实际错误：${ok.error}", ok.success)
        assertTrue("应有成功提示，实际：${ok.toastMessages}", ok.toastMessages.contains(expected.getValue("successToast").jsonPrimitive.content))
        expected.getValue("successLoginInfo").jsonObject.forEach { (key, value) ->
            assertEquals("upLoginData 的 $key", value.jsonPrimitive.content, ok.updatedLoginInfo?.get(key))
        }

        val bad = runner.executeLoginAction(source, "login(true)", mapOf("user" to "guest", "pwd" to "bad"))
        assertTrue("脚本没抛错就算执行完成，实际错误：${bad.error}", bad.success)
        assertTrue("应有失败提示，实际：${bad.toastMessages}", bad.toastMessages.contains(expected.getValue("failureToast").jsonPrimitive.content))
        assertEquals("失败时保留用户输入", "guest", bad.updatedLoginInfo?.get("user"))
    }

    private fun assertLoginRows(expected: JsonArray, actual: List<SourceLoginUiItem>, label: String) {
        assertEquals("$label 行数", expected.size, actual.size)
        expected.forEachIndexed { i, el ->
            val row = el.jsonObject
            val item = actual[i]
            assertEquals("$label 第 ${i + 1} 行 name", row.getValue("name").jsonPrimitive.content, item.name)
            assertEquals("$label 第 ${i + 1} 行 type", row.getValue("type").jsonPrimitive.content, item.type)
            row["key"]?.let { assertEquals("$label 第 ${i + 1} 行 key", it.jsonPrimitive.content, item.key) }
            row["action"]?.let { assertEquals("$label 第 ${i + 1} 行 action", it.jsonPrimitive.content, item.action) }
            row["hint"]?.let { assertEquals("$label 第 ${i + 1} 行 hint", it.jsonPrimitive.content, item.hint) }
            row["countdown"]?.let { assertEquals("$label 第 ${i + 1} 行 countdown", it.jsonPrimitive.int, item.countdown) }
        }
    }
}
