package io.legado

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import io.legado.backup.LegacyBackup
import io.legado.rules.RuleRunner
import java.nio.charset.Charset

/**
 * 跨版本备份兼容的回归锁。语料形状取自上游 `ImportOldData.kt` 的老字段表，
 * 以及真机备份包（机型名已抹去）的条目名。
 */
class LegacyBackupTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private fun obj(text: String) = json.parseToJsonElement(text) as JsonObject

    /** 一份典型老版本（V1.x）书源：扁平规则 + enable + serialNumber + httpUserAgent。 */
    private val oldSource = """{
      "bookSourceUrl":"https://old.example",
      "bookSourceName":"老源",
      "bookSourceGroup":"测试 老版",
      "enable":false,
      "serialNumber":"12",
      "httpUserAgent":"OldLegado/1.0",
      "ruleSearchUrl":"/search.php?q=searchKey&page=searchPage",
      "ruleFindUrl":"榜单::/top\n推荐::/rec",
      "ruleSearchList":"class.note|class.item",
      "ruleSearchName":"class.title",
      "ruleSearchNoteUrl":"tag.a@href",
      "ruleBookContent":"id.content",
      "ruleChapterList":"class.listp a",
      "ruleChapterName":"text",
      "ruleContentUrl":"tag.a@href",
      "ruleBookInfoInit":"ruleBookInfoInit",
      "bookSourceType":"AUDIO"
    }"""

    @Test
    fun `old flat source is detected and new source is not`() {
        assertTrue(LegacyBackup.isOldSource(obj(oldSource)))
        assertFalse(LegacyBackup.isOldSource(obj("""{"bookSourceUrl":"https://n","ruleSearch":{"bookList":"$.a"}}""")))
        // 已经带 ruleSearch 的现版本源不能被动过
        assertFalse(LegacyBackup.isOldSource(obj("""{"bookSourceUrl":"https://n","ruleSearch":{"bookList":"$.a"},"enable":true}""")))
    }

    @Test
    fun `old source migrates its top level fields`() {
        val migrated = obj(checkNotNull(LegacyBackup.toNewSourceJson(obj(oldSource))))
        assertEquals("https://old.example", migrated.text("bookSourceUrl"))
        assertEquals("老源", migrated.text("bookSourceName"))
        assertEquals(false, (migrated["enabled"] as JsonPrimitive).content.toBoolean())
        assertEquals(12, (migrated["customOrder"] as JsonPrimitive).content.toInt())
        assertEquals("""{"User-Agent":"OldLegado/1.0"}""", migrated.text("header"))
        assertEquals(1, (migrated["bookSourceType"] as JsonPrimitive).content.toInt())
        // 上游：exploreUrl 为空才关掉 enabledExplore；这里非空，应为 true
        assertEquals(true, (migrated["enabledExplore"] as JsonPrimitive).content.toBoolean())
    }

    @Test
    fun `search url placeholders move to the new template syntax`() {
        val migrated = obj(checkNotNull(LegacyBackup.toNewSourceJson(obj(oldSource))))
        assertEquals("/search.php?q={{key}}&page={{page}}", migrated.text("searchUrl"))
    }

    @Test
    fun `explore url keeps one entry per line after migration`() {
        val migrated = obj(checkNotNull(LegacyBackup.toNewSourceJson(obj(oldSource))))
        assertEquals("榜单::/top\n推荐::/rec", migrated.text("exploreUrl"))
    }

    @Test
    fun `old search url migrates request options and preserves js placeholders`() {
        val oldUrl = """@Header:{"Referer":"https://old.example"}https://old.example/{{java.md5Encode(searchKey)}}?q=searchKey&p=searchPage-1@body=searchKey&offset=searchPage+1|charset=gbk"""
        val migrated = checkNotNull(LegacyBackup.toNewUrl(oldUrl))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)

        assertEquals("https://old.example/{{java.md5Encode(key)}}?q={{key}}&p={{page-1}}", url)
        assertEquals("POST", options?.method)
        assertEquals(mapOf("Referer" to "https://old.example"), options?.headers)
        assertEquals("body={{key}}&offset={{page+1}}", options?.body)
        assertEquals(Charset.forName("GBK"), options?.charset)
    }

    @Test
    fun `multiline explore urls migrate options independently`() {
        val migrated = checkNotNull(LegacyBackup.toNewUrls(
            "https://a.example/?searchKey@x=1\nhttps://b.example/?searchPage|charset=utf-8"
        ))
        assertEquals(
            listOf(
                """https://a.example/?{{key}},{"method":"POST","body":"x=1"}""",
                """https://b.example/?{{page}},{"charset":"utf-8"}""",
            ),
            migrated.lines(),
        )
    }

    // —— 旧 URL 选项迁移的边界回归（对应源码复审 §5 的边界表） ——

    @Test
    fun `charset without equals sign never aborts the whole import`() {
        // 缺陷实证：修复前 `urlList[1].split("=")[1]` 在 `|charset` 无等号时抛越界，
        // 让整份书源迁移失败。缺值应降级为「不带 charset 选项」，地址照样可用。
        val migrated = checkNotNull(LegacyBackup.toNewUrl("https://x.dev/s?searchKey|charset"))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}", url)
        assertNull(options?.charset)
    }

    @Test
    fun `empty charset value degrades to no option`() {
        val migrated = checkNotNull(LegacyBackup.toNewUrl("https://x.dev/s?searchKey|charset="))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}", url)
        assertNull(options?.charset)
    }

    @Test
    fun `unsupported charset is preserved verbatim for downstream to report`() {
        // 不吞掉也不猜：仍写进 options，交给 splitUrlOptions / Charset.forName 给出明确错误。
        val migrated = checkNotNull(LegacyBackup.toNewUrl("https://x.dev/s?searchKey|charset=not-a-charset"))
        assertTrue(migrated.contains("\"charset\":\"not-a-charset\""))
    }

    @Test
    fun `post body with at sign keeps the whole body instead of truncating`() {
        // 缺陷实证：修复前 `split("@")` 取 bodyList[1]，body 里的第二个 @ 会把参数截断。
        val oldUrl = "https://x.dev/s?searchKey@a=1@b=2"
        val migrated = checkNotNull(LegacyBackup.toNewUrl(oldUrl))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}", url)
        assertEquals("POST", options?.method)
        assertEquals("a=1@b=2", options?.body)
    }

    @Test
    fun `header json with nested object stays intact and does not leak into url`() {
        // 缺陷实证：修复前 headerPattern 非贪婪匹配到第一个 }，嵌套的 } 被当成地址字符，
        // 又被花括号规范化成 '>'，URL 开头被污染成 '>https://...'。
        val oldUrl = "@Header:{\"a\":{\"b\":\"c\"}}https://x.dev/s?searchKey"
        val migrated = checkNotNull(LegacyBackup.toNewUrl(oldUrl))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}", url)
        // 嵌套对象值在 headerMapOf 里按 JsonElement.toString() 保留
        assertEquals("""{"b":"c"}""", options?.headers?.get("a"))
    }

    @Test
    fun `escaped quote and delimiter chars inside header survive migration`() {
        val oldUrl = "@Header:{\"Referer\":\"https://x.dev/a\\\"b|c@d\"}https://x.dev/s?searchKey"
        val migrated = checkNotNull(LegacyBackup.toNewUrl(oldUrl))
        val (url, options) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}", url)
        assertEquals("https://x.dev/a\"b|c@d", options?.headers?.get("Referer"))
    }

    @Test
    fun `existing js expression braces are not rewritten as placeholders`() {
        val migrated = checkNotNull(LegacyBackup.toNewUrl("https://x.dev/s?searchKey={{java.md5(a)}}"))
        val (url, _) = RuleRunner { "" }.splitUrlOptions(migrated)
        assertEquals("https://x.dev/s?{{key}}={{java.md5(a)}}", url)
    }

    @Test
    fun `js url early return swaps only placeholders after equals`() {
        val migrated = checkNotNull(LegacyBackup.toNewUrl("<js>a=searchKey;b=searchPage</js>"))
        assertEquals("<js>a={{key}};b={{page}}</js>", migrated)
    }

    @Test
    fun `flat rules become the nested rule objects`() {
        val migrated = obj(checkNotNull(LegacyBackup.toNewSourceJson(obj(oldSource))))
        val search = migrated["ruleSearch"] as JsonObject
        // 老规则的单个 `|` 是「或」，现版本要写成 `||`
        assertEquals("class.note||class.item", search.text("bookList"))
        assertEquals("class.title", search.text("name"))
        assertEquals("tag.a@href", search.text("bookUrl"))
        val toc = migrated["ruleToc"] as JsonObject
        assertEquals("class.listp a", toc.text("chapterList"))
        assertEquals("tag.a@href", toc.text("chapterUrl"))
        val content = migrated["ruleContent"] as JsonObject
        assertEquals("id.content", content.text("content"))
    }

    @Test
    fun `single dollar content rule is unwrapped like upstream`() {
        val migrated = obj(checkNotNull(LegacyBackup.toNewSourceJson(obj("""{"bookSourceUrl":"https://o","ruleBookContent":"${'$'}content"}"""))))
        assertEquals("content", (migrated["ruleContent"] as JsonObject).text("content"))
    }

    @Test
    fun `rule dialect conversion skips js and css and xpath`() {
        // JS 里的 || 与 & 不能被改坏
        assertEquals("<js>a||b</js>", LegacyBackup.toNewRule("<js>a||b</js>"))
        assertEquals("@CSS:.a&&.b", LegacyBackup.toNewRule("@CSS:.a&&.b"))
        assertEquals("//div[@id='x']", LegacyBackup.toNewRule("//div[@id='x']"))
        // 单 # 替换要变成 ##
        assertEquals("##广告##", LegacyBackup.toNewRule("#广告#"))
        // 倒序与 allinone 标记要贴回去
        assertEquals("-class.a||class.b", LegacyBackup.toNewRule("-class.a|class.b"))
        // URL 里的 & 不能被当成并接符
        assertEquals("/s?a=1&b=2", LegacyBackup.toNewRule("/s?a=1&b=2"))
    }

    @Test
    fun `old shelf entry maps through bookInfoBean`() {
        val old = obj("""{"noteUrl":"https://old.example/b/1","tag":"https://old.example","serialNumber":5,
            "bookInfoBean":{"name":"甲书","author":"某人","chapterUrl":"https://old.example/toc/1","coverUrl":"https://old.example/c.jpg"},
            "durChapter":7,"newChapters":3}""")
        assertTrue(LegacyBackup.isOldShelfEntry(old))
        val migrated = obj(checkNotNull(LegacyBackup.toNewShelfJson(old)))
        assertEquals("https://old.example/b/1", migrated.text("bookUrl"))
        assertEquals("甲书", migrated.text("name"))
        assertEquals("https://old.example", migrated.text("origin"))
        assertEquals("https://old.example/toc/1", migrated.text("tocUrl"))
        assertEquals(7, (migrated["durChapterIndex"] as JsonPrimitive).content.toInt())
        assertEquals(3, (migrated["lastCheckCount"] as JsonPrimitive).content.toInt())
    }

    @Test
    fun `source without a url is dropped instead of importing a shell`() {
        assertNull(LegacyBackup.toNewSourceJson(obj("""{"bookSourceName":"没地址","ruleSearchList":"a"}""")))
    }

    @Test
    fun `wrapped and bare json shapes all flatten to a list`() {
        assertEquals(2, LegacyBackup.elementsOf("""[{"a":1},{"a":2}]""").size)
        assertEquals(2, LegacyBackup.elementsOf("""{"data":[{"a":1},{"a":2}]}""").size)
        assertEquals(2, LegacyBackup.elementsOf("""{"bookSources":[{"a":1},{"a":2}]}""").size)
        assertEquals(1, LegacyBackup.elementsOf("""{"bookSourceUrl":"https://x"}""").size)
        // BOM 头不能把整份文件变成解析失败
        assertEquals(1, LegacyBackup.elementsOf("﻿" + """[{"bookSourceUrl":"https://x"}]""").size)
    }

    @Test
    fun `legacy replace rule keeps isEnable spelling`() {
        val normalized = checkNotNull(LegacyBackup.normalizeReplaceRule(obj("""{"pattern":"a","replacement":"b","isEnable":false}""")))
        val rule = obj(normalized)
        assertEquals(false, (rule["isEnabled"] as JsonPrimitive).content.toBoolean())
        assertEquals("a", rule.text("pattern"))
        assertEquals("b", rule.text("replacement"))
    }

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull

    private fun checkNotNull(value: String?): String {
        assertNotNull("迁移结果不应为 null", value)
        return value!!
    }
}
