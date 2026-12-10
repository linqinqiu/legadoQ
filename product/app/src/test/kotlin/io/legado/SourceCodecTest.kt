package io.legado

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import io.legado.source.SourceCodec

class SourceCodecTest {
    @Test
    fun `parses Android compatible source fields`() {
        val source = SourceCodec.parse(
            """{"bookSourceUrl":"https://example.com","bookSourceName":"示例","bookSourceGroup":"测试","enabled":false,"mainJs":"function search(){}"}"""
        )

        assertEquals("https://example.com", source.id)
        assertEquals("示例", source.name)
        assertEquals("测试", source.group)
        assertFalse(source.enabled)
        assertTrue(source.isJs)
    }

    @Test
    fun `rejects missing or empty source URLs`() {
        val result = SourceCodec.validate("""{"bookSourceName":"无URL"}""")
        assertFalse(result.valid)
        assertTrue(result.errors.single().contains("缺少 bookSourceUrl"))

        val emptyResult = SourceCodec.validate("""{"bookSourceUrl":"   "}""")
        assertFalse(emptyResult.valid)
        assertTrue(emptyResult.errors.single().contains("不能为空"))
    }

    @Test
    fun `parses custom ID source URLs like Chinese names`() {
        val source = SourceCodec.parse("""{"bookSourceUrl":"大灰狼融合VIP5.0","bookSourceName":"🍅大灰狼聚合5.8.20(vip完全版)","bookSourceGroup":"大灰狼聚合"}""")
        assertEquals("大灰狼融合VIP5.0", source.id)
        assertEquals("🍅大灰狼聚合5.8.20(vip完全版)", source.name)
        assertEquals("大灰狼聚合", source.group)
        assertTrue(source.enabled)
    }

    @Test
    fun `strips legado annotations from book source urls`() {
        val legacy = SourceCodec.parse("""{"bookSourceUrl":"https://cn.ttkan.co/##@遇知","bookSourceName":"天天看书","searchUrl":"/novel/search?q={{key}}"}""")
        assertEquals("https://cn.ttkan.co/", legacy.id)
        assertTrue(legacy.json.contains(""""bookSourceUrl":"https://cn.ttkan.co/""""))

        val hash = SourceCodec.parse("""{"bookSourceUrl":"https://www.linovel.net#yc1101","searchUrl":"/search/?kw={{key}}"}""")
        assertEquals("https://www.linovel.net", hash.id)
    }

    @Test
    fun `handles UTF-8 BOM and whitespace in url and names`() {
        val bomSource = "\uFEFF  {\"bookSourceUrl\":\"  https://example.org/ \",\"bookSourceName\":\"  BOM源  \"}  "
        val parsed = SourceCodec.parse(bomSource)
        assertEquals("https://example.org/", parsed.id)
        assertEquals("BOM源", parsed.name)
        assertTrue(parsed.enabled)
    }

    @Test
    fun `supports alternative field names like sourceUrl and enable`() {
        val source = SourceCodec.parse("""{"sourceUrl":"https://legacy.example.com","sourceName":"旧版书源","sourceGroup":"旧版","enable":"0"}""")
        assertEquals("https://legacy.example.com", source.id)
        assertEquals("旧版书源", source.name)
        assertEquals("旧版", source.group)
        assertFalse(source.enabled)
    }

    @Test
    fun `auto converts protocol relative urls`() {
        val protoRelative = SourceCodec.parse("""{"bookSourceUrl":"//relative.example.com","bookSourceName":"相对协议"}""")
        assertEquals("https://relative.example.com", protoRelative.id)
    }

    @Test
    fun `parses real-world complex shareBookSource JSON`() {
        // 内联一份真实形态的聚合书源样例（自定义中文标识 + emoji 名 + loginUrl），
        // 不再依赖开发者本机的下载文件，保证在任何机器 / CI 上都真正执行断言。
        val sample = """
            [{"bookSourceUrl":"大灰狼融合VIP5.0",
              "bookSourceName":"🍅大灰狼聚合5.8.20(vip完全版)",
              "bookSourceGroup":"大灰狼聚合",
              "bookSourceComment":"聚合书源",
              "loginUrl":"https://example.com/login",
              "searchUrl":"https://example.com/search?q={{key}}",
              "enabled":true}]
        """.trimIndent()
        val list = kotlinx.serialization.json.Json.parseToJsonElement(sample) as kotlinx.serialization.json.JsonArray
        val parsed = SourceCodec.parse(list[0].toString())
        assertEquals("大灰狼融合VIP5.0", parsed.id)
        assertEquals("🍅大灰狼聚合5.8.20(vip完全版)", parsed.name)
        assertEquals("大灰狼聚合", parsed.group)
        assertTrue(parsed.hasLogin)
    }

    @Test
    fun `js source payload gets a format specific error`() {
        // 上游单文件 JS 书源的形态：整份是 .js，不是 JSON。
        val js = """
            var config = {
                bookSourceUrl: "https://js.example.com",
                bookSourceName: "示例 JS 源"
            };
            function search(key, page) { return []; }
            function getChapters(book) { return []; }
            function getContent(chapter) { return ""; }
        """.trimIndent()
        val error = assertThrows(IllegalArgumentException::class.java) { SourceCodec.parse(js) }
        assertTrue(error.message!!.contains("单文件 JS 书源"))
        assertTrue(error.message!!.contains("暂不支持"))
    }

    @Test
    fun `malformed json that is not a js source keeps the old error`() {
        val error = assertThrows(IllegalArgumentException::class.java) { SourceCodec.parse("""{"bookSourceUrl":""") }
        assertEquals("书源必须是 JSON 对象", error.message)
    }

    @Test
    fun `normal json source is still parsed`() {
        val parsed = SourceCodec.parse("""{"bookSourceUrl":"https://ok.example.com","bookSourceName":"正常"}""")
        assertEquals("https://ok.example.com", parsed.id)
        assertEquals("正常", parsed.name)
    }

    @Test
    fun `warns about rules the server does not execute`() {
        val source = SourceCodec.parse(
            """{"bookSourceUrl":"https://example.com","bookSourceName":"提示探针","searchUrl":"https://example.com/s?q=${'$'}{key}","ruleToc":{"preUpdateJs":"java.refreshTocUrl()","postUpdateJs":"java.refreshTocUrl()","chapterList":"x"},"ruleContent":{"webJs":"document.body.innerText","cacheContent":false,"content":"y"}}"""
        )

        assertTrue(
            "preUpdateJs 要有告警：${source.warnings}",
            source.warnings.any { it.contains("ruleToc.preUpdateJs") },
        )
        assertTrue(
            "postUpdateJs 要有告警：${source.warnings}",
            source.warnings.any { it.contains("ruleToc.postUpdateJs") && it.contains("更新目录后") },
        )
        assertTrue(
            "webJs 要有告警：${source.warnings}",
            source.warnings.any { it.contains("ruleContent.webJs") },
        )
        assertTrue(
            "cacheContent 要有告警：${source.warnings}",
            source.warnings.any { it.contains("ruleContent.cacheContent") && it.contains("不单独生效") },
        )
    }

    @Test
    fun `warns about contentBatch being passed through but never executed`() {
        val batch = SourceCodec.parse(
            """{"bookSourceUrl":"https://batch.example.com","bookSourceName":"批量源","searchUrl":"https://batch.example.com/s?q=${'$'}{key}","ruleContent":{"contentBatch":"@js:batch()","maxBatchSize":3,"content":"y"}}"""
        )
        assertTrue(
            "contentBatch 要告警并点名 java.cacheContent：${batch.warnings}",
            batch.warnings.any { it.contains("ruleContent.contentBatch") && it.contains("java.cacheContent") },
        )
        // 两个字段同时配时只说一次：maxBatchSize 的说明已经被上面那条覆盖，再报一遍是噪音。
        assertEquals(
            "contentBatch 与 maxBatchSize 同时配只报一条：${batch.warnings}",
            1,
            batch.warnings.count { it.contains("批量取正文") },
        )

        val onlyMax = SourceCodec.parse(
            """{"bookSourceUrl":"https://batch2.example.com","bookSourceName":"上限源","searchUrl":"https://batch2.example.com/s?q=${'$'}{key}","ruleContent":{"maxBatchSize":5,"content":"y"}}"""
        )
        assertTrue(
            "只配 maxBatchSize 时也要说明它不生效：${onlyMax.warnings}",
            onlyMax.warnings.any { it.contains("ruleContent.maxBatchSize") && it.contains("不生效") },
        )
    }
}
