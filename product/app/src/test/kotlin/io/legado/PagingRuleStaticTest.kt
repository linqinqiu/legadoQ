package io.legado

import io.legado.rules.supportsPageSelection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 分页能力静态判据（卡 R08）：只看规则文本，不执行源里的 JS。
 *
 * 用例形状取自库内常见写法：`{{page}}`、`{{page+1}}`、`@js:` 拼 URL、`<1,2,3>` 页码清单。
 */
class PagingRuleStaticTest {

    @Test
    fun `写明 {{page}} 就是明确支持`() {
        val support = supportsPageSelection("https://x.dev/list/{{page}}.html")
        assertTrue(support.explicit)
        assertTrue(support.supports)
    }

    @Test
    fun `{{page+1}} 同样算明确支持`() {
        assertTrue(supportsPageSelection("https://x.dev/list?p={{page+1}}").explicit)
    }

    @Test
    fun `脚本拼出来的只算可能支持`() {
        val support = supportsPageSelection("https://x.dev/list,@js:'?p=' + page")
        assertTrue(support.scripted)
        assertFalse(support.explicit)
        assertTrue(support.supports)
    }

    @Test
    fun `页码清单算支持`() {
        assertTrue(supportsPageSelection("https://x.dev/a,{body:'p=<1,2,3>'}").list)
    }

    @Test
    fun `普通单页规则不支持`() {
        val support = supportsPageSelection("https://x.dev/book/123.html")
        assertFalse(support.supports)
    }

    @Test
    fun `null 与空串不支持`() {
        assertFalse(supportsPageSelection(null).supports)
        assertFalse(supportsPageSelection("   ").supports)
    }

    @Test
    fun `判定过程不执行源里的 JS`() {
        // 如果实现拿去跑脚本，这里会抛错/超时；纯文本判定则安然返回。
        val support = supportsPageSelection("@js:throw new Error('boom')")
        assertTrue(support.scripted)
    }
}
