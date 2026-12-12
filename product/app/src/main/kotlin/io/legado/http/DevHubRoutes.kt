package io.legado.http

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.legado.data.DevHubRepository
import io.legado.model.ApiError
import io.legado.model.DevHubTaskWriteRequest

/**
 * DevHub（研发管理）端点：`/api/devhub/` 系列，独立分组「研发」。
 *
 * D2 只开三条最小面（健康探针、任务列表、建任务），其余端点按任务书 D3/D4/D5 分批接入。
 * 一条纪律：这里**不做业务判断**，校验与事务都在 [DevHubRepository]；
 * 路由只解析参数、翻 HTTP 码，保证「同一条规则在 HTTP 与直接调用仓储时行为一致」。
 */
fun Route.devHubRoutes(repository: DevHubRepository) {
    get("/devhub/health") {
        call.respond(repository.health())
    }
    get("/devhub/tasks") {
        call.respond(
            repository.tasks(
                phaseId = call.request.queryParameters["phaseId"],
                workstreamId = call.request.queryParameters["workstreamId"],
                execState = call.request.queryParameters["execState"],
                limit = call.request.queryParameters["limit"]?.toIntOrNull() ?: 200,
            ),
        )
    }
    post("/devhub/tasks") {
        if (!call.requireSameOriginWrite()) return@post
        val request = call.receive<DevHubTaskWriteRequest>()
        try {
            call.respond(HttpStatusCode.Created, repository.createTask(request))
        } catch (error: IllegalArgumentException) {
            call.respond(HttpStatusCode.BadRequest, ApiError("invalid_devhub_task", error.message ?: "任务参数无效"))
        }
    }
}
