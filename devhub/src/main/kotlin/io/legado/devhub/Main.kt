package io.legado.devhub

import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.engine.embeddedServer
import io.ktor.server.http.content.staticFiles
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.legado.data.DevHubDb
import io.legado.data.DevHubRepository
import io.legado.http.devHubRoutes
import kotlinx.serialization.json.Json
import java.io.File

/**
 * 独立 DevHub 工具入口：不服务于 legadoQ 端口，也不读写 `product/data`。
 *
 * 两个目录分开：
 * - home（数据 + 界面）：`devhub/`，可用 `-Ddevhub.home` / `DEVHUB_HOME` 覆盖；
 * - probe（被管理仓库）：默认 home 的上一级，可用 `-Ddevhub.probe` / `DEVHUB_PROBE` 覆盖。
 *
 * 默认端口 1235，避开 legadoQ 的 1234。
 */
fun main() {
    val home = File(System.getProperty("devhub.home") ?: System.getenv("DEVHUB_HOME") ?: ".")
        .absoluteFile.normalize()
    val probe = File(
        System.getProperty("devhub.probe") ?: System.getenv("DEVHUB_PROBE")
            ?: (home.parentFile?.path ?: "."),
    ).absoluteFile.normalize()
    val port = (System.getenv("DEVHUB_PORT") ?: "1235").toIntOrNull() ?: 1235
    val dataFile = File(home, "data/devhub.db").also { it.parentFile.mkdirs() }
    val webDir = File(home, "web/dist")

    val db = DevHubDb(dataFile.path)
    val repository = DevHubRepository(db, probe.toPath())

    println("[devhub] home=$home probe=$probe port=$port db=$dataFile")
    embeddedServer(Netty, host = "127.0.0.1", port = port) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true; encodeDefaults = true })
        }
        routing {
            route("/api") { devHubRoutes(repository) }
            staticFiles("/", webDir) { default("index.html") }
        }
    }.start(wait = true)
}
