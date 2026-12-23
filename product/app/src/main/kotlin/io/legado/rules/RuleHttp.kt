package io.legado.rules

import io.legado.AppConfig
import io.legado.port.LogLevel
import io.legado.port.PortBundle
import io.legado.port.logNetwork
import io.legado.rules.RuleRunner.UrlOptions
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.io.InputStream
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/**
 * 规则引擎里「请求构造 / 地址脚本」这层从 `RuleRunner` 抽出（2026-11-11）。
 * 出站安全校验（`validateTarget`）仍留在 `RuleRunner`：它依赖 `io.legado.ops.NetworkSecurity`，
 * 放回 engine 侧已有基线内，避免 `RuleHttp` 新增 engine→infra 依赖。
 * 只搬**不涉及嵌套类型 `UrlOptions`/`Fetched`** 的纯函数，调用点仍是 `runner.xxx(...)`（同包）。
 * 判据：`RuleUrlScriptsTest`（地址 JS）、`LooseUrlOptionsTest`、`RuleHttpGuardTest`、`GoldenRuleTest`。
 */

/** Java HttpClient 的受限请求头（设了会抛 `IllegalArgumentException`，见 [RuleRunner.buildRequest]）。 */
private val RESTRICTED_HEADERS = setOf("connection", "content-length", "expect", "host", "upgrade")

/** 单跳超时上限；`capToDeadline` 与 `fetchDetailedImpl` 共用。 */
internal const val PER_HOP_TIMEOUT_MS = 20_000L

/**
 * 书源顶层 `enabledCookieJar`（上游 `BaseSource.enabledCookieJar`）。
 *
 * - 缺省 / JSON null / 无法解析：true —— 3,700+ 份没写这个字段的源行为不变。
 * - 字面布尔 false、字符串 `"false"`、数字 0：false（对齐 Gson 对 Boolean 字段的宽松转换，
 *   也与 `SourceCodec.boolean` 的容错口径一致）。
 *
 * 与 md3 的差异：上游 false 只关 OkHttp 的 CookieJar，`AnalyzeUrl.setCookie()` 仍会读应用
 * CookieStore；本仓服务端只有库内一层 Cookie，故 false 时连这层的自动读写一起停（记录见
 * `docs/sessions/2026-12-15-M2试点-书源Cookie隔离.md`）。登录头 `loginHeader` 与脚本显式
 * `cookie.*` API 不受此开关影响。
 */
internal fun JsonObject.cookieJarEnabled(): Boolean {
    val primitive = get("enabledCookieJar") as? JsonPrimitive ?: return true
    primitive.booleanOrNull?.let { return it }
    return when (primitive.contentOrNull?.trim()?.lowercase()) {
        "false", "0" -> false
        else -> true
    }
}

/** 地址里剩下的 `{{…}}` 当 JS 表达式求值。 */
internal val URL_VARIABLE_PATTERN = Regex("\\{\\{(.+?)}}")

/** 与上游 `AppPattern.JS_PATTERN` 一字不差：`<js>…</js>`，或 `@js:` 到串尾。 */
internal val URL_JS_PATTERN = Regex("<js>([\\w\\W]*?)</js>|@js:([\\w\\W]*)", RegexOption.IGNORE_CASE)

/** 书源自己的 `header` 字段（`{"User-Agent":"...","Referer":"..."}`）。凭据不在这里合。 */
internal fun RuleRunner.parseSourceHeaders(source: JsonObject): Map<String, String> {
    val headers = mutableMapOf<String, String>()
    val headerStr = source.string("header")?.trim()
    if (!headerStr.isNullOrBlank()) {
        runCatching {
            val elem = Json.parseToJsonElement(headerStr)
            if (elem is JsonObject) {
                elem.entries.filter { it.value is JsonPrimitive }.forEach {
                    headers[it.key] = (it.value as JsonPrimitive).contentOrNull ?: ""
                }
            }
        }
    }
    return headers
}

/**
 * 网络日志的统一上下文：**域名放在最前**。
 * `host` 供合并键与肉眼定位，`url` 截前 120 字符。
 */
internal fun RuleRunner.networkContext(url: String, sourceId: String?): Map<String, String> = mapOf(
    "host" to (runCatching { java.net.URI(url.trim()).host }.getOrNull() ?: "未知"),
    "sourceId" to (sourceId ?: ""),
    "url" to url.take(120),
)

/**
 * 把一次请求的超时压到「剩余预算」以内，预算耗尽则直接中止。
 * `deadlineMs == null` 时原样返回，一个字段都不碰。
 */
internal fun RuleRunner.capToDeadline(
    request: HttpRequest,
    deadlineMs: Long?,
    url: String,
    sourceId: String?,
    /** 源在 `,{...}` 里声明的单跳超时（`UrlOption.timeout`），null = 没声明。 */
    declaredCapMs: Long? = null,
): HttpRequest {
    if (deadlineMs == null && declaredCapMs == null) return request
    val remaining = deadlineMs?.let { it - System.currentTimeMillis() }
    if (remaining != null && remaining <= 0L) {
        logNetwork("书源 JS 执行时间已用尽，中止网络请求", networkContext(url, sourceId))
        RequestFailureTracker.record(RequestFailureKind.RULE_EXEC, networkContext(url, sourceId))
        throw RuleExecutionException("书源 JS 执行时间已用尽，已中止本次网络请求")
    }
    // 三者取最小：整趟剩余预算、源声明的单跳超时、默认单跳上限。
    val limit = listOfNotNull(remaining, declaredCapMs, PER_HOP_TIMEOUT_MS).min()
    // `HttpRequest` 是不可变的，改超时只能重建；headerFilter 恒 true 表示原样保留全部请求头。
    return HttpRequest.newBuilder(request, java.util.function.BiPredicate<String, String> { _, _ -> true })
        .timeout(Duration.ofMillis(limit))
        .build()
}

/**
 * 地址规则里的整段 JS（上游 `AnalyzeUrl.analyzeJs` / `AppPattern.JS_PATTERN`）：
 * `<js>…</js>` 或 `@js:`（一直吃到串尾）。每段的返回值成为新的 `result`，交给下一段。
 */
internal fun RuleRunner.applyUrlScripts(rawUrl: String, keyword: String?, page: Int?, sourceUrl: String): String {
    if (!rawUrl.contains("@js:") && !rawUrl.contains("<js>", ignoreCase = true)) return rawUrl
    val matches = URL_JS_PATTERN.findAll(rawUrl).toList()
    if (matches.isEmpty()) return rawUrl
    var start = 0
    var result = rawUrl
    for (match in matches) {
        if (match.range.first > start) {
            val prefix = rawUrl.substring(start, match.range.first).trim()
            if (prefix.isNotEmpty()) result = prefix.replace("@result", result)
        }
        val code = match.groupValues[2].ifEmpty { match.groupValues[1] }
        jsSandbox.clearLastError()
        val value = jsSandbox.eval(
            code,
            mapOf(
                "result" to result,
                "key" to (keyword ?: ""),
                "keyword" to (keyword ?: ""),
                "page" to page,
                "baseUrl" to sourceUrl,
                "sourceId" to sourceUrl,
            ),
        )
        if (value == null) {
            RequestFailureTracker.record(RequestFailureKind.RULE_EXEC, networkContext(sourceUrl, sourceUrl))
            throw RuleExecutionException("URL 规则里的脚本执行失败：${jsSandbox.lastError ?: "脚本没有返回值"}")
        }
        result = value
        start = match.range.last + 1
    }
    if (rawUrl.length > start) {
        val tail = rawUrl.substring(start).trim()
        if (tail.isNotEmpty()) result = tail.replace("@result", result)
    }
    return result
}

/**
 * 把书源地址里的占位写法换成真实值。`page` 只在调用方真给了页码时才传。
 * [expandScripts] 为 false 表示调用方已先执行过 URL 级 JS，避免同一段脚本跑两遍。
 */
internal fun RuleRunner.renderUrl(
    template: String,
    keyword: String,
    sourceUrl: String,
    page: Int? = null,
    expandScripts: Boolean = true,
): String {
    val expanded = if (expandScripts) applyUrlScripts(template, keyword, page, sourceUrl) else template
    val literals = expanded
        .replace("{{key}}", URLEncoder.encode(keyword, Charsets.UTF_8))
        .replace("{{keyword}}", URLEncoder.encode(keyword, Charsets.UTF_8))
        .replace("{{page}}", (page ?: 1).toString())
        .replace("<key>", URLEncoder.encode(keyword, Charsets.UTF_8))
        .replace("{{source.key}}", URLEncoder.encode(keyword, Charsets.UTF_8))
        .replace("{{source.bookSourceUrl}}", sourceUrl)
        .replace("{{cookie.removeCookie(source.key)}}", "")
    // Legado 把地址里剩下的 `{{…}}` 当 JS 表达式求值（`{{(page-1)*20}}`、`{{java.getDict(…)}}` 等）。
    val context = jsSandbox.threadContext.get()
    val evaluated = URL_VARIABLE_PATTERN.replace(literals) { match ->
        context?.lastError = null
        val value = runCatching {
            jsSandbox.eval(match.groupValues[1], mapOf(
                "key" to keyword,
                "keyword" to keyword,
                "page" to (page ?: 1),
                "baseUrl" to sourceUrl,
                "sourceId" to sourceUrl,
            ))
        }.getOrNull()
        when {
            context?.lastError != null -> match.value
            value == null || value == "undefined" || value == "null" -> ""
            else -> trimJsNumberFraction(value.trim())
        }
    }
    return if (page == null) evaluated else selectPageSegments(evaluated, page)
}

/**
 * 请求构造与逐跳请求头（2026-12-02 从 `RuleRunner` 迁来，逻辑逐行未改）。
 *
 * 为什么搬：这一段是「书源字段 → HttpRequest」的纯装配，和地址脚本同层；
 * 留在 1,679 行的规则主流程里，改一个 header 规则要先穿过几十个解析函数。
 * 判据不变：`RuleHttpGuardTest`、`LooseUrlOptionsTest`、`GoldenRuleTest` 与 HTTP 路由测试。
 */
internal fun RuleRunner.buildRequest(
    initial: URI,
    options: RuleRunner.UrlOptions?,
    keyword: String?,
    sourceId: String?,
    db: PortBundle?,
    /** 书源 `enabledCookieJar`（缺省 true）：false 时不自动带库内 Cookie（读侧见 [effectiveHeaders]）。 */
    useCookieJar: Boolean = true,
): HttpRequest {
    validateTarget(initial)
    val builder = HttpRequest.newBuilder(initial)
        .timeout(Duration.ofSeconds(20))
    val headers = effectiveHeaders(initial, options, sourceId, db, useCookieJar)
    // 默认头只在书源（含登录头与 URL 尾部 options）没有同名项时补上。
    // `HttpRequest.Builder.header()` 是追加而不是覆盖：此前先写默认 Accept-Encoding 再写书源头，
    // 会实际发出 `[gzip, deflate, identity]` 两行；User-Agent 同理。这里统一走 setHeader，
    // 所有请求头在最终请求中都只出现一次，且显式值优先于默认值。
    val defaultHeaders = linkedMapOf(
        "User-Agent" to "legadoQ/0.1",
        "Accept-Encoding" to "gzip, deflate",
    )
    defaultHeaders.forEach { (name, value) ->
        if (headers.keys.none { it.equals(name, ignoreCase = true) }) {
            builder.setHeader(name, value)
        }
    }
    // Java HttpClient 禁止设置这几个头，书源里 `"Connection": "keep-alive"` 极常见 ——
    // 原样传进去直接抛 `IllegalArgumentException：restricted header name`，整个搜索/正文全废
    // （实测懒人听书源：搜索「失败」、什么都搜不到）。这些头由 HttpClient 自己管，过滤掉即可。
    headers
        .filterKeys { it.lowercase() !in RESTRICTED_HEADERS }
        // JDK HttpClient 只收可打印 ASCII 的 header 值：书源 header 脚本拼出中文
        // （外站脚本路径作 Referer 最常见）时会在发请求前抛「invalid header value」，
        // 整条搜索/正文直接失败。未越界的值原样发出，只有非 ASCII 与控制字符按 UTF-8 百分号编码。
        .forEach { (name, value) -> builder.setHeader(name, headerSafe(value)) }
    val method = options?.method?.uppercase() ?: "GET"
    val body = options?.body
    if (method != "GET" && body != null) {
        val rendered = keyword?.let { renderUrl(body, it, initial.toString()) } ?: body
        val charset = options?.charset ?: Charsets.UTF_8
        // 书源只写了 body 没写 Content-Type 时，HttpClient 会发 `text/plain`（或干脆不带），
        // 不少站点的 JSON 接口因此不认：番茄书架的 multidetail 返回
        // `{"code":-1,"message":"Cannot read properties of undefined (reading 'map')"}`，
        // 规则把这个错误当空结果，界面就显示「返回 0 本」。body 长得像 JSON 就补上标准头；
        // 显式给了 Content-Type 的（包括 text/plain）保持原样，不擅自覆盖。
        if (headers.keys.none { it.equals("Content-Type", ignoreCase = true) } &&
            rendered.trimStart().firstOrNull() in listOf('{', '[')
        ) {
            builder.header("Content-Type", "application/json; charset=${charset.name()}")
        }
        builder.method(method, HttpRequest.BodyPublishers.ofString(rendered, charset))
    } else {
        builder.method(method, HttpRequest.BodyPublishers.noBody())
    }
    return builder.build()
}

/**
 * 逐跳合成请求头。凭据必须按**这一跳真正要访问的地址**查，不是按书源的 `bookSourceUrl`：
 * 阅读类站点的书页域名和接口域名经常不是一个（书页 `www.x.com`、接口 `api.x.com`），
 * 按书源域名查会让「在内置浏览器里登录留下的 Cookie」永远发不出去，登录看起来成功却对阅读毫无影响。
 * 优先级照上游 `AnalyzeUrl.setCookie()`：库内登录头 → 该域名的 Cookie 罐 → 本次 URL 自带的 options.headers。
 * Cookie 按键位合并而不是整串覆盖，否则临时 cookie 会把登录留下的其它键抹掉。
 */
internal fun RuleRunner.effectiveHeaders(
    uri: URI,
    options: RuleRunner.UrlOptions?,
    sourceId: String?,
    db: PortBundle?,
    /** 书源 `enabledCookieJar`：false 时不自动带库内该域名的 Cookie（`loginHeader` 不受影响）。 */
    useCookieJar: Boolean = true,
): Map<String, String> {
    val byKey = LinkedHashMap<String, Pair<String, String>>()
    fun put(name: String, value: String) {
        val key = name.lowercase()
        val previous = byKey[key]
        byKey[key] = when {
            key == "cookie" && previous != null -> previous.first to mergeCookieStrings(previous.second, value)
            else -> name to value
        }
    }
    if (db != null && !sourceId.isNullOrBlank()) {
        parseHeaderJson(db.asLoginStateStore().getSourceLoginState(sourceId)?.loginHeader).forEach { (name, value) -> put(name, value) }
        if (useCookieJar) db.asCookieStore().getCookieForUrl(uri.toString())?.let { put("Cookie", it) }
    }
    options?.headers?.forEach { (name, value) -> put(name, value) }
    // 不能写成 apply { ... put(...) }：那个 put 会绑到上面那个局部 put 上，返回的表永远是空的
    val out = LinkedHashMap<String, String>()
    byKey.values.forEach { (name, value) -> out[name] = value }
    return out
}

/** 库内登录头存的是 JSON 对象（`{"Authorization":"...","Cookie":"..."}`）；旧数据里的裸串当 Cookie。 */
internal fun RuleRunner.parseHeaderJson(raw: String?): Map<String, String> {
    val text = raw?.trim().orEmpty()
    if (text.isEmpty()) return emptyMap()
    val parsed = runCatching { Json.parseToJsonElement(text) }.getOrNull()
    if (parsed is JsonObject) {
        return parsed.entries
            .filter { it.value is JsonPrimitive }
            .mapNotNull { (key, value) -> (value as JsonPrimitive).contentOrNull?.let { key to it } }
            .toMap()
    }
    return mapOf("Cookie" to text)
}

/**
 * 合并两段 Cookie 串，后者按键覆盖前者。进来的都已经是 `k=v; k=v` 形态
 * （落库时 `Database.parseCookieString` 已把 Cookie-Editor 的 JSON / Netscape 归一化过），
 * 这里只按第一个 `=` 切，值里再带 `=` 的照原样保留。
 */
internal fun RuleRunner.mergeCookieStrings(base: String?, override: String?): String {
    val merged = linkedMapOf<String, String>()
    listOf(base, override).forEach { raw ->
        raw?.split(';')?.forEach { piece ->
            val entry = piece.trim()
            val split = entry.indexOf('=')
            if (split > 0) merged[entry.substring(0, split)] = entry.substring(split + 1)
        }
    }
    return merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
}

/**
 * 每次 HTTP 往返的唯一出口：生产走共享 client，判据可经 [RuleRunner.httpSendOverride] 注入替身，
 * 从而在不联网的前提下钉住重定向跳数、逐跳 Cookie 与截止时间。
 */
private fun RuleRunner.sendHop(request: HttpRequest): HttpResponse<InputStream> =
    httpSendOverride?.invoke(request) ?: client.send(request, HttpResponse.BodyHandlers.ofInputStream())

internal fun RuleRunner.fetchDetailedImpl(
    url: String,
    options: UrlOptions?,
    keyword: String?,
    sourceId: String? = null,
    database: PortBundle? = null,
    deadlineMs: Long? = null,
    concurrentRate: String? = null,
    /** 书源 `enabledCookieJar`（缺省 true）：false 时不自动保存这一趟的 Set-Cookie。 */
    useCookieJar: Boolean = true,
): RuleRunner.Fetched {
    RuleIoCancellation.ensureActive()
    // 缺口 B：线程池复用会把上一请求的失败算到这次头上（同 JsSandbox.lastError 的口径），入口先清。
    RequestFailureTracker.clear()
    val originHost = runCatching { parseUri(url).host }.getOrNull()
    fetchedFetcher?.let { return it(url) }
    responseFetcher?.let { return RuleRunner.Fetched(url, it(url), 200, emptyMap()) }
    // 每源限速：源写了 concurrentRate 就按它排队（等待有预算，超出即点名报错，见 SourceConcurrentRate）。
    // 放在注入点**之后**：离线判据的替身不该真的睡。
    var rateWait = 0L
    try {
        rateWait = SourceConcurrentRate.acquire(
            sourceId, concurrentRate, AppConfig.concurrentRateWaitMs, deadlineMs,
        )
    } catch (error: Throwable) {
        recordRateWait(rateWait, ok = false)
        throw error
    }
    recordRateWait(rateWait, ok = true)
    val db = database ?: this.database
    var request = buildRequest(parseUri(url), options, keyword, sourceId, db, useCookieJar)
    // 这一趟（跟随重定向的每一跳）收到的 Set-Cookie 原文，最后一起交给响应对象：
    // 上游 Jsoup 的 Connection.Response 就是这个口径 —— 重定向那一跳给的 Cookie，落地时照样能读。
    val cookieJarTrace = mutableListOf<String>()
    // 首次连接偶发失败（连接复用/握手抖动）时重试一次：书源 JS 常在内部 try/catch 吞掉 ajax 异常，
    // 不重试会表现为「规则执行成功但内容为空」这类极难排查的现象。
    var transientAttempt = 0
    repeat(4) {
        RuleIoCancellation.ensureActive()
        // 每一跳都重新算一次剩余预算：这样「4 跳各 20 秒」不会叠乘成 80 秒，
        // 整个抓取被整体约束在调用方给的截止时刻之内。
        val hopRequest = capToDeadline(
            request,
            deadlineMs,
            url,
            sourceId,
            declaredCapMs = options?.timeoutMs?.toLong(),
        )
        val response = try {
            sendHop(hopRequest)
        } catch (error: java.io.IOException) {
            RuleIoCancellation.ensureActive()
            // 缺口 B：超时与一般 IO 分开归因（HttpTimeoutException 是 IOException 子类，先判它）。
            RequestFailureTracker.record(
                if (error is java.net.http.HttpTimeoutException) RequestFailureKind.TIMEOUT else RequestFailureKind.NETWORK_IO,
                networkContext(url, sourceId),
            )
            // 第一次失败是要重试的信号，不是事故；重试还失败才是。以前两次都记 ERROR，
            // 于是一个偶发抖动在日志里和"这本书源彻底读不了"长得一模一样。
            if (transientAttempt == 0) {
                transientAttempt++
                logNetwork("首次连接失败，重试一次", networkContext(url, sourceId) + mapOf("原因" to (error.message ?: error.javaClass.simpleName)), error, LogLevel.WARN)
                sendHop(hopRequest)
            } else {
                logNetwork("网络请求 IO 异常（已重试）", networkContext(url, sourceId) + mapOf("尝试" to (transientAttempt + 1).toString()), error, LogLevel.ERROR)
                throw error
            }
        }
        val setCookies = response.headers().allValues("set-cookie")
        cookieJarTrace += setCookies
        if (useCookieJar && setCookies.isNotEmpty() && db != null && !sourceId.isNullOrBlank()) {
            // 用「当前这一跳」的地址归档：重定向后落地的域名与入口域名可以完全不同，
            // 按入口地址存会把 A 站的 Cookie 发给 B 站。
            val cookieUrl = request.uri().toString()
            setCookies.forEach { cookieStr ->
                db.asCookieStore().setCookieFromSetCookie(cookieUrl, cookieStr)
            }
        }
        if (response.statusCode() !in 300..399) {
            if (response.statusCode() !in 200..299) {
                runCatching { response.body().close() }
                val status = response.statusCode()
                // 缺口 B：429 就近归因 RATE_LIMITED（现状没有独立识别面，先给位置）；其余非 2xx 归 HTTP_STATUS。
                RequestFailureTracker.record(
                    if (status == 429) RequestFailureKind.RATE_LIMITED else RequestFailureKind.HTTP_STATUS,
                    networkContext(url, sourceId) + mapOf("statusCode" to status.toString()),
                )
                logNetwork(
                    "上游返回错误状态码",
                    networkContext(url, sourceId) + mapOf("statusCode" to status.toString()),
                    // 4xx 是"这个源/这个地址不给看"，5xx 才是"对面坏了"。
                    // 两者以前都记 ERROR：5,574 个源里一堆 403/404 是常态，ERROR 因此失去意义。
                    level = if (status in 400..499) LogLevel.WARN else LogLevel.ERROR,
                )
                throw RuleExecutionException("上游返回 HTTP $status")
            }
            // readLimited 自己就在超限时抛 RuleExecutionException，这里不用再判一次
            // （原先的 `bytes.size > MAX_BODY_BYTES` 永远为假，是死分支）。
            val bytes = RuleIoCancellation.useResponseBody(response.body()) { ResponseBody.readLimited(it) }
            val charset = (options?.charset)
            return RuleRunner.Fetched(
                // 落地地址：重定向是这一层自己一跳一跳跟的（`client` 不跟随），
                // 所以 `request.uri()` 就是最终那一跳的 URL —— 脚本正是靠它取真实接口地址。
                url = request.uri().toString(),
                body = ResponseBody.decodeBody(
                    bytes,
                    response.headers().firstValue("content-encoding").orElse(""),
                    charset,
                    response.headers().firstValue("content-type").orElse(null),
                ),
                status = response.statusCode(),
                headers = response.headers().map().mapNotNull { (name, values) ->
                    values.firstOrNull()?.let { name.lowercase() to it }
                }.toMap(),
                setCookies = cookieJarTrace.toList(),
            )
        }
        runCatching { response.body().close() }
        if (options?.followRedirects == false) {
            // 源显式写了 `followRedirects: false`：把 3xx 原样交回去，由脚本自己读 location。
            // 不在这里抛错 —— 有的接口用 302 里的 Set-Cookie 作登录结果，跟随反而会把会话用错地址。
            return RuleRunner.Fetched(
                url = request.uri().toString(),
                body = "",
                status = response.statusCode(),
                headers = response.headers().map().mapNotNull { (name, values) ->
                    values.firstOrNull()?.let { name.lowercase() to it }
                }.toMap(),
                setCookies = cookieJarTrace.toList(),
            )
        }
        val location = response.headers().firstValue("location").orElseThrow { 
            logNetwork("重定向缺少 Location", networkContext(url, sourceId))
            RequestFailureTracker.record(RequestFailureKind.REDIRECT_ANOMALY, networkContext(url, sourceId))
            RuleExecutionException("重定向缺少 Location") 
        }
        val redirect = request.uri().resolve(location); validateTarget(redirect)
        // RFC 7231 + OkHttp 口径：301/302/303 把非 GET/HEAD 的请求降级成 GET 并丢掉正文，
        // 307/308 才保留方法与正文。上游 Legado 用 OkHttp 默认跟随重定向，站点（尤其 POST
        // 搜索/登录接口）依赖这个差异；原样重发 POST 会被部分站判 405 或当成重复提交。
        val followOptions = options?.let { opts ->
            val method = opts.method.uppercase()
            val downgrade = response.statusCode() in 301..303 && method != "GET" && method != "HEAD"
            // 登录头只发「同站」：按注册域比较（上游 `AnalyzeUrl.isLoginHeaderSite:154-170` 同粒度）。
            // 书源常把接口令牌写在 `headers` 里（`{"Authorization":"Bearer …"}`），跨站落地域名
            // 可能只是图片/中转 CDN，照原样带过去等于把凭据交给第三方；同站子域（`img.example.com`
            // → `www.example.com`）保持，避免同域资源被误判成跨站。
            // 基准固定为**首次请求的 host**，不随逐跳漂移——否则 `a.com→b.a.com→cdn.b.a.com`
            // 会一路「同站」下去，等于不判。
            val sameSite = isSameSite(originHost, redirect.host)
            val headers = if (!sameSite) {
                opts.headers.filterKeys { !it.equals("Authorization", ignoreCase = true) }
            } else {
                opts.headers
            }
            if (downgrade || headers.size != opts.headers.size) {
                opts.copy(
                    method = if (downgrade) "GET" else opts.method,
                    body = if (downgrade) null else opts.body,
                    headers = headers,
                )
            } else {
                opts
            }
        }
        request = buildRequest(redirect, followOptions, keyword, sourceId, db, useCookieJar)
    }
    logNetwork("重定向次数超限", networkContext(url, sourceId))
    RequestFailureTracker.record(RequestFailureKind.REDIRECT_ANOMALY, networkContext(url, sourceId))
    throw RuleExecutionException("重定向次数超过限制")
}
