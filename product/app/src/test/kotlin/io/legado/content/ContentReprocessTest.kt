package io.legado.content

import io.legado.model.ReplaceRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T1 的两块底座：净化版本指纹（[ContentVersion]）与本地重算（[ContentReprocess]）。
 *
 * 设计口径见 `docs/research/研究-生态深度研究报告落地对照-2026-12-14.md` §4.2：
 * 版本只由「本次真正参与正文化净化的规则内容」决定，改规则后缓存里存的原文重新跑一遍，
 * 结果必须和强制回源逐字节一致，不需要联网。
 */
class ContentReprocessTest {

    private fun rule(
        id: String = "rule-1",
        pattern: String = "广告",
        replacement: String = "",
        order: Int = 0,
        isEnabled: Boolean = true,
        scopeContent: Boolean = true,
        scopeTitle: Boolean = false,
    ) = ReplaceRule(
        id = id,
        name = "规则 $id",
        group = "去广告",
        pattern = pattern,
        replacement = replacement,
        // 走纯文本替换，测试不依赖正则与 JS 沙箱。
        isRegex = false,
        scopeContent = scopeContent,
        scopeTitle = scopeTitle,
        isEnabled = isEnabled,
        order = order,
    )

    @Test
    fun `版本对同一组规则稳定，且格式带前面口径`() {
        val rules = listOf(rule(), rule(id = "rule-2", pattern = "水印", order = 1))
        val version = ContentVersion.of(rules)
        assertTrue(version, version.startsWith("sha256-128:"))
        // "sha256-128:" 11 字符 + 32 位十六进制
        assertEquals(11 + 32, version.length)
        assertEquals(version, ContentVersion.of(rules))
        assertEquals(version, ContentVersion.of(rules.map { it.copy() }))
    }

    @Test
    fun `与产出无关的字段变了版本不变`() {
        val rules = listOf(rule())
        // 名称/分组/时间戳只是编辑器里给人看的，改它们不该让全部正文缓存失效。
        assertEquals(
            ContentVersion.of(rules),
            ContentVersion.of(listOf(rules.single().copy(name = "改个名", group = "别的组", updatedAt = 99L))),
        )
    }

    @Test
    fun `能改变正文的字段变了版本就变`() {
        val baseline = ContentVersion.of(listOf(rule(replacement = "【广告】")))
        assertNotEquals("替换串", baseline, ContentVersion.of(listOf(rule(replacement = "【已删】"))))
        assertNotEquals("正则开关", baseline, ContentVersion.of(listOf(rule(replacement = "【广告】").copy(isRegex = true))))
        assertNotEquals("脚本超时", baseline, ContentVersion.of(listOf(rule(replacement = "【广告】").copy(timeoutMillisecond = 8000L))))
        assertNotEquals(
            "作用域",
            baseline,
            ContentVersion.of(listOf(rule(replacement = "【广告】", scopeContent = false, scopeTitle = true))),
        )
    }

    @Test
    fun `只有真的换了执行先后版本才变`() {
        val first = rule(id = "a", pattern = "广告", replacement = "【广告】", order = 0)
        val second = rule(id = "b", pattern = "【广告】", replacement = "【广告·去】", order = 1)
        assertNotEquals(
            "两条规则换了先后，产出词序不同",
            ContentVersion.of(listOf(first, second)),
            ContentVersion.of(listOf(first.copy(order = 1), second.copy(order = 0))),
        )
        // 只有一条规则时 order 不参与产出（排序结果不变），不该让全库缓存失效。
        assertEquals(ContentVersion.of(listOf(first)), ContentVersion.of(listOf(first.copy(order = 9))))
    }

    @Test
    fun `禁用或留空的规则不计入版本`() {
        val active = listOf(rule(pattern = "广告"))
        assertEquals(
            "禁用的规则不影响产出，也就不该让缓存失效",
            ContentVersion.of(active),
            ContentVersion.of(listOf(rule(pattern = "广告"), rule(id = "off", pattern = "水印", isEnabled = false))),
        )
        assertEquals(
            "空 pattern 不执行",
            ContentVersion.of(active),
            ContentVersion.of(listOf(rule(pattern = "广告"), rule(id = "blank", pattern = ""))),
        )
        assertEquals("全空与没有任何规则等价", ContentVersion.of(emptyList()), ContentVersion.of(listOf(rule(pattern = ""))))
    }

    @Test
    fun `rebuild 用当前规则净化原文，标题按标题作用域`() {
        val contentRules = listOf(rule(pattern = "广告"))
        val rebuilt = ContentReprocess.rebuild("正文广告段落", "第1章 广告", contentRules, null, "书名")
        assertEquals("正文段落", rebuilt.content)
        assertEquals("正文规则不碰标题", "第1章 广告", rebuilt.title)

        val titleRules = listOf(rule(pattern = "广告", scopeContent = false, scopeTitle = true))
        val titled = ContentReprocess.rebuild("正文广告段落", "第1章 广告", titleRules, null, "书名")
        assertEquals("第1章 ", titled.title)
        assertEquals("标题规则不碰正文", "正文广告段落", titled.content)
    }

    @Test
    fun `取消规则后能把之前删掉的内容找回来`() {
        val removing = listOf(rule(pattern = "重要段落"))
        assertEquals("正文结束", ContentReprocess.rebuild("正文重要段落结束", null, removing, null, null).content)
        // 规则删掉后，同一份原文重新处理必须原样返回，不需要联网重新抓。
        assertEquals(
            "正文重要段落结束",
            ContentReprocess.rebuild("正文重要段落结束", null, emptyList(), null, null).content,
        )
    }

    @Test
    fun `rebuild 与直接跑 ContentProcessor 逐字节一致`() {
        val rules = listOf(rule(pattern = "广告"), rule(id = "rule-2", pattern = "水印", order = 1))
        val raw = "广告正文水印尾巴"
        val rebuilt = ContentReprocess.rebuild(raw, "第1章", rules, null, "书名")
        assertEquals("正文尾巴", rebuilt.content)
        // BookContentRoutes 的读时重算与 RuleRunner 回源净化必须同一条规则链，否则切缓存会跳正文。
        assertEquals(ContentProcessor.processContent(raw, rules), rebuilt.content)
    }
}
