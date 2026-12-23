package io.legado.rules

/**
 * 规则网络请求的**逐次失败归因**（缺口 B，审计 `docs/research/审计-缺口B失败归因枚举-2026-12-23.md`）。
 *
 * 与 [io.legado.port.LogCategory] 的关系：那是日志面（类别 + 等级 + 消息），本枚举是
 * **单次请求**的失败种类 —— 书源健康面板要的「该源最近 24h 失败以 LOGIN_REQUIRED 为主」
 * 这类归因，日志类别给不了。
 *
 * 只露信号、不改变任何重试行为（`RuleHttp` 的首次连接重试保持原样）。
 * [RATE_LIMITED] 与 [LOGIN_REQUIRED] 现状没有独立识别面：429 在状态码处就近归因，
 * 登录态失效仍是 `JsSandbox.lastError` 的字符串回传，本枚举先给位置，识别后填。
 */
enum class RequestFailureKind(
    val retriable: Boolean,
    /** 归因口径（本地/网络、站点、规则…），展示面直接用。 */
    val attribution: String,
) {
    NETWORK_IO(true, "本地/网络"),
    TIMEOUT(true, "网络"),
    HTTP_STATUS(false, "站点"),
    REDIRECT_ANOMALY(false, "站点变化"),
    RULE_EXEC(false, "书源规则"),
    LOGIN_REQUIRED(false, "登录"),
    RATE_LIMITED(true, "限流"),
    SITE_CHANGED(false, "站点变化"),
}

/** 一次请求的失败记录：种类 + 调用方给的上下文（host/sourceId/statusCode…）。 */
data class RequestFailure(
    val kind: RequestFailureKind,
    val context: Map<String, String> = emptyMap(),
) {
    val retriable: Boolean get() = kind.retriable
}

/**
 * 线程隔离的「最近一次请求失败」holder，照 [JsSandbox.lastError] 的 ThreadLocal 模式：
 * 线程池复用会把上一请求的失败算到这次头上，所以 [fetchDetailedImpl] 入口先 [clear]。
 * 成功路径不清：面板要的是「最近失败」，不是「本次是否失败」。
 */
internal object RequestFailureTracker {
    private val last = ThreadLocal<RequestFailure?>()

    fun record(kind: RequestFailureKind, context: Map<String, String> = emptyMap()) {
        last.set(RequestFailure(kind, context))
    }

    val current: RequestFailure?
        get() = last.get()

    fun clear() {
        last.remove()
    }
}
