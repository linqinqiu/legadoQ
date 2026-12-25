package io.legado

import io.legado.data.Database
import io.legado.data.MentionsWarmer
import io.legado.data.saveSource
import io.legado.source.SourceCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 预热调度器 [MentionsWarmer] 的按库生命周期（R30 收口）：
 * - 旧实现是全局单槽：库 A 的任务没跑完时，库 B 的 schedule 直接 return，B 的预热被整条丢掉。
 *   按库分槽后各库独立；书源写入（[saveSource] → invalidateSourceCaches → 1.5s 防抖）走的就是这条生产路径，
 *   这里盯「多库调度没丢」。
 * - close 要取消还没开始的预热任务；在飞任务与 close 的排空由 DatabaseEngine 关闭闸门保证
 *   （见 DatabaseEngineTest 的 close-waits-for-in-flight-read 用例），本类只盯调度面。
 */
class MentionsWarmerTest {

    private fun tempDatabase() =
        Database(Files.createTempFile("legado-warmer", ".sqlite").toString()).also { it.initialize() }

    private fun sourceJson(url: String) =
        """{"bookSourceUrl":"$url","ruleToc":{"chapterList":"$.data","chapterName":"$.title","chapterUrl":"$.url"},"ruleContent":{"content":"$.content"}}"""

    /** 等后台预热把**最新**统计算好（结果非空且版本号跟上；旧值不算数）。 */
    private fun awaitFresh(db: Database, timeoutMs: Long = 30_000): Map<String, Int> {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val (generation, counts) = db.cookieMentions.snapshot()
            if (counts != null && generation == db.cookieMentions.currentGeneration()) return counts
            Thread.sleep(50)
        }
        throw AssertionError("预热 ${timeoutMs}ms 内没算出新鲜统计（调度被丢了？）")
    }

    /** pending 的自清理在任务 finally 里、publish 之后跑：轮询到它清掉，避免竞态误报。 */
    private fun awaitNoPending(db: Database, timeoutMs: Long = 5_000) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (!MentionsWarmer.hasPending(db)) return
            Thread.sleep(20)
        }
        throw AssertionError("pending 未在 ${timeoutMs}ms 内清掉")
    }

    @Test
    fun `两个库的预热互不挤掉，各自算到自己的数`() {
        // 旧单槽实现：A 排了任务后 B 的 saveSource 触发 schedule 会被吞，B 的 awaitFresh 会 30s 超时抛错。
        val dbA = tempDatabase()
        val dbB = tempDatabase()
        try {
            dbA.saveSource(SourceCodec.parse(sourceJson("https://a.example")), null)
            dbB.saveSource(SourceCodec.parse(sourceJson("https://b.example")), null)

            val a = awaitFresh(dbA)
            assertEquals(1, a["a.example"])
            assertNull("A 的统计里不该出现 B 的域", a["b.example"])

            val b = awaitFresh(dbB)
            assertEquals(1, b["b.example"])
            assertNull("B 的统计里不该出现 A 的域", b["a.example"])

            // 任务跑完按身份自清理：映射不长期持有库。
            awaitNoPending(dbA)
            awaitNoPending(dbB)
        } finally {
            dbA.close()
            dbB.close()
        }
    }

    @Test
    fun `close 取消尚未开始的预热任务，迟到任务不再扫已关的库`() {
        val db = tempDatabase()
        db.saveSource(SourceCodec.parse(sourceJson("https://c.example")), null)
        // saveSource 已排 1.5s 防抖任务；立刻关库把它取消掉。
        db.close()
        assertTrue("close 之后不该还有 pending", !MentionsWarmer.hasPending(db))
        Thread.sleep(200)
        assertTrue("被取消的任务不该迟到", !MentionsWarmer.hasPending(db))
        assertNull("被取消的任务不该留下任何统计结果", db.cookieMentions.snapshot().second)
    }
}
