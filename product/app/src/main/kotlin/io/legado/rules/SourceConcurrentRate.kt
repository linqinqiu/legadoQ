package io.legado.rules

import io.legado.ops.Metrics
import java.util.concurrent.ConcurrentHashMap

/** 诊断页里的阶段名：排队等待单独一格，避免混进 `http` 让人误判站点慢。 */
internal const val STAGE_RATE_WAIT = "rate"

/**
 * 书源顶层字段 `concurrentRate` 的解析：`null` = 不限速，否则 `(窗口内次数上限, 窗口毫秒)`。
 *
 * 语法照上游 `ConcurrentRateLimiter`（`LegadoTeam/legado @ 330e606`）：
 * - 空 / `"0"` → 不限速；
 * - `"N/ms"` → 每 `ms` 毫秒最多 `N` 次（`/` 前是次数、后是毫秒）；
 * - 纯数字 `"N"` → 每 `N` 毫秒最多 1 次。
 *
 * **任何脏值都归"不限速"**：源里的 `"0/1000"`、`"abc"`、`"1/x"` 不该让整本书读不了。
 * 与上游唯一的收紧是负值（上游 `"1/-5"` 实际等价不限速，这里显式返回 null，意图更清楚）。
 */
internal fun parseConcurrentRate(raw: String?): Pair<Int, Int>? {
    val text = raw?.trim().orEmpty()
    if (text.isEmpty() || text == "0") return null
    val slash = text.indexOf('/')
    return if (slash > 0) {
        val accessLimit = text.take(slash).toIntOrNull()
        val interval = text.substring(slash + 1).toIntOrNull()
        if (accessLimit == null || interval == null || accessLimit <= 0 || interval <= 0) {
            null
        } else {
            accessLimit to interval
        }
    } else {
        val interval = text.toIntOrNull() ?: return null
        if (interval <= 0) null else 1 to interval
    }
}

/**
 * 每源限速（书源 `concurrentRate`）：固定窗口，窗口内放行 `accessLimit` 次，超出则等。
 *
 * 为什么要有这一层：书源配了 `concurrentRate` 是源作者的防封约定（本机库 42/5,600 条），
 * 我们此前只在体检里告警、没有任何执行点（见 `docs/research/研究-每源并发率契约与落地判据-2026-12-01.md`）。
 * 端点级 `Semaphore` 管的是"同时几个"，管不了"每源每秒几次"。
 *
 * 与上游的**唯一有意偏离**：不是无限等，而是有等待预算（`waitBudgetMs`，来自
 * `AppConfig.concurrentRateWaitMs`）。上游的等待者是"用户正在看的那一个请求"，能等；
 * 服务端这里可能是批量体检的 16 路并行或缓存预取，无限等会把 IO 线程一起拖住。
 * 超出预算抛 [RuleExecutionException] 并带上原值与毫秒数，让人一眼看出是源写了限速。
 *
 * 记录是**进程级、按键（`bookSourceUrl`）共享**的，与上游 `ConcurrentRateLimiter` 的
 * `companion object` 记录一致；不随删源回收（键空间 = 启用源数 × 一个小对象，可忽略）。
 */
internal object SourceConcurrentRate {

    private class Record(
        var time: Long,
        var accessLimit: Int,
        var interval: Long,
        var frequency: Int,
    )

    private val records = ConcurrentHashMap<String, Record>()

    /**
     * 取得一次放行；需要等待时按窗口剩余时间阻塞等待（可被线程中断取消）。
     *
     * @param key `bookSourceUrl`；`null`/空白时直接放行（例如 JS 里没有源上下文的裸 `ajax`）。
     * @param raw 书源 `concurrentRate` 原值。
     * @param waitBudgetMs 本次允许的累计等待上限；`<= 0` 等于关闭限速。
     * @param deadlineMs 外层墙钟截止时刻（JS `execute()` 那条路径才会给），与 [waitBudgetMs] 取小。
     * @param now / @param sleep 只为判据注入假时钟；生产默认即系统时钟与 [Thread.sleep]。
     */
    fun acquire(
        key: String?,
        raw: String?,
        waitBudgetMs: Long,
        deadlineMs: Long? = null,
        now: () -> Long = System::currentTimeMillis,
        sleep: (Long) -> Unit = { Thread.sleep(it) },
    ) {
        if (waitBudgetMs <= 0L) return
        val (accessLimit, interval) = parseConcurrentRate(raw) ?: return
        val sourceKey = key?.takeIf { it.isNotBlank() } ?: return
        var waited = 0L
        var failed = false
        try {
            while (true) {
                // 等待期间用户可能已经取消（关闭阅读器/翻走）：每轮都过一遍取消检查点。
                RuleIoCancellation.ensureActive()
                val remainingWait = claim(sourceKey, accessLimit, interval.toLong(), now())
                if (remainingWait <= 0L) return
                val budget = budgetOf(waitBudgetMs, deadlineMs, now)
                if (waited + remainingWait > budget) {
                    throw RuleExecutionException(
                        "书源并发率限制：需等待 $remainingWait 毫秒，已超出本次等待预算 ${(budget - waited).coerceAtLeast(0)} 毫秒" +
                            "（concurrentRate=$raw）",
                    )
                }
                sleep(remainingWait)
                waited += remainingWait
            }
        } catch (error: Throwable) {
            failed = true
            throw error
        } finally {
            // 只有真的等过才记：不限速/当场放行的请求不该在诊断里凭空多一格调用数。
            if (waited > 0L) Metrics.recordStage(STAGE_RATE_WAIT, waited, ok = !failed)
        }
    }

    /** 本次调用还剩多少等待预算；带 `deadlineMs` 时取两者小值（与 `capToDeadline` 同一口径）。 */
    private fun budgetOf(waitBudgetMs: Long, deadlineMs: Long?, now: () -> Long): Long {
        if (deadlineMs == null) return waitBudgetMs
        val remaining = deadlineMs - now()
        if (remaining <= 0L) throw RuleExecutionException("书源 JS 执行时间已用尽，已取消本次并发等待")
        return minOf(waitBudgetMs, remaining)
    }

    /**
     * 固定窗口判定：返回 0 = 现在放行；> 0 = 还需等待的毫秒数。
     * 与上游 `ConcurrentRateLimiter.fetchStart()` 逐条对应（窗口过期即重置计数）。
     */
    private fun claim(sourceKey: String, accessLimit: Int, interval: Long, now: Long): Long {
        var record = records[sourceKey]
        if (record == null) {
            // 新键：本次就是窗口内第 1 次。竞态下两个线程都可能建记录，后建的那条被丢弃，
            // 两个线程都放行 —— 与上游 computeIfAbsent 的 isNewRecord 分支同效。
            record = Record(now, accessLimit, interval, 1)
            val existing = records.putIfAbsent(sourceKey, record)
            if (existing == null) return 0L
            record = existing
        }
        synchronized(record) {
            // 书源被编辑后限速值会变：照上游 updateConcurrentRate 的口径就地采纳新值，不改窗口起点。
            record.accessLimit = accessLimit
            record.interval = interval
            if (now >= record.time + record.interval) {
                record.time = now
                record.frequency = 1
                return 0L
            }
            if (record.frequency < record.accessLimit) {
                record.frequency++
                return 0L
            }
            return record.time + record.interval - now
        }
    }

    /** 判据用：清空全部记录，避免用例之间互相污染。 */
    internal fun clear() {
        records.clear()
    }

    /** 判据用：当前有记录的键（确认"不限速的值不建记录"）。 */
    internal fun trackedKeys(): Set<String> = records.keys.toSet()
}
