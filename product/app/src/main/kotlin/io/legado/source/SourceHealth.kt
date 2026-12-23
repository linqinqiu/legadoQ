package io.legado.source

import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import io.legado.model.SearchResult
import io.legado.model.SourceDeepCheck
import io.legado.model.SourceHealthCheckItem
import io.legado.rules.RuleRunner
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/**
 * 书源体检。
 *
 * 判据对齐上游 Legado 的 `model/CheckSource.kt`：**带关键词实跑一次搜索，按能否解析出条目定级**，
 * 而不是 GET 一下 `bookSourceUrl` 根域名看返回码。后者两头都错：根域名挂了但搜索主机好的源被判死，
 * 根域名 200 但规则一条取不出的源被判活（本机实测：判死的 46 个里 0 个能出条目，判活的 11 个里 8 个其实零条）。
 *
 * 超时交给 RuleRunner 自己的每请求超时（`search` 是阻塞调用，外层再套 withTimeout 也中断不了 socket 读，
 * 只会得到一个「已经返回 null 但线程还在跑」的假超时）。
 *
 * `webView` / `loginUrl` 这类落在我们能力边界外的源单独定类，不并入「失效」，
 * 免得「一键停用失效源」把还能看的源关掉。
 *
 * 非 HTTP 地址只让「源地址」不可校验，搜索仍照跑；搜索失败或零结果优先保留原分档。
 */
class SourceHealth(private val runner: RuleRunner) {

    /** 单个源的体检。keyword 优先用源自带的 checkKeyWord（上游就是这语义），没有才用调用方给的。 */
    suspend fun probe(
        id: String,
        name: String,
        rawJson: String,
        fallbackKeyword: String,
        slowMs: Long = SLOW_MS,
        deep: Boolean = false,
    ): SourceHealthCheckItem {
        val sourceJson = rawJson.trim().removePrefix("\uFEFF")
        val validation = SourceCodec.validate(sourceJson)
        if (!validation.valid) {
            return item(id, name, ok = false, 0L, category = "invalid", error = validation.errors.firstOrNull() ?: "书源规则语法无效")
        }

        val root = sourceJson.objectValue()
        val sourceUrl = (root.string("bookSourceUrl") ?: root.string("sourceUrl") ?: root.string("url")).orEmpty()
        val sourceAddress = sourceAddressKind(sourceUrl)
        val searchUrl = root.string("searchUrl").orEmpty()
        val loginUrl = root.string("loginUrl").orEmpty()
        // 发现页地址在**顶层 exploreUrl**（`ruleExplore` 里只有条目规则），与 searchUrl 同一层。
        val exploreUrl = root.string("exploreUrl").orEmpty()
        // checkKeyWord 是 ruleSearch 的成员（库内 1,162 个声明它的源全都在这一层），不是顶层字段
        val checkKeyWord = root["ruleSearch"]?.let { (it as? JsonObject)?.string("checkKeyWord") }
        val keyword = (checkKeyWord ?: fallbackKeyword).take(24)
        // webView 由参数解析器如实给出，不再靠对原文做字符串嗅探
        val wantsWebView = runner.splitUrlOptions(searchUrl).second?.webView == true

        if (sourceAddress == SourceAddress.INVALID) {
            return item(
                id, name, ok = false, 0L, category = "broken",
                error = "书源地址不是有效的 HTTP/HTTPS 链接：$sourceUrl（没有发出请求）。",
            )
        }

        /*
         * 没配搜索地址的源**一次网络都不发**，单独定档（用户 2026-10-03：「书源的体检当前出了问题」）。
         * 本机实测：库里 5,574 个源有 652 个顶层 `searchUrl` 与 `ruleSearch.url` 都是空（后者全库皆空，
         * Legado 的搜索地址本来就在顶层），其中 58 个配了发现页、能正常按分类浏览。
         * 以前这一步是让 `runner.search()` 抛「该书源未配置 searchUrl」，落进 `classify()` 的 else
         * → broken「规则失效」→ 计入界面的「连不上」→ 被「一键停用连不上的源 / 一键删除」圈走。
         * 一个从没发出请求的源被说成"连不上"，而且整库 12% 都这样，体检结论就没法看了。
         */
        if (searchUrl.isBlank()) {
            val exploreOnly = exploreUrl.isNotBlank()
            return item(
                id, name, ok = false, 0L,
                category = if (exploreOnly) "explore_only" else "no_search",
                error = if (exploreOnly) "没配搜索地址，但配了发现页：只能按分类浏览，不参与关键词搜索。"
                else "既没配搜索地址也没配发现页，这个源在本服务里做不了任何事（没有发出请求）。",
            )
        }

        val started = System.nanoTime()
        val outcome = withContext(Dispatchers.IO) { runCatching { runner.search(sourceJson, keyword) } }
        val elapsed = (System.nanoTime() - started) / 1_000_000

        val failure = outcome.exceptionOrNull()
        if (failure != null) {
            val message = describe(failure)
            val category = classify(message, loginUrl, wantsWebView)
            return item(id, name, ok = false, elapsed, category = category, statusCode = httpStatusOf(message), error = message.take(220))
        }

        val results = outcome.getOrThrow()
        if (results.isEmpty()) {
            // 能连通、能解析，但规则取不出条目：这是「规则/站点结构问题」，不等于「站点死了」
            val category = if (wantsWebView) "needs_webview" else if (loginUrl.isNotBlank()) "needs_login" else "empty"
            return item(
                id, name, ok = false, elapsed,
                category = category,
                statusCode = 200,
                error = when (category) {
                    "needs_webview" -> "搜索地址要求 webView（要渲染 JS 才有结果）。本服务端没有浏览器内核，只能拿到静态 HTML：这不是源坏了，装浏览器插件或在桌面端用，或者在书源里换一条不需要渲染的搜索地址。"
                    "needs_login" -> "请求成功但零条结果，且书源配了 loginUrl：多半要先登录。"
                    else -> "请求成功但一条都没解析出来：bookList 规则没匹配上，或站点回的是拦截页/空列表。"
                },
            )
        }
        val uncheckable = sourceAddress == SourceAddress.NON_HTTP
        val searchCategory = when {
            uncheckable -> "uncheckable"
            elapsed > slowMs -> "slow"
            else -> "valid"
        }
        val searchNote = if (uncheckable) {
            "源地址不是 HTTP 链接，无法校验源地址；搜索仍成功，搜到 ${results.size} 条（关键词「$keyword」）。"
        } else {
            "搜到 ${results.size} 条（关键词「$keyword」）"
        }
        if (!deep) {
            return item(id, name, ok = !uncheckable, elapsed, searchCategory, statusCode = 200, error = searchNote)
        }

        // 深度体检：只拿第一条结果往下走。目的是把「能搜到书、但点进去读不了」分开报，
        // 否则这种源在界面上和正常源长得一样，用户只能一本本点开试。
        val deepStart = System.nanoTime()
        val deepResult = deepCheck(sourceJson, results.first())
        val deepElapsed = (System.nanoTime() - deepStart) / 1_000_000
        return item(
            id, name,
            ok = !uncheckable && deepResult.ok,
            latencyMs = elapsed + deepElapsed,
            category = if (deepResult.ok) searchCategory else "partial",
            statusCode = 200,
            error = (
                searchNote + "；深度体检：" + if (deepResult.ok) {
                    "详情 → 目录 → 首章正文均通过"
                } else {
                    "${stageLabel(deepResult.stage)} 失败：${deepResult.error.orEmpty()}"
                }
                ).take(300),
            deepCheck = deepResult,
        )
    }

    /**
     * 用搜索的第一条结果依次跑详情 → 目录 → 首章正文，停在第一个失败的环节。
     *
     * 三环都复用 [RuleRunner] 的正常入口，所以以下行为与真实阅读一致：书源的 `concurrentRate`
     * 照常生效（诊断页 `rate` 阶段能看到这一段），媒体直链判定、替换规则也都在。
     * 目录为空单独算失败 —— 空目录不抛异常，但用户点进去一样什么都读不到。
     */
    private suspend fun deepCheck(sourceJson: String, hit: SearchResult): SourceDeepCheck {
        var stage = "details"
        var started = System.nanoTime()
        fun failed(error: String) = SourceDeepCheck(
            stage = stage,
            ok = false,
            latencyMs = (System.nanoTime() - started) / 1_000_000,
            error = error.take(200),
        )

        val details = try {
            runner.details(sourceJson, hit.bookUrl)
        } catch (error: Throwable) {
            throwIfCancelled(error)
            return failed(describe(error))
        }
        val tocUrl = details.tocUrl.ifBlank { hit.bookUrl }

        stage = "toc"
        started = System.nanoTime()
        val chapters = try {
            runner.chapters(sourceJson, tocUrl)
        } catch (error: Throwable) {
            throwIfCancelled(error)
            return failed(describe(error))
        }
        if (chapters.isEmpty()) return failed("目录一条都没解析出来（tocUrl=$tocUrl）")

        stage = "content"
        started = System.nanoTime()
        val chapter = chapters.first()
        val content = try {
            runner.content(sourceJson, chapter.url, hit.name, hit.bookUrl)
        } catch (error: Throwable) {
            throwIfCancelled(error)
            return failed(describe(error))
        }
        if (content.content.isBlank()) return failed("首章《${chapter.title.take(30)}》的正文是空的")

        return SourceDeepCheck(stage = "content", ok = true, latencyMs = (System.nanoTime() - started) / 1_000_000)
    }

    /** 取消不是「体检失败」：用户停了或超时就该整轮退出，别把 CancellationException 记成某环节坏了。 */
    private fun throwIfCancelled(error: Throwable) {
        if (error is CancellationException) throw error
    }

    private fun stageLabel(stage: String): String = when (stage) {
        "details" -> "详情页解析"
        "toc" -> "目录解析"
        "content" -> "首章正文提取"
        else -> stage
    }

    private fun sourceAddressKind(rawUrl: String): SourceAddress {
        val normalized = rawUrl.substringBefore("##").substringBefore("#").trim()
        val fixed = if (normalized.startsWith("//")) "https:$normalized" else normalized
        val uri = runCatching { URI(fixed) }.getOrNull() ?: return SourceAddress.INVALID
        val scheme = uri.scheme?.lowercase() ?: return SourceAddress.INVALID
        if (scheme != "http" && scheme != "https") return SourceAddress.NON_HTTP

        val authority = uri.rawAuthority?.takeIf { it.isNotBlank() } ?: return SourceAddress.INVALID
        val hostPort = authority.substringAfterLast('@')
        if (hostPort.endsWith(':')) return SourceAddress.INVALID
        val host = if (hostPort.startsWith("[")) hostPort.substringBefore(']').removePrefix("[")
        else hostPort.substringBeforeLast(':')
        if (host.isBlank()) return SourceAddress.INVALID
        val port = if (hostPort.startsWith("[")) hostPort.substringAfter(']').removePrefix(":")
        else if (':' in hostPort) hostPort.substringAfterLast(':') else ""
        if (port.isNotEmpty() && port.toIntOrNull() !in 0..65535) return SourceAddress.INVALID
        return SourceAddress.HTTP
    }

    private fun item(
        id: String,
        name: String,
        ok: Boolean,
        latencyMs: Long,
        category: String,
        statusCode: Int = 0,
        error: String? = null,
        deepCheck: SourceDeepCheck? = null,
    ) = SourceHealthCheckItem(
        id = id,
        name = name,
        ok = ok,
        latencyMs = latencyMs,
        statusCode = statusCode,
        statusCategory = category,
        error = error,
        deepCheck = deepCheck,
    )

    /** 只有「确认真连不上」才判 unreachable；TLS/证书这类要单独留出来，别和死站混成一类。 */
    private fun classify(message: String, loginUrl: String, wantsWebView: Boolean): String = when {
        message.contains("UnknownHost", true) || message.contains("无法解析", true) || message.contains("没有可用的搜索地址", true) -> "unreachable"
        message.contains("SSLException", true) || message.contains("证书", true) || message.contains("handshake", true) || message.contains("PKIX", true) -> "tls"
        message.contains("Connection refused", true) || message.contains("Connection reset", true) ||
            message.contains("SocketTimeout", true) || message.contains("timed out", true) || message.contains("超时", true) -> "unreachable"
        httpStatusOf(message) == 401 || httpStatusOf(message) == 403 -> "blocked"
        // 429 是「你来得太勤」，不是站点死了也不是规则坏了；本地 concurrentRate 等待超预算同样归这里。
        // 以前两条都落进 else → broken（「体检异常」），会被一键停用圈走。
        httpStatusOf(message) == 429 || message.contains("Too Many Requests", true) ||
            message.contains("并发率限制", true) -> "rate_limited"
        wantsWebView -> "needs_webview"
        loginUrl.isNotBlank() && message.contains("登录", true) -> "needs_login"
        message.contains("URL 格式无效") || message.contains("未解析变量") || message.contains("规则", true) -> "broken"
        else -> "broken"
    }

    private fun httpStatusOf(message: String): Int =
        Regex("""\b(?:HTTP |status[= ])?(4\d\d|5\d\d)\b""").find(message)?.groupValues?.get(1)?.toIntOrNull() ?: 0

    private fun describe(error: Throwable?): String {
        if (error == null) return "未知错误"
        return generateSequence(error) { cause -> cause.cause?.takeIf { it !== cause } }
            .map { (it::class.simpleName ?: "Error") + ": " + (it.message ?: "") }
            .joinToString(" ← ")
            .take(300)
    }

    private enum class SourceAddress { HTTP, NON_HTTP, INVALID }

    private companion object {
        const val SLOW_MS = 2_500L
    }
}

private fun String.objectValue(): JsonObject =
    runCatching { Json.parseToJsonElement(this).jsonObject }.getOrDefault(JsonObject(emptyMap()))

private fun JsonObject.string(key: String): String? =
    (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotBlank() }
