package io.legado

import io.legado.ops.Metrics
import io.legado.rules.RuleExecutionException
import io.legado.rules.RuleRunner
import io.legado.rules.STAGE_RATE_WAIT
import io.legado.rules.SourceConcurrentRate
import io.legado.rules.parseConcurrentRate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicReference

/**
 * 书源 `concurrentRate` 的解析与每源限速。
 *
 * 语义对齐上游 `ConcurrentRateLimiter`（`LegadoTeam/legado @ 330e606`）：固定窗口，
 * `"N/ms"` = 每 ms 毫秒 N 次，纯数字 `"N"` = 每 N 毫秒 1 次。全部用假时钟，
 * 单次用例不真的睡（除了那条**故意**验中断的）。
 */
class SourceConcurrentRateTest {

    @After
    fun clearRecords() {
        SourceConcurrentRate.clear()
    }

    // ── 解析 ────────────────────────────────────────────────────────────

    @Test
    fun `不限速的值一律解析成 null`() {
        listOf(null, "", "   ", "0", "abc", "1/x", "x/1000", "0/1000", "1/-5", "-1").forEach {
            assertNull("concurrentRate=${it?.let { v -> "\"$v\"" }} 不该限速", parseConcurrentRate(it))
        }
    }

    @Test
    fun `纯数字是每 N 毫秒一次`() {
        assertEquals(1 to 3000, parseConcurrentRate("3000"))
    }

    @Test
    fun `斜杠写法是每毫秒 N 次`() {
        assertEquals(2 to 1000, parseConcurrentRate("2/1000"))
        assertEquals(5 to 200, parseConcurrentRate("5/200"))
    }

    // ── 固定窗口 ─────────────────────────────────────────────────────────

    @Test
    fun `窗口内放行 N 次 第 N 加 1 次才等一整窗`() {
        var clock = 0L
        val sleeps = mutableListOf<Long>()
        val now = { clock }
        val sleep: (Long) -> Unit = { sleeps += it; clock += it }

        SourceConcurrentRate.acquire("k1", "2/1000", 10_000, now = now, sleep = sleep)
        SourceConcurrentRate.acquire("k1", "2/1000", 10_000, now = now, sleep = sleep)
        assertTrue("前两次应当场放行，实际等了 $sleeps", sleeps.isEmpty())

        SourceConcurrentRate.acquire("k1", "2/1000", 10_000, now = now, sleep = sleep)
        assertEquals("第三次要等满一个窗口", listOf(1000L), sleeps)
        assertEquals(1000L, clock)
    }

    @Test
    fun `窗口过期后计数重置`() {
        var clock = 0L
        val sleeps = mutableListOf<Long>()
        val now = { clock }
        val sleep: (Long) -> Unit = { sleeps += it; clock += it }

        SourceConcurrentRate.acquire("k2", "1/1000", 10_000, now = now, sleep = sleep)
        clock = 1000 // 窗口自然过期
        SourceConcurrentRate.acquire("k2", "1/1000", 10_000, now = now, sleep = sleep)
        assertTrue("窗口已过期，不该再等，实际等了 $sleeps", sleeps.isEmpty())
    }

    @Test
    fun `不同源互不影响`() {
        var clock = 0L
        val sleeps = mutableListOf<Long>()
        val now = { clock }
        val sleep: (Long) -> Unit = { sleeps += it; clock += it }

        SourceConcurrentRate.acquire("a", "1/1000", 10_000, now = now, sleep = sleep)
        SourceConcurrentRate.acquire("b", "1/1000", 10_000, now = now, sleep = sleep)
        assertTrue("a 与 b 是两个源，不该互相挤，实际等了 $sleeps", sleeps.isEmpty())
    }

    // ── 预算与失败 ───────────────────────────────────────────────────────

    @Test
    fun `超出等待预算就点名报错 而不是无限等`() {
        var clock = 0L
        val now = { clock }
        val sleep: (Long) -> Unit = { clock += it }

        SourceConcurrentRate.acquire("k3", "1/60000", 5_000, now = now, sleep = sleep)
        val error = runCatching {
            SourceConcurrentRate.acquire("k3", "1/60000", 5_000, now = now, sleep = sleep)
        }.exceptionOrNull()

        assertTrue("应当抛 RuleExecutionException，实际 $error", error is RuleExecutionException)
        val message = error?.message.orEmpty()
        assertTrue("消息要带出源自己的原值，实际：$message", message.contains("1/60000"))
        assertTrue("消息要说明等了多久，实际：$message", message.contains("60000"))
    }

    @Test
    fun `等待预算设为 0 等于关闭限速`() {
        var clock = 0L
        val sleeps = mutableListOf<Long>()
        val now = { clock }
        val sleep: (Long) -> Unit = { sleeps += it; clock += it }

        SourceConcurrentRate.acquire("k4", "1/1000", 10_000, now = now, sleep = sleep)
        SourceConcurrentRate.acquire("k4", "1/1000", 0, now = now, sleep = sleep)
        assertTrue("关掉限速后不该等，实际等了 $sleeps", sleeps.isEmpty())
    }

    @Test
    fun `不限速的源不建记录`() {
        SourceConcurrentRate.acquire("k5", null, 10_000)
        SourceConcurrentRate.acquire("k5", "0", 10_000)
        SourceConcurrentRate.acquire(null, "1/1000", 10_000)
        SourceConcurrentRate.acquire("", "1/1000", 10_000)
        assertTrue(SourceConcurrentRate.trackedKeys().isEmpty())
    }

    @Test
    fun `墙钟截止时刻已过时不再等`() {
        var clock = 5_000L
        val now = { clock }
        val sleep: (Long) -> Unit = { }

        SourceConcurrentRate.acquire("k6", "1/60000", 30_000, now = now, sleep = sleep)
        val error = runCatching {
            SourceConcurrentRate.acquire("k6", "1/60000", 30_000, deadlineMs = 1_000, now = now, sleep = sleep)
        }.exceptionOrNull()

        assertTrue("截止时刻已过应当直接报错，实际 $error", error is RuleExecutionException)
        assertTrue(error?.message.orEmpty().contains("已用尽"))
    }

    // ── 诊断 ────────────────────────────────────────────────────────────

    @Test
    fun `排队等待返回真的等过的毫秒数，并单独记到 rate 阶段`() {
        Metrics.reset()
        SourceConcurrentRate.clear()
        var clock = 0L
        val now = { clock }
        val sleep: (Long) -> Unit = { ms -> clock += ms }

        val first = SourceConcurrentRate.acquire("k8", "1/1000", 60_000, now = now, sleep = sleep)
        val second = SourceConcurrentRate.acquire("k8", "1/1000", 60_000, now = now, sleep = sleep)
        assertEquals("第一次当场放行", 0L, first)
        assertEquals("第二次要等满一个窗口", 1_000L, second)

        // 记指标在 RuleRunner 里（引擎不得依赖 io.legado.ops）：当场放行的不记，真等过的记一格。
        val runner = RuleRunner { "" }
        runner.recordRateWait(0L, ok = true)
        runner.recordRateWait(second, ok = true)
        val stage = Metrics.snapshot().stages.firstOrNull { it.stage == STAGE_RATE_WAIT }
        assertNotNull("等过一次就必须有 rate 阶段", stage)
        assertEquals(1L, stage!!.calls)
        assertEquals(1_000L, stage.maxLatencyMs)
    }

    // ── 取消 ────────────────────────────────────────────────────────────

    @Test
    fun `等待中的线程被中断时不吞中断`() {
        SourceConcurrentRate.acquire("k7", "1/5000", 60_000)
        val thrown = AtomicReference<Throwable?>()
        val worker = Thread {
            try {
                SourceConcurrentRate.acquire("k7", "1/5000", 60_000)
            } catch (t: Throwable) {
                thrown.set(t)
            }
        }
        worker.uncaughtExceptionHandler = Thread.UncaughtExceptionHandler { _, t -> thrown.set(t) }
        worker.start()
        Thread.sleep(150)
        worker.interrupt()
        worker.join(5_000)

        assertTrue("等待中的线程应当被中断叫醒", !worker.isAlive)
        assertTrue("中断不该被吞成普通失败，实际 ${thrown.get()}", thrown.get() is InterruptedException)
    }
}
