package io.legado

import io.legado.rules.RuleExecutionException
import io.legado.rules.RuleRunner
import io.legado.rules.fetchDetailedImpl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.lang.reflect.Proxy
import java.net.http.HttpClient
import java.net.http.HttpHeaders
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.Optional

/**
 * 逐跳重定向的边界由 `RuleHttp.fetchDetailedImpl` 自己维护（生产 client 是 `Redirect.NEVER`）。
 * 真实 HTTP 服务验不了这些边界，所以用「一次往返」的替身逐条钉住：
 *
 *  - 3 次重定向后拿到 200：请求数 = 4，落地地址 = 最后一跳；
 *  - 4 次重定向：第 5 跳不再发，直接 `重定向次数超过限制`；
 *  - 302 缺 Location、重定向到本机地址：都在发下一跳之前拒绝；
 *  - 逐跳的 Set-Cookie 汇总进 `Fetched.setCookies`（上游 Jsoup 的口径）；
 *  - 截止时间已过：一个请求都不发。
 *
 * 判据只看替身收到的真实 `HttpRequest`，`buildRequest`/`capToDeadline`/响应解码都走真实代码。
 */
class RuleHttpRedirectTest {

    private fun httpResponse(
        request: HttpRequest,
        status: Int,
        body: String = "",
        headers: Map<String, List<String>> = emptyMap(),
    ): HttpResponse<InputStream> {
        val values = mapOf(
            "statusCode" to status,
            "request" to request,
            "uri" to request.uri(),
            "headers" to HttpHeaders.of(headers.mapValues { it.value }, { _, _ -> true }),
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

    /** 记录每次往返的请求，按路径返回固定脚本。null 表示该路径不该被访问。 */
    private class Script(private val steps: Map<String, Pair<Int, String>>) {
        val requests = mutableListOf<HttpRequest>()

        fun handle(make: (HttpRequest, Int, String) -> HttpResponse<InputStream>): (HttpRequest) -> HttpResponse<InputStream> =
            { request ->
                requests += request
                val (status, payload) = steps[request.uri().path]
                    ?: error("脚本没给 ${request.uri().path} 准备响应")
                make(request, status, payload)
            }
    }

    private fun runner(client: (HttpRequest) -> HttpResponse<InputStream>) =
        RuleRunner().also { it.httpSendOverride = client }

    private fun respond(
        request: HttpRequest,
        status: Int,
        payload: String,
    ): HttpResponse<InputStream> =
        if (status in 300..399) {
            httpResponse(request, status, headers = mapOf("location" to listOf(payload)))
        } else {
            httpResponse(request, status, payload)
        }

    private fun script(steps: Map<String, Pair<Int, String>>) =
        Script(steps).let { s -> s to s.handle { request, status, payload -> respond(request, status, payload) } }

    @Test
    fun `三次重定向后返回正文且落地地址是最后一跳`() {
        val (tracker, client) = script(
            mapOf(
                "/a" to (302 to "/b"),
                "/b" to (302 to "/c"),
                "/c" to (302 to "/d"),
                "/d" to (200 to "最终正文"),
            ),
        )
        val fetched = runner(client).fetchDetailedImpl("http://example.com/a", null, null)
        assertEquals("最终正文", fetched.body)
        assertEquals("http://example.com/d", fetched.url)
        assertEquals(listOf("/a", "/b", "/c", "/d"), tracker.requests.map { it.uri().path })
    }

    @Test
    fun `四次重定向后第五跳不再发出`() {
        val (tracker, client) = script(
            mapOf(
                "/a" to (302 to "/b"),
                "/b" to (302 to "/c"),
                "/c" to (302 to "/d"),
                "/d" to (302 to "/e"),
                "/e" to (200 to "不该走到这里"),
            ),
        )
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("应当抛重定向次数超过限制")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("重定向次数超过限制"))
        }
        assertEquals(4, tracker.requests.size)
    }

    @Test
    fun `302 缺少 Location 时在下一跳之前拒绝`() {
        val tracker = mutableListOf<HttpRequest>()
        val client: (HttpRequest) -> HttpResponse<InputStream> = { request ->
            tracker += request
            httpResponse(request, 302)
        }
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("应当抛重定向缺少 Location")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("重定向缺少 Location"))
        }
        assertEquals(1, tracker.size)
    }

    @Test
    fun `重定向到本机地址被拒绝`() {
        val (tracker, client) = script(mapOf("/a" to (302 to "http://127.0.0.1:9/x")))
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("应当拒绝本机地址")
        } catch (error: RuleExecutionException) {
            val message = error.message.orEmpty()
            assertTrue(
                "拒绝原因应点名内网/本机，实际：$message",
                message.contains("内网") || message.contains("本机") || message.contains("localhost"),
            )
        }
        assertEquals("不该真的向本机发请求", 1, tracker.requests.size)
    }

    @Test
    fun `逐跳的 Set-Cookie 汇总进落地响应`() {
        val tracker = mutableListOf<HttpRequest>()
        val client: (HttpRequest) -> HttpResponse<InputStream> = { request ->
            tracker += request
            when (request.uri().path) {
                "/a" -> httpResponse(
                    request, 302,
                    headers = mapOf(
                        "location" to listOf("/b"),
                        "set-cookie" to listOf("h1=v1; Path=/"),
                    ),
                )
                "/b" -> httpResponse(
                    request, 200, "ok",
                    mapOf(
                        "set-cookie" to listOf("h2=v2; Path=/"),
                        "content-type" to listOf("text/plain; charset=utf-8"),
                    ),
                )
                else -> error("多余请求 ${request.uri()}")
            }
        }
        val fetched = runner(client).fetchDetailedImpl("http://example.com/a", null, null)
        assertEquals("ok", fetched.body)
        assertEquals(listOf("h1=v1; Path=/", "h2=v2; Path=/"), fetched.setCookies)
        assertEquals(2, tracker.size)
    }

    @Test
    fun `截止时间已过时一个请求都不发`() {
        val tracker = mutableListOf<HttpRequest>()
        val client: (HttpRequest) -> HttpResponse<InputStream> = { request ->
            tracker += request
            httpResponse(request, 200, "never")
        }
        try {
            runner(client).fetchDetailedImpl(
                "http://example.com/a",
                options = null,
                keyword = null,
                deadlineMs = System.currentTimeMillis() - 1,
            )
            fail("应当抛执行时间已用尽")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("执行时间已用尽"))
        }
        assertEquals(0, tracker.size)
    }

    @Test
    fun `非 2xx 且非 3xx 的响应报上游状态码`() {
        val (_, client) = script(mapOf("/a" to (404 to "")))
        try {
            runner(client).fetchDetailedImpl("http://example.com/a", null, null)
            fail("应当抛 404")
        } catch (error: RuleExecutionException) {
            assertTrue(error.message, error.message!!.contains("404"))
        }
    }

    private fun postFollow(steps: Map<String, Pair<Int, String>>): List<HttpRequest> {
        val (tracker, client) = script(steps)
        val options = RuleRunner.UrlOptions(method = "POST", body = "keyword=%E5%9F%8E")
        runner(client).fetchDetailedImpl("http://example.com/a", options, null)
        return tracker.requests
    }

    @Test
    fun `302 把 POST 降级成 GET 且不再带正文`() {
        val requests = postFollow(
            mapOf("/a" to (302 to "/b"), "/b" to (200 to "ok")),
        )
        assertEquals(listOf("/a", "/b"), requests.map { it.uri().path })
        // buildRequest 只在非 GET 且带 body 时挂 BodyPublisher；GET 一定是 noBody()，
        // 所以「降级成 GET」同时证明了正文不再发送。
        assertEquals("GET", requests[1].method())
    }

    @Test
    fun `303 同样把 POST 降级成 GET`() {
        val requests = postFollow(
            mapOf("/a" to (303 to "/b"), "/b" to (200 to "ok")),
        )
        assertEquals("GET", requests[1].method())
    }

    @Test
    fun `307 保留 POST 与正文`() {
        val requests = postFollow(
            mapOf("/a" to (307 to "/b"), "/b" to (200 to "ok")),
        )
        assertEquals("POST", requests[1].method())
    }

    @Test
    fun `跨主机重定向剥掉 Authorization 但保留其它自定义头`() {
        val (tracker, client) = script(
            mapOf("/a" to (302 to "http://1.1.1.1/b"), "/b" to (200 to "ok")),
        )
        val options = RuleRunner.UrlOptions(
            headers = mapOf("Authorization" to "Bearer secret", "X-Token" to "keep"),
        )
        runner(client).fetchDetailedImpl("http://8.8.8.8/a", options, null)
        assertEquals(2, tracker.requests.size)
        assertEquals(false, tracker.requests[1].headers().firstValue("Authorization").isPresent)
        assertEquals("keep", tracker.requests[1].headers().firstValue("X-Token").orElse(null))
    }

    @Test
    fun `同主机重定向保留 Authorization`() {
        val (tracker, client) = script(
            mapOf("/a" to (302 to "/b"), "/b" to (200 to "ok")),
        )
        val options = RuleRunner.UrlOptions(
            headers = mapOf("Authorization" to "Bearer secret"),
        )
        runner(client).fetchDetailedImpl("http://8.8.8.8/a", options, null)
        assertEquals("Bearer secret", tracker.requests[1].headers().firstValue("Authorization").orElse(null))
    }

    @Test
    fun `源声明不跟随重定向时 302 原样返回且不再发下一跳`() {
        val (tracker, client) = script(mapOf("/a" to (302 to "/b")))
        val (url, options) = runner(client).splitUrlOptions("http://example.com/a,{'followRedirects': false}")
        val fetched = runner(client).fetchDetailedImpl(url, options, null)
        assertEquals(302, fetched.status)
        assertEquals("http://example.com/a", fetched.url)
        assertEquals("", fetched.body)
        assertEquals(listOf("/a"), tracker.requests.map { it.uri().path })
    }
}
