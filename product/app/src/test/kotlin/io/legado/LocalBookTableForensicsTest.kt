package io.legado

import io.legado.localbook.LocalBookParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 取证基线：官方 Legado 在 95b1f978 用 LocalBookTable 保留整行表头（┃）和分组行（│）的单元格边界，
 * 夹具 issue1460-full-row.epub 即该提交的回归样本。LegadoQ 当前 EPUB 正文提取只把 tr 当块级行，
 * 单元格之间没有分隔符，所以下面记录的是**当前输出**，不是期望的表格排版。
 *
 * 夹具来源：LegadoTeam/legado，GPL-3.0，
 * app/src/androidTest/assets/issue1460-full-row.epub @ 95b1f97895947a9ec40331e0a1054fbd3b17a597。
 * SHA-256: 868924A22CF6186E656A8054530FD646E94F71C8AD570D7007F6B0B4871AF197。
 * 当实现表格行保留时，本测试应改成断言带 │/┃ 的行，而不是放宽这里的断言。
 */
class LocalBookTableForensicsTest {

    @Test
    fun `upstream full row fixture currently loses cell separators but keeps row order`() {
        val fixture = javaClass.getResourceAsStream("/epub/issue1460-full-row.epub")
            ?: error("缺少上游表格取证夹具 /epub/issue1460-full-row.epub")
        val book = LocalBookParser.parseEpub("issue1460-full-row.epub", fixture.use { it.readAllBytes() })

        assertEquals("Full Rows", book.title)
        val chapter = book.chapters.single()
        assertEquals("Grid", chapter.title)

        // 当前已知差距：相邻单元格直接拼接（型号颜色 / A红色 / B蓝色），colspan 与表头语义全部不可见。
        val expectedKnownGap = "上文\n\n规格说明\n\n型号颜色\n\nA红色\n\n第二组\n\nB蓝色\n\n│手写│\n\n下文"
        assertEquals(expectedKnownGap, chapter.content)
        assertTrue("手写正文里的全角竖线必须原样保留", chapter.content.contains("│手写│"))
    }
}
