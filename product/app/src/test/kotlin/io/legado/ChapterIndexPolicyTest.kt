package io.legado

import io.legado.data.ChapterIndexPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 章节序号边界口径的判据。
 *
 * 这几条原来分别埋在 `Bookshelf.clampBookshelfProgress` 与 `BookContentCache.evictBookContentCache` 里，
 * 只能靠「跑一遍看结果」验；抽成纯函数后边界本身可以被钉住：
 * 目录未知时不能把非负序号判非法（否则刚进书就 400），已知章数时越界必须被挡，
 * 淘汰窗口的边界必须与进度夹取的边界同源。
 */
class ChapterIndexPolicyTest {

    @Test
    fun `目录未知时只拒负数`() {
        assertFalse(ChapterIndexPolicy.canLoad(-1, 0))
        assertTrue("章数未知（0）时 0 号章要允许尝试加载", ChapterIndexPolicy.canLoad(0, 0))
        assertTrue(ChapterIndexPolicy.canLoad(999, 0))
    }

    @Test
    fun `已知章数时越界序号被挡`() {
        assertFalse(ChapterIndexPolicy.canLoad(1485, 1485))
        assertTrue(ChapterIndexPolicy.canLoad(0, 1485))
        assertTrue(ChapterIndexPolicy.canLoad(1484, 1485))
    }

    @Test
    fun `选中必须有真实存在的一章`() {
        assertFalse(ChapterIndexPolicy.canSelect(0, 0))
        assertFalse(ChapterIndexPolicy.canSelect(-1, 1485))
        assertFalse(ChapterIndexPolicy.canSelect(1485, 1485))
        assertTrue(ChapterIndexPolicy.canSelect(0, 1485))
    }

    @Test
    fun `夹取落在最后一章，章数为零时为零`() {
        assertEquals(11, ChapterIndexPolicy.clamp(900, 12))
        assertEquals(0, ChapterIndexPolicy.clamp(-3, 12))
        assertEquals(0, ChapterIndexPolicy.clamp(5, 0))
    }

    @Test
    fun `保留窗口与越界判定同源`() {
        assertEquals(-5..5, ChapterIndexPolicy.keepWindow(0, 5))
        assertEquals(895..905, ChapterIndexPolicy.keepWindow(900, 5))
        assertFalse("窗口内不淘汰", ChapterIndexPolicy.isOutsideKeepWindow(900, 900, 5))
        assertFalse(ChapterIndexPolicy.isOutsideKeepWindow(895, 900, 5))
        assertTrue(ChapterIndexPolicy.isOutsideKeepWindow(894, 900, 5))
        assertTrue(ChapterIndexPolicy.isOutsideKeepWindow(906, 900, 5))
    }
}
