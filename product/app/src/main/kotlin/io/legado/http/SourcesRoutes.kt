package io.legado.http

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.websocket.*
import io.ktor.websocket.*
import io.legado.data.Database
import io.legado.data.cookieBucket
import io.legado.data.cookieBucketMentions
import io.legado.data.cookieBucketState
import io.legado.data.exportSources
import io.legado.data.getCookieForUrl
import io.legado.data.getSource
import io.legado.data.getSourceLoginState
import io.legado.data.importSources
import io.legado.data.listCookieBucketStates
import io.legado.data.listCookieBuckets
import io.legado.data.listSources
import io.legado.data.parseCookieString
import io.legado.data.removeCookieBucket
import io.legado.data.removeSourceLoginHeader
import io.legado.data.removeSourceLoginInfo
import io.legado.data.SourceRepository
import io.legado.data.saveSourceLoginHeader
import io.legado.data.saveSourceLoginInfo
import io.legado.data.setCookieForUrl
import io.legado.data.VersionConflict
import io.legado.ops.LogRedaction
import io.legado.model.ApiError
import io.legado.model.BatchSourceRequest
import io.legado.model.DictLookupRequest
import io.legado.model.DictLookupResponse
import io.legado.model.ExternalLoginStatus
import io.legado.model.GlobalCookieEntry
import io.legado.model.GlobalCookieListResponse
import io.legado.model.ImportRequest
import io.legado.model.OrderResult
import io.legado.model.SourceBrowserCookieResponse
import io.legado.model.SourceBrowserInlineRequest
import io.legado.model.SourceBrowserInlineResponse
import io.legado.model.SourceBrowserSessionRequest
import io.legado.model.SourceBrowserSessionResponse
import io.legado.model.SourceCookieRemoveResponse
import io.legado.model.SourceCredentialStatus
import io.legado.model.SourceHealthCheckRequest
import io.legado.model.SourceLoginActionRequest
import io.legado.model.SourceLoginCookieResponse
import io.legado.model.SourceLoginCookieUpdateRequest
import io.legado.model.SourceLoginHeaderUpdateRequest
import io.legado.model.SourceLoginInfoUpdateRequest
import io.legado.model.SourceLoginUiActionRequest
import io.legado.model.SourceLoginUiRenderRequest
import io.legado.model.SourceLoginUiResponse
import io.legado.model.SourceOrderRequest
import io.legado.model.SourceValidateRequest
import io.legado.model.SourceWriteRequest
import io.legado.rules.RuleRunner
import io.legado.rules.loginUiVersion
import io.legado.rules.renderLoginUiV2
import io.legado.rules.executeLoginUiActionV2
import io.legado.rules.parseLoginUi
import io.legado.rules.executeLoginAction
import io.legado.rules.checkLoginStatus
import io.legado.model.DebugStep
import io.legado.model.GlobalCookieDetailResponse
import io.legado.model.GlobalCookieWriteRequest
import io.legado.model.GlobalCookieWriteResponse
import io.legado.source.ExternalBrowserLogin
import io.legado.source.ProxiedPayload
import io.legado.source.SourceDebugger
import io.legado.source.WebViewException
import io.legado.source.WebViewProxy
import java.net.IDN
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * 从 `Routes.kt` 拆出（0.8.2 结构重排）：书源列表与批量整理、单源读写校验调试、登录与凭据、内置浏览器代理。
 * 处理器文本逐字未动；本函数由 `Routes.kt` 的 `apiRoutes` 挂在 `route("/api")` 内，顺序与拆前一致。
 * 契约核对：`web/test/ApiCatalog.test.ts` 把本目录全部 `*Routes.kt` 视为挂在 `/api` 之下逐条比对。
 */
fun Route.sourcesRoutes(
    database: Database,
    runner: RuleRunner,
    webView: WebViewProxy,
    externalLogin: ExternalBrowserLogin,
    debugger: SourceDebugger,
) {
    /**
     * 组合层只认一个 `(String) -> Unit` 的日志函数，不认 Ktor 的 `Application`
     * —— `SourceRepository` 住在 `data/`，不该知道 HTTP 存在。
     */
    fun repositoryFor(call: ApplicationCall) =
        SourceRepository(database, runner) { message -> call.application.log.info(message) }

        get("/sources") {
            call.respond(repositoryFor(call).list(call.request.queryParameters["q"]))
        }
        // 全局登录凭据表：删书源不再连带清桶（凭据按注册域共享），所以必须有个地方
        // 能看见全部、能逐个撤掉 —— 否则就成了"看不见又删不掉"。
        get("/cookies") {
            val rows = withContext(Dispatchers.IO) {
                // 一次扫描拿到全部桶的计数：逐桶查以前把这个接口拖到 2 分半
                val mentions = database.cookieBucketMentions()
                database.listCookieBucketStates().map { state ->
                    GlobalCookieEntry(
                        domain = state.domain,
                        keys = (state.persistentKeys + state.sessionKeys).distinct(),
                        mentionedBy = mentions[state.domain] ?: 0,
                        sessionKeys = state.sessionKeys,
                        droppedKeys = state.droppedKeys,
                        headerChars = state.headerChars,
                        oversized = state.oversized,
                    )
                }
            }
            call.respond(GlobalCookieListResponse(count = rows.size, cookies = rows))
        }
        delete("/cookies") {
            if (!call.requireSameOriginWrite()) return@delete
            val target = call.cookieTargetParameter()
            if (target.isNullOrBlank()) {
                call.respond(
                    HttpStatusCode.BadRequest,
                    ApiError("missing_parameter", "缺少 u（或 url）参数（要删除哪个域的凭据）"),
                )
                return@delete
            }
            val removed = withContext(Dispatchers.IO) { database.removeCookieBucket(target) }
            call.respond(mapOf("ok" to true, "removed" to removed))
        }
        // 单桶的**值**：列表接口刻意只回键名（值不进列表），但「编辑」得先把现有串摆出来，
        // 否则用户只能盲填。只按域读一个桶，不扫描全表。
        get("/cookies/detail") {
            val target = call.cookieTargetParameter()
            if (target.isNullOrBlank()) {
                call.respond(
                    HttpStatusCode.BadRequest,
                    ApiError("missing_parameter", "缺少 u（或 url）参数（要读哪个域的凭据）"),
                )
                return@get
            }
            val state = withContext(Dispatchers.IO) { database.cookieBucketState(target) }
            val value = withContext(Dispatchers.IO) { database.getCookieForUrl(target) }
            if (value.isNullOrBlank()) {
                call.respond(HttpStatusCode.NotFound, ApiError("cookie_not_found", "这个域还没有凭据"))
                return@get
            }
            call.respond(
                GlobalCookieDetailResponse(
                    domain = state.domain,
                    cookie = value,
                    sessionKeys = state.sessionKeys,
                    droppedKeys = state.droppedKeys,
                ),
            )
        }
        // 写入一个域的凭据：按注册域归桶，沿用 setCookieForUrl 的**按键合并**（同名覆盖、其余保留）。
        // 与书源登录弹层里的「粘贴 Cookie」是同一条落库路径，这里只是把入口开到全局管理页。
        post("/cookies") {
            if (!call.requireSameOriginWrite()) return@post
            val req = runCatching { call.receive<GlobalCookieWriteRequest>() }.getOrElse {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON"))
                return@post
            }
            val url = req.url.trim()
            val cookie = req.cookie.trim()
            if (url.isBlank()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 url（这份凭据属于哪个站点）"))
                return@post
            }
            if (cookie.isBlank()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 cookie（要写入的凭据串）"))
                return@post
            }
            val normalizedUrl = normalizeCookieSite(url)
            if (normalizedUrl == null) {
                call.respond(
                    HttpStatusCode.BadRequest,
                    ApiError("invalid_url", "url 不是有效的站点地址或域名，请填 HTTP(S) 链接、域名或 IP（端口可选）"),
                )
                return@post
            }
            val domain = database.cookieBucket(normalizedUrl)
            if (domain.isBlank()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_url", "从 $url 认不出注册域，请填完整地址或裸域名"))
                return@post
            }
            if (database.parseCookieString(cookie).isEmpty()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_cookie", "这份凭据解析不出任何键值对，应当形如 k=v; k2=v2"))
                return@post
            }
            val saved = withContext(Dispatchers.IO) { database.setCookieForUrl(normalizedUrl, cookie) }
            if (!saved) {
                call.respond(HttpStatusCode.InternalServerError, ApiError("write_failed", "凭据没有写进库里，请重试"))
                return@post
            }
            // 回合并之后这个桶的键数：界面据此更新「共几条」，不用再拉一遍全表。
            val count = withContext(Dispatchers.IO) {
                database.getCookieForUrl(normalizedUrl)?.let { database.parseCookieString(it).size } ?: 0
            }
            call.respond(GlobalCookieWriteResponse(ok = true, domain = domain, count = count))
        }
        post("/sources/batch") {
            if (!call.requireSameOriginWrite()) return@post
            val req = call.receive<BatchSourceRequest>()
            if (req.ids.isEmpty()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("empty_selection", "请先选择需要操作的书源"))
                return@post
            }
            try {
                // 动作白名单、事务边界与「动作 → 回执文案」都在组合层，
                // 这里只把「参数错」与「真失败」翻译成 HTTP 语义。
                call.respond(repositoryFor(call).batchUpdate(req.ids, req.action, req.group))
            } catch (error: IllegalArgumentException) {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_action", error.message ?: "无效的批量操作"))
            } catch (error: Throwable) {
                call.application.log.error("source batch operation failed", error)
                call.respond(HttpStatusCode.InternalServerError, ApiError("batch_failed", error.message ?: "批量操作失败"))
            }
        }
        post("/sources/health-check") {
            // 这个接口会让服务端对全部启用书源发起外呼，属于「能被跨站触发的资源消耗」，
            // 因此和其余写接口一样要 CSRF；原来还把请求体解析失败吞成默认值，等于允许空体跨站触发。
            if (!call.requireSameOriginWrite()) return@post
            val req = runCatching { call.receive<SourceHealthCheckRequest>() }.getOrElse {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON")); return@post
            }
            // 取数、并发编排、结论落库都在组合层：这条路由只负责把请求体翻成调用参数。
            call.respond(repositoryFor(call).healthCheck(req))
        }
        get("/sources/export") {
            call.respondText(
                text = Json.encodeToString(repositoryFor(call).exportSources(call.request.queryParameters.getAll("id"))),
                contentType = ContentType.Application.Json.withCharset(Charsets.UTF_8),
            )
        }
        post("/sources/import") {
            if (!call.requireSameOriginWrite()) return@post
            val response = repositoryFor(call).importSources(call.receive<ImportRequest>().sources)
            call.application.log.info("source import completed: imported={}, updated={}, skipped={}", response.imported, response.updated, response.skipped)
            call.respond(response)
        }
        // 注册在 `/sources/{id}` 之前：字面段本来就优先于参数段，但顺序摆在这儿，
        // 读代码的人不用去查路由树的优先级就能确定 `PUT /sources/order` 打的是哪一个。
        put("/sources/order") {
            if (!call.requireSameOriginWrite()) return@put
            val request = runCatching { call.receive<SourceOrderRequest>() }.getOrElse {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON")); return@put
            }
            if (request.ids.isEmpty()) {
                call.respond(HttpStatusCode.BadRequest, ApiError("empty_order", "没有要排序的书源")); return@put
            }
            call.respond(OrderResult(repositoryFor(call).reorder(request.ids)))
        }
        delete("/sources/order") {
            if (!call.requireSameOriginWrite()) return@delete
            call.respond(OrderResult(repositoryFor(call).clearOrder()))
        }
        route("/sources/{id}") {
            get {
                val source = repositoryFor(call).get(call.parameters["id"]!!)
                if (source == null) call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")) else call.respond(source)
            }
            put {
                if (!call.requireSameOriginWrite()) return@put
                val request = call.receive<SourceWriteRequest>()
                try { call.respond(repositoryFor(call).save(request.json, request.version)); call.application.log.info("source updated: {}", call.parameters["id"]) }
                catch (_: VersionConflict) { call.respond(HttpStatusCode.Conflict, ApiError("version_conflict", "书源已在其他页面更新，请刷新后重试")) }
                catch (error: IllegalArgumentException) { call.respond(HttpStatusCode.BadRequest, ApiError("invalid_source", error.message ?: "书源无效")) }
            }
            delete {
                if (!call.requireSameOriginWrite()) return@delete
                if (repositoryFor(call).delete(call.parameters["id"]!!)) { call.application.log.info("source deleted: {}", call.parameters["id"]); call.respond(HttpStatusCode.NoContent) } else call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在"))
            }
            post("/validate") {
                if (!call.requireSameOriginWrite()) return@post
                // 带草稿时校验编辑器里的未保存内容：否则「校验」永远在检查上一次落库的旧版本。
                val draft = runCatching { call.receive<SourceValidateRequest>().json }.getOrNull()?.takeIf { it.isNotBlank() }
                val result = repositoryFor(call).validate(call.parameters["id"]!!, draft)
                    ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                call.respond(result)
            }
            post("/dict") {
                // 字典是只读查询（不落库），所以不走同源写门；出站仍由 RuleRunner 的 fetch 过 SSRF 闸门。
                val source = repositoryFor(call).get(call.parameters["id"]!!)
                    ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                val text = runCatching { call.receive<DictLookupRequest>().text }.getOrNull()?.trim().orEmpty()
                if (text.isEmpty()) {
                    call.respond(HttpStatusCode.BadRequest, ApiError("bad_request", "要查询的文字不能为空")); return@post
                }
                val result = runner.dict(source.json, text)
                if (result == null) {
                    call.respond(HttpStatusCode.BadRequest, ApiError("no_dict_rule", "该书源没有配置字典规则（dictRule）"))
                } else {
                    call.respond(DictLookupResponse(result))
                }
            }
            get("/debug") {
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@get }
                val keyword = call.request.queryParameters["keyword"]?.takeIf { it.isNotBlank() } ?: "测试"
                val targetBookUrl = call.request.queryParameters["bookUrl"]
                val chapterIndex = call.request.queryParameters["chapterIndex"]?.toIntOrNull() ?: 0
                call.response.cacheControl(CacheControl.NoStore(null))
                call.respondTextWriter(ContentType.Text.EventStream) {
                    write("event: start\ndata: ${jsonEvent("开始调试 ${source.id}｜关键词「$keyword」")}\n\n"); flush()
                    // 各阶段最坏要等满引擎超时，所以边跑边发：驱动器在 IO 线程里往 channel 塞，
                    // 这里逐条写回前端。客户端断开时 `write` 抛取消，IO 侧的发送只是 trySend 失败，不会挂住。
                    val steps = Channel<DebugStep>(Channel.UNLIMITED)
                    coroutineScope {
                        launch(Dispatchers.IO) {
                            runCatching { debugger.flow(source.json, keyword, targetBookUrl, chapterIndex) { steps.trySend(it) } }
                                .onFailure { steps.trySend(DebugStep("调试", "驱动器异常", it.message ?: it.javaClass.simpleName, false)) }
                            steps.close()
                        }
                        for (step in steps) {
                            write("event: step\ndata: ${debugJson.encodeToString(DebugStep.serializer(), step)}\n\n"); flush()
                        }
                    }
                    write("event: done\ndata: ${jsonEvent("调试结束")}\n\n"); flush()
                }
            }
            get("/explore") {
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@get }
                call.respond(runCatching { runner.exploreTabs(source.json) }.getOrElse { error ->
                    call.respond(HttpStatusCode.BadGateway, ApiError("explore_failed", error.message ?: "发现页解析失败")); return@get
                })
            }
            get("/login-ui") {
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@get }
                // v2 的字段由 loginUrl 里的 loginUi(state) 现算；v1 是静态（或 @js:）数组。
                val version = runner.loginUiVersion(source.json)
                val rendered = if (version == 2) runner.renderLoginUiV2(source.json) else null
                val items = rendered?.rows ?: if (version == 2) emptyList() else runner.parseLoginUi(source.json)
                val state = database.getSourceLoginState(source.id)
                val sourceObj = runCatching { Json.parseToJsonElement(source.json).jsonObject }.getOrNull()
                val sourceName = (sourceObj?.get("bookSourceName") as? JsonPrimitive)?.contentOrNull ?: source.id
                val loginUrl = (sourceObj?.get("loginUrl") as? JsonPrimitive)?.contentOrNull
                call.respond(
                    SourceLoginUiResponse(
                        sourceId = source.id,
                        sourceName = sourceName,
                        hasLogin = items.isNotEmpty() || !loginUrl.isNullOrBlank() || sourceObj?.get("loginCheckJs") != null,
                        loginUi = items,
                        loginUrl = loginUrl,
                        loginInfo = state?.loginInfo ?: emptyMap(),
                        loginHeader = state?.loginHeader,
                        sourceVariable = state?.sourceVariable,
                        loginIsScript = runner.loginIsScript(source.json),
                        loginCanOpenBrowser = runner.loginCanOpenBrowser(source.json),
                        cookieDomains = WebViewProxy.credentialDomains(source.json),
                        loginUiVersion = version,
                        loginUiError = rendered?.error,
                    )
                )
            }
            post("/login-ui/render") {
                if (!call.requireSameOriginWrite()) return@post
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                val req = runCatching { call.receive<SourceLoginUiRenderRequest>() }.getOrElse {
                    call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON")); return@post
                }
                call.respond(runner.renderLoginUiV2(source.json, req.state))
            }
            post("/login-ui/action") {
                if (!call.requireSameOriginWrite()) return@post
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                val req = runCatching { call.receive<SourceLoginUiActionRequest>() }.getOrElse {
                    call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON")); return@post
                }
                if (req.action.isBlank()) {
                    call.respond(HttpStatusCode.BadRequest, ApiError("missing_action", "缺少要执行的动作"))
                    return@post
                }
                call.respond(
                    runner.executeLoginUiActionV2(
                        source.json,
                        req.action,
                        req.state,
                        req.form,
                        browserCompleted = req.browserCompleted,
                        browserBody = req.browserBody,
                    ),
                )
            }
            post("/login-info") {
                if (!call.requireSameOriginWrite()) return@post
                val sourceId = call.parameters["id"]!!
                val req = call.receive<SourceLoginInfoUpdateRequest>()
                database.saveSourceLoginInfo(sourceId, req.loginInfo)
                call.respond(mapOf("ok" to true))
            }
            delete("/login-info") {
                if (!call.requireSameOriginWrite()) return@delete
                val sourceId = call.parameters["id"]!!
                database.removeSourceLoginInfo(sourceId)
                call.respond(mapOf("ok" to true))
            }
            post("/login-header") {
                if (!call.requireSameOriginWrite()) return@post
                val sourceId = call.parameters["id"]!!
                val req = call.receive<SourceLoginHeaderUpdateRequest>()
                database.saveSourceLoginHeader(sourceId, req.loginHeader)
                call.respond(mapOf("ok" to true))
            }
            options("/login-cookie") {
                if (!allowCookieSyncOrigin(call, database)) { call.respond(HttpStatusCode.Forbidden); return@options }
                call.response.headers.append(HttpHeaders.AccessControlAllowMethods, "POST, OPTIONS")
                call.response.headers.append(HttpHeaders.AccessControlAllowHeaders, "Content-Type")
                call.respond(HttpStatusCode.OK)
            }
            post("/login-cookie") {
                val sourceId = call.parameters["id"]!!
                val targetSource = repositoryFor(call).get(sourceId)
                    ?: database.listSources(null).firstOrNull {
                        it.id.contains(sourceId) || sourceId.contains(it.id) || (it.url.isNotBlank() && (sourceId.contains(it.url) || it.url.contains(sourceId)))
                    }?.let { repositoryFor(call).get(it.id) }

                // 这个接口是给「在目标站点页面上运行的书签 / Chrome 扩展」用的，跨站、拿不到会话，
                // 所以原来写成 Access-Control-Allow-Origin: *。那等于任何网页都能往用户书源的 Cookie 罐里注入。
                // 改成只放行确实属于该书源站点的 Origin。
                //
                // 但界面自己的「粘贴 Cookie」也是 POST，Chrome 必然带上 Origin=本站，
                // 按域名规则永远不匹配 —— 那个页签一点就是 403，等于功能被安全加固顺手打死。
                // 同源这一支单独放行，条件是必须带有效会话 + CSRF 头；跨站仍然只认书源自己的域名。
                val sameOrigin = sameOriginCall(call)
                if (!sameOrigin && !allowCookieSyncOrigin(call, database, targetSource?.json)) {
                    call.respond(HttpStatusCode.Forbidden, ApiError("origin_not_allowed", "该页面不属于此书源的站点，已拒绝同步 Cookie"))
                    return@post
                }
                // 上面已经按 Origin 判过（同源或命中该书源自己的域），这里不再要会话
                val resolvedSourceId = targetSource?.id ?: sourceId
                val req = call.receive<SourceLoginCookieUpdateRequest>()
                val rawCookie = req.cookie.trim()
                var savedCount = 0
                if (rawCookie.isNotEmpty()) {
                    val cookieMap = database.parseCookieString(rawCookie)
                    savedCount = cookieMap.size
                    database.setCookieForUrl(req.url ?: resolvedSourceId, rawCookie)
                    val cookieStr = cookieMap.entries.joinToString("; ") { "${it.key}=${it.value}" }
                    val state = database.getSourceLoginState(resolvedSourceId)
                    if (state?.loginHeader.isNullOrBlank() && cookieStr.isNotBlank()) {
                        val headerMap = mapOf("Cookie" to cookieStr)
                        database.saveSourceLoginHeader(resolvedSourceId, Json.encodeToString(headerMap))
                    }
                    call.application.log.info("cookie synchronized for source: {}, count: {}, url: {}", resolvedSourceId, savedCount, LogRedaction.redact(req.url ?: ""))
                }
                call.respond(SourceLoginCookieResponse(ok = true, message = "Cookie 同步成功", count = savedCount))
            }
            delete("/login-header") {
                if (!call.requireSameOriginWrite()) return@delete
                val sourceId = call.parameters["id"]!!
                database.removeSourceLoginHeader(sourceId)
                call.respond(mapOf("ok" to true))
            }
            post("/login-action") {
                if (!call.requireSameOriginWrite()) return@post
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                val req = call.receive<SourceLoginActionRequest>()
                val outcome = runner.executeLoginAction(
                    source.json,
                    req.action,
                    req.loginData,
                    req.isLongClick,
                    req.browserCompleted,
                    req.browserBody,
                )
                call.respond(outcome)
            }
            get("/login-check") {
                val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@get }
                val check = runner.checkLoginStatus(source.json)
                call.respond(check)
            }
            // 某个地址的注册域上到底有没有凭据 —— 发现页用它把"这一栏要登录"和"站点确实返回空"分开。
            // 只回答有/无，不假装能判定登录态（上游没有这个机制，loginCheckJs 只是响应改写器）。
            get("/credential") {
                val url = call.request.queryParameters["u"]?.trim()
                if (url.isNullOrBlank()) {
                    call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 u 参数（要查哪个地址所在域）"))
                    return@get
                }
                val domain = database.cookieBucket(url)
                call.respond(SourceCredentialStatus(domain = domain, has = database.getCookieForUrl(url) != null))
            }
            route("/browser") {
                post("/session") {
                    if (!call.requireSameOriginWrite()) return@post
                    val source = repositoryFor(call).get(call.parameters["id"]!!) ?: run { call.respond(HttpStatusCode.NotFound, ApiError("not_found", "书源不存在")); return@post }
                    val sourceObj = runCatching { Json.parseToJsonElement(source.json).jsonObject }.getOrNull()
                    val sourceUrl = (sourceObj?.get("bookSourceUrl") as? JsonPrimitive)?.contentOrNull?.trim()
                    val homeUrl = sourceUrl?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
                    // 书源 JS 里的 java.startBrowserAwait(url) 会给出真实入口，优先级最高
                    val requestedRaw = runCatching { call.receive<SourceBrowserSessionRequest>() }.getOrNull()?.url?.trim()
                    val requestedHttp = requestedRaw?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
                    val inlineOnly = requestedRaw != null && requestedHttp == null && webView.isInlineDataUrl(requestedRaw)
                    if (requestedRaw != null && requestedHttp == null && !inlineOnly) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("unsupported_url", "内置浏览器仅支持 HTTP(S) 地址或书源脚本生成的内置页面"))
                        return@post
                    }
                    val startUrl = requestedHttp
                        // loginUrl 是整段登录 JS 时，真正的登录地址只有脚本知道（`java.startBrowserAwait(...)`）
                        ?: runner.loginBrowserStartUrl(source.json)
                        // 静态 loginUrl：含相对路径（如 `/login`）时按 bookSourceUrl 解析
                        ?: WebViewProxy.loginPageUrl(source.json)
                        ?: homeUrl
                        ?: WebViewProxy.defaultStartUrl(source.json)
                    if (startUrl == null && !inlineOnly) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("no_login_url", "该书源未配置 loginUrl，且书源内容中没有任何网址，无法打开内置浏览器"))
                        return@post
                    }
                    val token = webView.issueTicket(source.id, source.json, startUrl)
                    call.application.log.info("webview session opened for source: {}, start: {}, inline: {}", source.id, startUrl ?: "(内置页面)", inlineOnly)
                    call.respond(
                        SourceBrowserSessionResponse(
                            token = token,
                            startUrl = startUrl ?: "",
                            expiresInSeconds = 1800,
                            inlineOnly = inlineOnly,
                        )
                    )
                }
                delete("/session") {
                    if (!call.requireSameOriginWrite()) return@delete
                    call.request.queryParameters["t"]?.let { webView.revokeTicket(it) }
                    call.respond(HttpStatusCode.NoContent)
                }
                get("/cookies") {
                    val sourceId = call.parameters["id"]!!
                    val json = repositoryFor(call).get(sourceId)?.json ?: "{}"
                    val jar = withContext(Dispatchers.IO) { webView.jarSnapshot(json) }
                    call.respond(SourceBrowserCookieResponse(count = jar.size, domains = jar.keys.toList(), cookies = jar))
                }
                // 删掉某个注册域的凭据（界面要能单独撤掉误抓来的统计域，比如 hm.baidu.com）。
                // 域是全局共享的：这一删对所有会访问该域的书源同时生效，界面必须把这点说清楚。
                delete("/cookies") {
                    if (!call.requireSameOriginWrite()) return@delete
                    val sourceId = call.parameters["id"]!!
                    val json = repositoryFor(call).get(sourceId)?.json ?: "{}"
                    val target = call.request.queryParameters["u"]?.trim()
                    if (target.isNullOrBlank()) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 u 参数（要删除哪个域名的 Cookie）"))
                        return@delete
                    }
                    val removed = withContext(Dispatchers.IO) { database.removeCookieBucket(target) }
                    val jar = withContext(Dispatchers.IO) { webView.jarSnapshot(json) }
                    call.respond(SourceCookieRemoveResponse(ok = true, removed = removed, count = jar.size, domains = jar.keys.toList()))
                }
                // 真浏览器登录（外部 Chromium + CDP 回读），与内置代理浏览器并列的另一条路：
                // 内嵌 iframe 过不了站点风控，这里交给真引擎，登录完自动按域读回 HttpOnly 凭据。
                route("/external-login") {
                    suspend fun targetHosts(id: String): Pair<String, List<String>> {
                        // 局部函数拿不到 `call` 的接收者，所以这一处仍直连 DAO。
                        val source = database.getSource(id) ?: return id to emptyList()
                        return source.id to WebViewProxy.credentialDomains(source.json)
                    }
                    post {
                        if (!call.requireSameOriginWrite()) return@post
                        val sourceId = call.parameters["id"]!!
                        val source = repositoryFor(call).get(sourceId)
                            ?: return@post call.respond(HttpStatusCode.NotFound, ApiError("source_not_found", "书源不存在"))
                        // 请求体是可选的小 JSON（`{"url": ...}`）。严格解码放在 runCatching 之外：
                        // 编码错了要回 400 说清楚，不能被"解析失败就当没传"吞掉。
                        val bodyText = call.receiveStrictText()
                        val requested = runCatching {
                            Json.parseToJsonElement(bodyText.ifBlank { "{}" }).jsonObject["url"]
                                ?.jsonPrimitive?.contentOrNull
                        }.getOrNull()
                        // 与内置浏览器同一条入口求法：脚本/静态 loginUrl/书源首页都能落到一个真地址。
                        val startUrl = loginStartUrl(runner, source.json, requested)
                        if (startUrl == null) {
                            call.respond(HttpStatusCode.BadRequest, ApiError("no_login_url", "这本书源没有可打开的登录地址（loginUrl 与配置里的网址都为空）"))
                            return@post
                        }
                        val (resolvedId, _) = targetHosts(sourceId)
                        val outcome = runCatching { withContext(Dispatchers.IO) { externalLogin.start(startUrl) } }
                        outcome.getOrElse { error ->
                            call.respond(HttpStatusCode.ServiceUnavailable, ApiError("browser_unavailable", error.message ?: "启动浏览器失败"))
                            return@post
                        }
                        call.application.log.info("external browser opened for source: {}, start: {}, pid: {}", resolvedId, startUrl, outcome.getOrThrow().pid)
                        call.respond(externalLoginStatus(externalLogin, targetHosts(sourceId).second, null))
                    }
                    get {
                        val sourceId = call.parameters["id"]!!
                        val (resolvedId, hosts) = targetHosts(sourceId)
                        val seen = withContext(Dispatchers.IO) { externalLogin.peekDomains(hosts) }
                        call.respond(externalLoginStatus(externalLogin, hosts, seen))
                    }
                    post("/capture") {
                        if (!call.requireSameOriginWrite()) return@post
                        val sourceId = call.parameters["id"]!!
                        val (resolvedId, hosts) = targetHosts(sourceId)
                        val stored = withContext(Dispatchers.IO) { externalLogin.capture(hosts) }
                        val json = repositoryFor(call).get(sourceId)?.json ?: "{}"
                        val jar = withContext(Dispatchers.IO) { webView.jarSnapshot(json) }
                        call.application.log.info(
                            "external login captured cookies for {}: {} domains",
                            resolvedId,
                            stored.size,
                        )
                        call.respond(externalLoginStatus(externalLogin, hosts, stored).copy(stored = stored, count = jar.size))
                    }
                    delete {
                        if (!call.requireSameOriginWrite()) return@delete
                        withContext(Dispatchers.IO) { externalLogin.stop() }
                        call.respond(HttpStatusCode.NoContent)
                    }
                }
                get("/page") {
                    val sourceId = call.parameters["id"]!!
                    val token = call.request.queryParameters["t"]
                    if (token.isNullOrBlank()) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 token 参数"))
                        return@get
                    }
                    // i = 服务端托管的内置页面（书源 JS 生成的数据地址，直接进 URL 会超出请求行上限）
                    val inlineKey = call.request.queryParameters["i"]
                    if (!inlineKey.isNullOrBlank()) {
                        call.respondProxied { webView.openInlinePage(sourceId, token, inlineKey) }
                        return@get
                    }
                    val target = call.request.queryParameters["u"]
                    if (target.isNullOrBlank()) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 u 参数"))
                        return@get
                    }
                    call.respondProxied { webView.openPage(sourceId, token, target) }
                }
                post("/inline") {
                    if (!call.requireSameOriginWrite()) return@post
                    val sourceId = call.parameters["id"]!!
                    val req = call.receive<SourceBrowserInlineRequest>()
                    try {
                        val key = webView.registerInlinePage(sourceId, req.token, req.url)
                        call.respond(SourceBrowserInlineResponse(key = key))
                    } catch (error: WebViewException) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("inline_page_failed", error.message ?: "内置页面无法打开"))
                    }
                }
                /*
                  子资源与站点自己发的请求走这一个口。原来只注册了 GET，而注入脚本把**所有方法**的
                  fetch/XHR 都改写到 `/res` —— 于是"登录 = fetch POST /login"的站点，POST 落在 405 上
                  根本没发出去，那条 Set-Cookie 也就永远吸不到（用户：「登录抓取 cookie 还是失败」）。
                  表单那条路（/submit）一直有 POST，所以只有走 XHR 的源中招。
                */
                route("/res") {
                    // Ktor 的 `method` 不收变长参数，逐个注册；处理体只有一份，免得五份里改一份忘四份
                    for (verb in listOf(HttpMethod.Get, HttpMethod.Post, HttpMethod.Put, HttpMethod.Patch, HttpMethod.Delete)) {
                        method(verb) {
                            handle {
                                val sourceId = call.parameters["id"]!!
                                val token = call.request.queryParameters["t"]
                                val target = call.request.queryParameters["u"]
                                if (token.isNullOrBlank() || target.isNullOrBlank()) {
                                    call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 token 或 u 参数"))
                                    return@handle
                                }
                                val requestMethod = call.request.httpMethod.value
                                val body = if (requestMethod == "GET") ByteArray(0) else call.receiveStream().readBytes()
                                val contentType = call.request.headers[HttpHeaders.ContentType]
                                call.respondProxied { webView.openResource(sourceId, token, target, requestMethod, contentType, body) }
                            }
                        }
                    }
                }
                get("/submit") {
                    val sourceId = call.parameters["id"]!!
                    val token = call.request.queryParameters["t"]
                    val base = call.request.queryParameters["u"]
                    if (token.isNullOrBlank() || base.isNullOrBlank()) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 token 或 u 参数"))
                        return@get
                    }
                    val extras = call.request.queryParameters.entries()
                        .filter { it.key != "t" && it.key != "u" }
                        .flatMap { entry -> entry.value.map { "${URLEncoder.encode(entry.key, Charsets.UTF_8)}=${URLEncoder.encode(it, Charsets.UTF_8)}" } }
                    val target = if (extras.isEmpty()) base else base + (if (base.contains('?')) "&" else "?") + extras.joinToString("&")
                    call.respondProxied { webView.submitForm(sourceId, token, target, "GET", null, ByteArray(0)) }
                }
                post("/submit") {
                    val sourceId = call.parameters["id"]!!
                    val token = call.request.queryParameters["t"]
                    val target = call.request.queryParameters["u"]
                    if (token.isNullOrBlank() || target.isNullOrBlank()) {
                        call.respond(HttpStatusCode.BadRequest, ApiError("missing_parameter", "缺少 token 或 u 参数"))
                        return@post
                    }
                    val body = call.receiveStream().readBytes()
                    val contentType = call.request.headers[HttpHeaders.ContentType]
                    call.respondProxied { webView.submitForm(sourceId, token, target, "POST", contentType, body) }
                }
            }
        }
}

/**
 * 书源登录页入口的统一求法（内置浏览器与真浏览器共用）：
 * 界面显式给的地址 → 登录脚本 `startBrowserAwait` → 静态 `loginUrl`（含相对路径）→
 * `bookSourceUrl` → 配置里首个网址。
 *
 * 顺序照着"越具体越优先"排：界面把 loginUrl 原样传来时它最准；脚本生成的地址次之；
 * 静态 loginUrl 可能是相对路径；最后才退到书源首页，保证任何配了网址的书源都能打开一个页面。
 */
private fun loginStartUrl(runner: RuleRunner, sourceJson: String, requested: String?): String? {
    requested?.trim()
        ?.takeIf { it.startsWith("http://", true) || it.startsWith("https://", true) }
        ?.let { return it }
    runner.loginBrowserStartUrl(sourceJson)?.let { return it }
    WebViewProxy.loginPageUrl(sourceJson)?.let { return it }
    val sourceUrl = runCatching {
        (Json.parseToJsonElement(sourceJson).jsonObject["bookSourceUrl"] as? JsonPrimitive)?.contentOrNull?.trim()
    }.getOrNull()
    if (sourceUrl != null && (sourceUrl.startsWith("http://", true) || sourceUrl.startsWith("https://", true))) {
        return sourceUrl
    }
    return WebViewProxy.defaultStartUrl(sourceJson)
}

/** 外部浏览器登录的统一回包：开着没有、是哪个浏览器、目标域、以及哪些域已经见到 Cookie。 */
private fun externalLoginStatus(
    externalLogin: ExternalBrowserLogin,
    hosts: List<String>,
    seen: List<String>?,
): ExternalLoginStatus {
    // 只问一次：status() 在服务重启后会去附着 profile 里还活着的调试端口，重复调用就是重复探测。
    val session = externalLogin.status()
    return ExternalLoginStatus(
        opened = session != null,
        browser = session?.browser ?: "",
        port = session?.port ?: 0,
        pid = session?.pid ?: 0,
        hosts = hosts,
        seen = seen ?: emptyList(),
    )
}

private fun jsonEvent(message: String): String = Json.encodeToString(message)

/** 调试事件的序列化器：`encodeDefaults` 必须开着，否则前端拿到的 JSON 会缺掉空字段。 */

private val debugJson = Json { encodeDefaults = true }

/**
 * Cookie 同步接口只接受同源或无 Origin 的请求：
 * - 没有 Origin 头视为本机工具或同源页面，放行；
 * - 有 Origin 则必须指向服务自己（`isSameOriginIdentity`），否则拒绝。
 *
 * 书源自己的域名**不再**用于全局 Cookie 写入：恶意书源若填写攻击者控制的域名，
 * 可使该域名下的页面向 1234 注入 Cookie，相当于通过书源配置开 CSRF 侧门。
 * 书源域名的子资源放行由「内置浏览器代理」的 `/browser/res` 与 `/browser/page` 路径
 * 独立负责，不与全局 Cookie 写入混在一起。
 */
/**
 * Cookie 同步接口只接受「该书源自己的站点」发来的跨站请求：没有 Origin 头视为本机工具或同源页面，放行；
 * 有 Origin 则必须命中书源 `bookSourceUrl` / `loginUrl` 的注册域（或该主机名确实出现在这份书源配置里，
 * 兼容用自定义标识当 URL 的聚合源）。命中时回显该 Origin 并带 `Vary: Origin`，不再使用 `*`。
 */
private fun allowCookieSyncOrigin(call: ApplicationCall, database: Database, sourceJson: String? = null): Boolean {
    val origin = call.request.headers[HttpHeaders.Origin]?.trim()?.takeIf { it.isNotEmpty() } ?: return true
    val host = runCatching { URI(origin).host?.lowercase() }.getOrNull()?.takeIf { it.isNotEmpty() }
        ?: return false
    val json = sourceJson ?: call.parameters["id"]?.let { database.getSource(it)?.json }
    val domains = json?.let { runCatching { WebViewProxy.allowedDomains(it) }.getOrNull() }.orEmpty()
    val registrable = runCatching { WebViewProxy.registrableDomain(host) }.getOrDefault(host)
    val matchesDomain = domains.any { registrable == it || host == it || host.endsWith(".$it") }
    if (!matchesDomain && json?.contains(host) != true) return false
    call.response.headers.append(HttpHeaders.AccessControlAllowOrigin, origin)
    call.response.headers.append(HttpHeaders.Vary, "Origin")
    return true
}

/** Origin 的主机与端口都指向服务自己的绑定身份（判定在 Guard.kt，0.6.23 起与写闸门同一份）。 */
private fun sameOriginCall(call: ApplicationCall): Boolean =
    isSameOriginIdentity(call.request.headers[HttpHeaders.Origin]?.trim())

/** 全局凭据接口同时接受 `u`（既有前端）与 `url`（旧目录文档），两者都有值时以 `u` 为准。 */
private fun ApplicationCall.cookieTargetParameter(): String? =
    request.queryParameters["u"]?.trim()?.takeIf { it.isNotEmpty() }
        ?: request.queryParameters["url"]?.trim()?.takeIf { it.isNotEmpty() }

private val COOKIE_HOST_LABEL = Regex("^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
private val COOKIE_IPV4 = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")

/**
 * 把全局凭据写入的站点输入收敛成可安全交给 [Database.cookieBucket] 的值。
 *
 * 数据层的 `cookieBucket` 为了兼容带模板/中文路径的书源地址而刻意宽容，不能直接当接口校验器用；
 * 否则 `not a url` 会被当成一个域名桶写进库里。这里只约束 HTTP 入口，不改变书源运行时的解析口径。
 */
private fun normalizeCookieSite(raw: String): String? {
    val value = raw.trim()
    if (value.isEmpty() || value.any { it.isWhitespace() || it.isISOControl() }) return null
    val hasScheme = value.contains("://", ignoreCase = true)
    if (!hasScheme && value.startsWith("//")) return null
    val uri = runCatching { URI(if (hasScheme) value else "https://$value") }.getOrNull() ?: return null
    if (uri.scheme?.lowercase() !in setOf("http", "https")) return null
    if (uri.rawUserInfo != null) return null

    val hostAndPort = when {
        uri.host != null -> uri.host to uri.port.takeIf { it >= 0 }
        else -> parseCookieAuthority(uri.rawAuthority ?: return null) ?: return null
    }
    val port = hostAndPort.second
    if (port != null && port !in 1..65535) return null
    val host = normalizeCookieHost(hostAndPort.first) ?: return null
    return if (host.contains(':')) {
        "http://[$host]${port?.let { ":$it" }.orEmpty()}"
    } else {
        "$host${port?.let { ":$it" }.orEmpty()}"
    }
}

/** `URI.host` 对中文域名或某些待判断的端口会返回 null，这里只补出原始主机/端口，合法性仍统一复核。 */
private fun parseCookieAuthority(authority: String): Pair<String, Int?>? {
    if (authority.isBlank()) return null
    if (authority.startsWith('[')) {
        val close = authority.indexOf(']')
        if (close <= 1) return null
        val host = authority.substring(0, close + 1)
        val rest = authority.substring(close + 1)
        if (rest.isEmpty()) return host to null
        if (!rest.startsWith(':')) return null
        val port = rest.substring(1).toIntOrNull() ?: return null
        return host to port
    }
    if (authority.count { it == ':' } > 1) return null
    val colon = authority.lastIndexOf(':')
    if (colon < 0) return authority to null
    if (colon == 0) return null
    val port = authority.substring(colon + 1).toIntOrNull() ?: return null
    return authority.substring(0, colon) to port
}

private fun normalizeCookieHost(rawHost: String): String? {
    val bracketed = rawHost.startsWith('[') || rawHost.endsWith(']')
    if (bracketed) {
        if (!rawHost.startsWith('[') || !rawHost.endsWith(']')) return null
        val ipv6 = rawHost.substring(1, rawHost.length - 1)
        if (ipv6.isBlank() || ipv6.contains('%')) return null
        val address = runCatching { InetAddress.getByName(ipv6) }.getOrNull() as? Inet6Address ?: return null
        return address.hostAddress.substringBefore('%').lowercase()
    }
    if (rawHost.contains(':')) return null
    val host = rawHost.trimEnd('.')
    if (host.isBlank() || host.startsWith('.') || host.contains("..")) return null
    val ascii = runCatching { IDN.toASCII(host, IDN.USE_STD3_ASCII_RULES) }.getOrNull() ?: return null
    if (ascii.length > 253) return null
    if (COOKIE_IPV4.matches(ascii)) {
        if (ascii.split('.').any { it.toIntOrNull() !in 0..255 }) return null
        return ascii
    }
    if (ascii.split('.').any { !COOKIE_HOST_LABEL.matches(it) }) return null
    return ascii.lowercase()
}

/**
 * 把代理结果写回响应；失败时返回一张可读的 HTML 错误页（因为它会被渲染进内置浏览器 iframe）。
 */
private suspend fun ApplicationCall.respondProxied(block: () -> ProxiedPayload) {
    // iframe 处于 sandbox 不透明源下，页面内 JS 发起的请求需要 CORS 放行；
    // 这些端点本身由一次性令牌鉴权，不依赖管理会话，因此放开 * 不会泄露权限。
    response.headers.append(HttpHeaders.AccessControlAllowOrigin, "*")
    try {
        val payload = withContext(Dispatchers.IO) { block() }
        respondBytes(
            bytes = payload.body,
            contentType = runCatching { ContentType.parse(payload.contentType) }.getOrNull(),
            status = HttpStatusCode.fromValue(payload.status),
        )
    } catch (error: WebViewException) {
        application.log.warn("webview proxy failed: {}", error.message)
        respondText(
            text = webViewErrorPage(error.message ?: "内置浏览器请求失败"),
            contentType = ContentType.Text.Html.withCharset(Charsets.UTF_8),
            status = HttpStatusCode.BadGateway,
        )
    }
}

private fun webViewErrorPage(message: String): String {
    val escaped = message
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return """
        <!doctype html>
        <html lang="zh-CN"><head><meta charset="utf-8"><title>内置浏览器无法打开页面</title>
        <style>
          body{margin:0;padding:32px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;
               background:#0f1115;color:#e6e8eb;display:flex;align-items:center;justify-content:center;min-height:100vh}
          .card{max-width:520px;background:#171a21;border:1px solid #262b36;border-radius:12px;padding:24px}
          h1{margin:0 0 12px;font-size:16px;color:#f87171}
          p{margin:0;font-size:13px;line-height:1.7;color:#9aa4b2;word-break:break-all}
        </style></head>
        <body><div class="card"><h1>无法打开该页面</h1><p>$escaped</p></div></body></html>
    """.trimIndent()
}

