package io.legado

import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.install
import io.ktor.server.http.content.staticResources
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.response.respond
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import io.legado.http.AccessTokenGate
import io.legado.http.UnauthorizedException
import io.legado.model.ApiError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path

/**
 * 静态内容的边界契约：访问令牌必须在静态处理器之前生效，编码后的 `..` 不能逃出
 * `/next` 文件目录或 `static/` classpath 根。
 *
 * 对应 Ktor 3.4.5 的 KTOR-10091（查询参数绕过 `staticFiles` 过滤）与 KTOR-10240
 * （编码路径绕过 `authenticate {}`）。本仓没有 `authenticate {}`，而是全局
 * [AccessTokenGate]；这里用注入的非回环来源验证真实静态处理器，不改生产路由。
 */
class StaticRouteBoundaryHttpTest {

    private val token = "boundary-test-token"

    private fun Application.boundaryApp(nextDirectory: Path, configuredToken: String?) {
        install(ContentNegotiation) { json() }
        install(StatusPages) {
            exception<UnauthorizedException> { call, _ ->
                call.respond(HttpStatusCode.Unauthorized, ApiError("unauthorized", "需要访问令牌"))
            }
        }
        install(AccessTokenGate) {
            this.token = configuredToken
            isLoopback = { false }
        }
        routing {
            staticNext(nextDirectory)
            staticResources("/", "static")
        }
    }

    private fun nextFixture(): Path {
        val root = Files.createTempDirectory("legado-static-boundary-")
        val next = Files.createDirectory(root.resolve("next"))
        Files.writeString(root.resolve("secret.txt"), "LEGADO_STATIC_BOUNDARY_CANARY")
        Files.writeString(next.resolve("index.html"), "<html>next</html>")
        Files.writeString(next.resolve("inside.txt"), "inside-ok")
        return root
    }

    @Test
    fun `token gate rejects unauthenticated static requests before file resolution`() = testApplication {
        val root = nextFixture()
        try {
            application { boundaryApp(root.resolve("next"), configuredToken = token) }
            val probes = listOf(
                "/next/inside.txt",
                "/next/..%2Finside.txt",
                "/next/..//%2e%2e/next/inside.txt",
                "/next/inside.txt?file=..%2Fsecret.txt",
                "/index.html",
                "/..%2Fagent-api.json",
            )
            for (path in probes) {
                val response = client.get(path)
                assertEquals("无凭据静态请求必须先被 401 拦住: $path", HttpStatusCode.Unauthorized, response.status)
            }
            assertEquals(HttpStatusCode.OK, client.get("/next/inside.txt") {
                header(HttpHeaders.Authorization, "Bearer $token")
            }.status)
            assertEquals(HttpStatusCode.OK, client.get("/index.html") {
                header(HttpHeaders.Authorization, "Bearer $token")
            }.status)
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun `static files and resources stay inside their roots for encoded traversal`() = testApplication {
        val root = nextFixture()
        try {
            application { boundaryApp(root.resolve("next"), configuredToken = null) }
            val normal = client.get("/next/inside.txt")
            assertEquals(HttpStatusCode.OK, normal.status)
            assertEquals("inside-ok", normal.bodyAsText())
            assertEquals(HttpStatusCode.OK, client.get("/index.html").status)

            val fileTraversals = listOf(
                "/next/..%2Fsecret.txt",
                "/next/..%2fsecret.txt",
                "/next/%2e%2e%2fsecret.txt",
                "/next/%2e%2e/secret.txt",
                "/next/..%5Csecret.txt",
                "/next/%2e%2e%5csecret.txt",
                "/next/..//%2e%2e/secret.txt",
            )
            for (path in fileTraversals) {
                val response = client.get(path)
                val body = response.bodyAsText()
                assertFalse("穿越请求不得泄露 /next 目录外文件: $path -> ${response.status}", body.contains("LEGADO_STATIC_BOUNDARY_CANARY"))
                assertTrue("穿越请求必须被拒绝: $path -> ${response.status}", response.status.value in 400..499)
            }

            val query = client.get("/next/inside.txt?file=..%2Fsecret.txt")
            assertEquals(HttpStatusCode.OK, query.status)
            assertEquals("inside-ok", query.bodyAsText())

            val classpathTraversals = listOf(
                "/..%2Fagent-api.json",
                "/..%2fagent-api.json",
                "/%2e%2e/agent-api.json",
                "/..//%2e%2e/agent-api.json",
            )
            for (path in classpathTraversals) {
                val response = client.get(path)
                val body = response.bodyAsText()
                assertFalse("穿越请求不得泄露 static/ classpath 外资源: $path -> ${response.status}", body.contains("\"service\": \"legadoQ\""))
                assertTrue("穿越请求必须被拒绝: $path -> ${response.status}", response.status.value in 400..499)
            }
        } finally {
            root.toFile().deleteRecursively()
        }
    }
}
