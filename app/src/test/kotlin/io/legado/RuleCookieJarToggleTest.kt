package io.legado

import io.legado.model.CookieBucket
import io.legado.model.SourceLoginStateRecord
import io.legado.port.CookieStore
import io.legado.port.KernelReader
import io.legado.port.LoginStateStore
import io.legado.port.PortBundle
import io.legado.port.ScriptCacheStore
import io.legado.port.VariableStore
import io.legado.rules.RuleRunner
import io.legado.rules.cookieJarEnabled
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.lang.reflect.Proxy
import java.net.http.HttpClient
import java.net.http.HttpHeaders
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.Optional

/**
 * 书源 `enabledCookieJar`（上游语义：false = 不由阅读器替这个源维护 Cookie 会话）。
 *
 * 关掉之后：这一源的所有自动抓取都**不读**库内该域名的 Cookie，也**不保存**响应里的
 * Set-Cookie；缺省/true 时行为与改动前逐字节一致。判据只看替身收到的真实 `HttpRequest`
 * 与库端口的调用记录，`buildRequest`/`effectiveHeaders` 走真实代码。
 *
 * 显式脚本 API（`cookie.getCookie` / `java.getCookie`）是脚本自己管 Cookie，不在此开关范围内。
 */
class RuleCookieJarToggleTest {

    // ---------------------------------------------------------------- 替身

    private class FakeCookieStore : CookieStore {
        var jar: String? = "sid=from-jar"
        val reads = mutableListOf<String>()
        val writes = mutableListOf<Pair<String, String>>()

        override fun cookieBucket(urlOrHost: String): String =
            "bucket:" + urlOrHost.substringAfter("://").substringBefore('/')

        override fun getCookieForUrl(url: String): String? {
            reads += url
            return jar
        }

        override fun setCookieForUrl(url: String, cookie: String): Boolean {
            writes += url to cookie
            jar = cookie
            return true
        }

        override fun removeCookieBucket(url: String): Boolean {
            jar = null
            return true
        }

        override fun setCookieFromSetCookie(url: String, setCookieHeader: String): Boolean {
            writes += url to setCookieHeader
            return true
        }

        override fun cookieBucketsForHosts(hosts: List<String>): List<CookieBucket> = emptyList()
    }

    private class FakeLoginState : LoginStateStore {
        override fun getSourceLoginState(sourceId: String): SourceLoginStateRecord? = null
        override fun saveSourceLoginInfo(sourceId: String, loginInfo: Map<String, String>): Boolean = error("不应调用")
        override fun saveSourceLoginHeader(sourceId: String, header: String?): Boolean = error("不应调用")
        override fun removeSourceLoginHeader(sourceId: String): Boolean = error("不应调用")
        override fun removeSourceLoginInfo(sourceId: String): Boolean = error("不应调用")
    }

    private class FakeBundle(val cookies: FakeCookieStore) : PortBundle {
        override fun asCookieStore(): CookieStore = cookies
        override fun asVariableStore(): VariableStore = error("本判据用不到变量端口")
        override fun asScriptCacheStore(): ScriptCacheStore = error("本判据用不到脚本缓存端口")
        override fun asLoginStateStore(): LoginStateStore = FakeLoginState()
        override fun asReader(): KernelReader = error("本判据用不到只读投影端口")
    }

    private fun httpResponse(
        request: HttpRequest,
        status: Int,
        body: String,
        headers: Map<String, List<String>>,
    ): HttpResponse<InputStream> {
        val values = mapOf(
            "statusCode" to status,
            "request" to request,
            "uri" to request.uri(),
            "headers" to HttpHeaders.of(headers, { _, _ -> true }),
            "body" to ByteArrayInputStream(body.toByteArray()),
            "previousResponse" to Optional.empty<HttpResponse<InputStream>>(),
            "sslSession" to Optional.empty<javax.net.ssl.SSLSession>(),
            "version" to HttpClient.Version.HTTP_2,
            "trailers" to HttpHeaders.of(emptyMap<String, List<String>>(), { _, _ -> true }),
        )
        return Proxy.newProxyInstance(
            javaClass.classLoader,
            arrayOf(HttpResponse::class.java),
        ) { proxy, method, _ ->
            values[method.name] ?: when (method.name) {
                "toString" -> "FakeHttpResponse($status)"
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> false
                else -> error("替身未处理 ${method.name}")
            }
        } as HttpResponse<InputStream>
    }

    /**
     * 跑一次真实 [RuleRunner.fetch]，返回替身收到的请求与 Cookie 端口的调用记录。
     * `useCookieJar = null` 表示**不传**这个参数，走缺省值。
     */
    private fun fetchOnce(useCookieJar: Boolean?): Triple<HttpRequest, FakeCookieStore, RuleRunner> {
        val store = FakeCookieStore()
        val runner = RuleRunner(database = FakeBundle(store))
        lateinit var seen: HttpRequest
        runner.httpSendOverride = { request ->
            seen = request
            httpResponse(
                request,
                200,
                "ok",
                mapOf("set-cookie" to listOf("token=abc; Path=/; HttpOnly")),
            )
        }
        if (useCookieJar == null) {
            runner.fetch("https://8.8.8.8/x", sourceId = "src1")
        } else {
            runner.fetch("https://8.8.8.8/x", sourceId = "src1", useCookieJar = useCookieJar)
        }
        return Triple(seen, store, runner)
    }

    // ---------------------------------------------------------------- 判据

    @Test
    fun `enabledCookieJar=false 时不读库内 Cookie 也不保存 Set-Cookie`() {
        val (request, store, _) = fetchOnce(useCookieJar = false)

        assertNull("关掉后不得自动带上库内 Cookie", request.headers().firstValue("cookie").orElse(null))
        assertTrue("关掉后连读都不该发生：${store.reads}", store.reads.isEmpty())
        assertTrue("关掉后 Set-Cookie 不得归档：${store.writes}", store.writes.isEmpty())
    }

    @Test
    fun `缺省 true 时照旧带上库内 Cookie 并归档 Set-Cookie`() {
        val (request, store, _) = fetchOnce(useCookieJar = null)

        assertEquals("sid=from-jar", request.headers().firstValue("cookie").orElse(null))
        assertEquals(
            "Set-Cookie 应按落地地址归档",
            listOf("https://8.8.8.8/x" to "token=abc; Path=/; HttpOnly"),
            store.writes,
        )
    }

    @Test
    fun `显式 true 与缺省行为一致`() {
        val (request, store, _) = fetchOnce(useCookieJar = true)

        assertEquals("sid=from-jar", request.headers().firstValue("cookie").orElse(null))
        assertEquals(1, store.writes.size)
    }

    @Test
    fun `解析口径：缺省 true，字面 false 与容错写法才算关`() {
        fun flag(json: String): Boolean = Json.parseToJsonElement(json).jsonObject.cookieJarEnabled()

        assertFalse(flag("""{"enabledCookieJar":false}"""))
        assertTrue(flag("""{}"""))
        // JSON null：字段缺失的变体，按缺省 true
        assertTrue(flag("""{"enabledCookieJar":null}"""))
        assertTrue(flag("""{"enabledCookieJar":true}"""))
        // 容错口径与 `SourceCodec` 的布尔字段一致：字符串 "false"/"0"、数字 0 也算关
        assertFalse(flag("""{"enabledCookieJar":"false"}"""))
        assertFalse(flag("""{"enabledCookieJar":"0"}"""))
        assertFalse(flag("""{"enabledCookieJar":0}"""))
        assertTrue(flag("""{"enabledCookieJar":"1"}"""))
        // 其它字符串/对象不猜：按缺省 true
        assertTrue(flag("""{"enabledCookieJar":"whatever"}"""))
    }

    @Test
    fun `每个抓取调用点都把书源开关透传下去`() {
        val source = sequenceOf(
            File("src/main/kotlin/io/legado/rules/RuleRunner.kt"),
            File("app/src/main/kotlin/io/legado/rules/RuleRunner.kt"),
        ).firstOrNull { it.isFile } ?: error("找不到 RuleRunner.kt（测试工作目录：${File(".").absolutePath}）")
        val callSites = source.readLines().filter {
            "fetchUrl(" in it && "fun " !in it && "useCookieJar)" !in it
        }
        assertEquals("fetchUrl 调用点数量变了就复查这条判据", 9, callSites.size)
        callSites.forEach { line ->
            assertTrue("调用点没带书源开关：$line", "cookieJarEnabled()" in line.trim())
        }
    }

    @Test
    fun `源上下文把开关带进 JS 抓取`() {
        val runner = RuleRunner()
        val closed = Json.parseToJsonElement("""{"enabledCookieJar":false}""").jsonObject
        val open = Json.parseToJsonElement("""{"bookSourceName":"x"}""").jsonObject

        assertFalse(runner.sourceContext(closed, "src1").enabledCookieJar)
        assertTrue(runner.sourceContext(open, "src1").enabledCookieJar)
    }
}
