package io.legado

import io.legado.rules.bareJsonListPath
import io.legado.rules.looksLikeJsonPath
import io.legado.rules.normalizeJsonPath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JSON 响应上的「裸键」列表规则。
 *
 * 判据来自真实音频源 5sing：接口回 `{"list":[…]}`、规则写 `bookList: list`。
 * 字段规则那边一直支持裸键（自动补 `$.`），列表这边没补 —— `list` 被当成 CSS 标签名，
 * 一个都选不中，整源搜索 0 条，界面只说"一条都没有"。
 */
class BareJsonListRuleTest {

    @Test
    fun `JSON 对象上的裸键列表补成 jsonpath`() {
        assertEquals("$.list", bareJsonListPath("""{"list":[{"songName":"x"}]}""", "list"))
        assertEquals("$.data.items", bareJsonListPath("""{"data":{"items":[]}}""", "data.items"))
    }

    @Test
    fun `JSON 数组开头也认`() {
        assertEquals("$.list", bareJsonListPath("""[{"list":[]}]""", "list"))
        assertEquals("$[0]", bareJsonListPath("""[{"list":[]}]""", "[0]"))
    }

    @Test
    fun `JSON 响应上的前导点与递归路径交给 JsonPath`() {
        assertEquals(".novels[*]", bareJsonListPath("""{"data":{"novels":[]}}""", ".novels[*]"))
        assertEquals("$..tagName", bareJsonListPath("""{"data":{"tagName":[]}}""", "..tagName"))
    }

    @Test
    fun `HTML 响应不动它，继续走 CSS`() {
        assertNull(bareJsonListPath("<html><body><ul class=\"list\"></ul></body></html>", "list"))
        assertNull(bareJsonListPath("<html><body><article class=\"novels\"></article></body></html>", ".novels[*]"))
    }

    @Test
    fun `已经写了 jsonpath 前缀的不重复补`() {
        assertNull(bareJsonListPath("""{"list":[]}""", "$.list"))
    }

    @Test
    fun `JS 与带指令的规则不当作裸键`() {
        assertNull(bareJsonListPath("""{"list":[]}""", "<js>result=[]</js>"))
        assertNull(bareJsonListPath("""{"list":[]}""", "@js:[]"))
        assertNull(bareJsonListPath("""{"list":[]}""", "@json:$.list"))
    }

    @Test
    fun `字面量模板与地址不当作 JSONPath`() {
        assertNull(bareJsonListPath("""{"list":[]}""", "VIP\n连载"))
        assertNull(bareJsonListPath("""{"list":[]}""", "🏷️ 标签"))
        assertNull(bareJsonListPath("""{"list":[]}""", "https://example.com/list"))
    }

    @Test
    fun `空白与前后缩进不影响判断`() {
        assertEquals("$.list", bareJsonListPath("   \n\t{\"list\":[]}", "list"))
    }

    @Test
    fun `JSONPath 归一化保留前导点和递归语义`() {
        assertEquals("$.novelId", normalizeJsonPath("novelId"))
        assertEquals("$.data.novels", normalizeJsonPath("data.novels"))
        assertEquals(".novels[*]", normalizeJsonPath(".novels[*]"))
        assertEquals("$..tagName", normalizeJsonPath("..tagName"))
        assertEquals("$.novelId", normalizeJsonPath("$.novelId"))
    }

    @Test
    fun `JSONPath 判断排除中文空白和普通地址`() {
        assertTrue(looksLikeJsonPath("novelName"))
        assertTrue(looksLikeJsonPath("data.novels[0].name"))
        assertTrue(looksLikeJsonPath(".novels[*]"))
        assertTrue(looksLikeJsonPath("$..tagName"))
        assertFalse(looksLikeJsonPath("🏷️ 标签"))
        assertFalse(looksLikeJsonPath("VIP\n连载"))
        assertFalse(looksLikeJsonPath("https://example.com/list"))
    }
}
