package io.legado

import io.legado.rules.RequestFailureKind
import io.legado.rules.RequestFailureTracker
import io.legado.rules.RuleExecutionException
import io.legado.rules.RuleRunner
import io.legado.rules.fetchDetailedImpl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.io.InputStream

/**
 * 缺口 B：规则网络请求的逐次失败归因（`RequestFailureTracker`，审计
 * `docs/research/审计-缺口B失败归因枚举-2026-12-23.md`）。
 *
 * 只钉「哪种失败落在哪个 kind、可重试标记对不对」，不验任何重试行为变化
 * （首连重试一次仍在 `RuleHttpRedirectTest`/`RuleHttpGuardTest` 的既有判据里）。
 * 替身沿用 [RuleHttpRedirectTest.httpResponse] 的 Proxy 手法，不联网。
 */
class RuleRequestFailureTest {

    /** 复用 RuleHttpRedirectTest 的替身响应；同包，直接照写一份最小版。 */
    private fun httpResponse(
        request: java.net.http.HttpRequest,
        status: Int,
        body: String = "",
        headers: Map<String, List<String>> = emptyMap(),
    ): java.net.http.HttpResponse<InputStream> {
        val values = mapOf(
            "statusCode" to status,
            "request" to request,
            "uri" to request.uri(),
            "headers" to java.net.http.HttpHeaders.of(headers.mapValues { it.value }, { _, _ -> true }),
            "body" to java.io.ByteArrayInputStream(body.toByteArray()),
            "previousResponse" to java.util.Optional.empty<java.net.http.HttpResponse<InputStream>>(),
            "sslSession" to java.util.Optional.empty<javax.net.ssl.SSLSession>(),
            "version" to java.net.http.HttpClient.Version.HTTP_2,
            "trailers" to java.net.http.HttpHeaders.of(emptyMap<String, List<String>>(), { _, _ -> true }),
        )
        return java.lang.reflect.Proxy.newProxyInstance(
            javaClass.classLoader,
            arrayOf(java.net.http.HttpResponse::class.java),
        ) { proxy, method, _ ->
            values[method.name] ?: when (method.name) {
                "toString" -> "FakeHttpResponse($status)"
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> false
                else -> error("替身未处理 ${method.name}")
            }
        } as java.net.http.HttpResponse<InputStream>
    }

    private fun runner(client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream>) =
        RuleRunner().also { it.httpSendOverride = client }

    @Test
    fun `429 归因 RATE_LIMITED 且标记可重试`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request -> httpResponse(request, 429) }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("429 应当抛出")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("429"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull("429 必须留归因", failure)
        assertEquals(RequestFailureKind.RATE_LIMITED, failure!!.kind)
        assertEquals("429", failure.context["statusCode"])
        assertTrue(failure.retriable)
    }

    @Test
    fun `404 归因 HTTP_STATUS 且不可重试`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request -> httpResponse(request, 404) }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("404 应当抛出")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("404"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.HTTP_STATUS, failure!!.kind)
        assertEquals("404", failure.context["statusCode"])
        assertTrue(!failure.retriable)
    }

    @Test
    fun `超时归因 TIMEOUT 而非一般 IO`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { _ -> throw java.net.http.HttpTimeoutException("单跳超时") }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("超时应当抛出")
        } catch (error: java.net.http.HttpTimeoutException) {
            // 原样上抛，行为不变
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.TIMEOUT, failure!!.kind)
        assertTrue(failure.retriable)
    }

    @Test
    fun `连接类 IO 异常归因 NETWORK_IO`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { _ -> throw IOException("connection refused") }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("IO 异常应当上抛（重试后）")
        } catch (error: IOException) {
            assertTrue(error.message, (error.message ?: "").contains("connection refused"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.NETWORK_IO, failure!!.kind)
        assertTrue(failure.retriable)
    }

    @Test
    fun `重定向缺 Location 归因 REDIRECT_ANOMALY`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request -> httpResponse(request, 302) }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("缺 Location 应当抛出")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("重定向缺少 Location"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.REDIRECT_ANOMALY, failure!!.kind)
        assertTrue(!failure.retriable)
    }

    @Test
    fun `重定向次数超限归因 REDIRECT_ANOMALY`() {
        val tracker = mutableListOf<String>()
        val client2: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request ->
            tracker += request.uri().path
            val map = mapOf("/a" to "/b", "/b" to "/c", "/c" to "/d", "/d" to "/e")
            httpResponse(request, 302, headers = mapOf("location" to listOf(map[request.uri().path] ?: error("多余路径 ${request.uri().path}"))))
        }
        try {
            runner(client2).fetchDetailedImpl("http://example.com/a", null, null)
            fail("超限应当抛出")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("重定向次数超过限制"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.REDIRECT_ANOMALY, failure!!.kind)
        assertEquals(listOf("/a", "/b", "/c", "/d"), tracker)
    }

    @Test
    fun `预算耗尽中止归因 RULE_EXEC`() {
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request -> fail("预算耗尽不该发任何请求") ; httpResponse(request, 200) }
        try {
            runner(client).fetchDetailedImpl(
                "http://example.com/a", null, null,
                deadlineMs = 0L,
            )
            fail("预算耗尽应当抛出")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("JS 执行时间已用尽"))
        }
        val failure = RequestFailureTracker.current
        assertNotNull(failure)
        assertEquals(RequestFailureKind.RULE_EXEC, failure!!.kind)
        assertTrue(!failure.retriable)
    }

    @Test
    fun `成功请求入口清掉上一请求的归因`() {
        RequestFailureTracker.record(RequestFailureKind.NETWORK_IO, mapOf("host" to "old.example"))
        val client: (java.net.http.HttpRequest) -> java.net.http.HttpResponse<InputStream> = { request -> httpResponse(request, 200, "ok") }
        val fetched = runner(client).fetchDetailedImpl("http://example.com/a", null, null)
        assertEquals("ok", fetched.body)
        assertNull("成功路径入口必须清掉旧归因", RequestFailureTracker.current)
    }

    @Test
    fun `枚举八值与可重试标记符合审计口径`() {
        assertEquals(8, RequestFailureKind.entries.size)
        val retriable = RequestFailureKind.entries.filter { it.retriable }.map { it.name }.toSet()
        assertEquals(setOf("NETWORK_IO", "TIMEOUT", "RATE_LIMITED"), retriable)
        // LOGIN_REQUIRED / SITE_CHANGED 现状没有识别面，kind 先就位（审计 §2 末两行）
        assertEquals("登录", RequestFailureKind.LOGIN_REQUIRED.attribution)
        assertEquals("站点变化", RequestFailureKind.SITE_CHANGED.attribution)
    }
}
