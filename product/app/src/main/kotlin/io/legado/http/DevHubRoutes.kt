package io.legado.http

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.legado.data.DevHubRepository
import io.legado.model.ApiError
import io.legado.model.DevHubAgentRunWriteRequest
import io.legado.model.DevHubImportManifestRequest
import io.legado.model.DevHubImportRequest
import io.legado.model.DevHubDecisionWriteRequest
import io.legado.model.DevHubDeliverableWriteRequest
import io.legado.model.DevHubDependencyRequest
import io.legado.model.DevHubEvidenceWriteRequest
import io.legado.model.DevHubPhaseWriteRequest
import io.legado.model.DevHubRiskWriteRequest
import io.legado.model.DevHubStatusRequest
import io.legado.model.DevHubTaskStateRequest
import io.legado.model.DevHubTaskWriteRequest
import io.legado.model.DevHubWorkstreamWriteRequest

/**
 * DevHub（研发管理）端点：`/api/devhub/` 系列，独立分组「研发」。
 *
 * 一条纪律：这里**不做业务判断**，校验与事务都在 [DevHubRepository]；
 * 路由只解析参数、翻 HTTP 码，保证「同一条规则在 HTTP 与直接调用仓储时行为一致」。
 * 写操作一律先过 `requireSameOriginWrite()`（浏览器同源闸门，Agent 走 token）。
 */
fun Route.devHubRoutes(repository: DevHubRepository) {

    suspend fun io.ktor.server.application.ApplicationCall.invalid(block: suspend () -> Unit) {
        try {
            block()
        } catch (error: IllegalArgumentException) {
            respond(HttpStatusCode.BadRequest, ApiError("invalid_devhub_payload", error.message ?: "参数无效"))
        }
    }

    get("/devhub/health") {
        call.respond(repository.health())
    }

    get("/devhub/search") {
        call.invalid {
            call.respond(repository.search(call.request.queryParameters["q"] ?: ""))
        }
    }

    // ---------- 任务 ----------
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
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createTask(call.receive<DevHubTaskWriteRequest>()))
        }
    }
    post("/devhub/tasks/{id}/state") {
        if (!call.requireSameOriginWrite()) return@post
        val id = call.parameters["id"].orEmpty()
        call.invalid {
            val updated = repository.updateTaskState(id, call.receive<DevHubTaskStateRequest>())
            if (updated == null) call.respond(HttpStatusCode.NotFound, ApiError("task_not_found", "任务不存在或已删除"))
            else call.respond(updated)
        }
    }
    get("/devhub/tasks/{id}/dependencies") {
        call.respond(repository.dependencies(call.parameters["id"].orEmpty()))
    }
    post("/devhub/tasks/{id}/dependencies") {
        if (!call.requireSameOriginWrite()) return@post
        val id = call.parameters["id"].orEmpty()
        call.invalid {
            repository.addDependency(id, call.receive<DevHubDependencyRequest>())
            call.respond(HttpStatusCode.Created, repository.dependencies(id))
        }
    }

    // ---------- 阶段 / 流水线 ----------
    get("/devhub/phases") { call.respond(io.legado.model.DevHubPhaseList(repository.phases())) }
    post("/devhub/phases") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createPhase(call.receive<DevHubPhaseWriteRequest>()))
        }
    }
    get("/devhub/workstreams") {
        call.respond(io.legado.model.DevHubWorkstreamList(repository.workstreams(call.request.queryParameters["phaseId"])))
    }
    post("/devhub/workstreams") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createWorkstream(call.receive<DevHubWorkstreamWriteRequest>()))
        }
    }

    // ---------- 成果 ----------
    get("/devhub/deliverables") {
        call.respond(io.legado.model.DevHubDeliverableList(repository.deliverables(call.request.queryParameters["taskId"])))
    }
    post("/devhub/deliverables") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createDeliverable(call.receive<DevHubDeliverableWriteRequest>()))
        }
    }
    post("/devhub/deliverables/{id}/status") {
        if (!call.requireSameOriginWrite()) return@post
        val id = call.parameters["id"].orEmpty()
        call.invalid {
            val ok = repository.setDeliverableStatus(id, call.receive<DevHubStatusRequest>().status)
            if (ok) call.respond(io.legado.model.DevHubOk()) else call.respond(HttpStatusCode.NotFound, ApiError("deliverable_not_found", "成果不存在"))
        }
    }

    // ---------- 证据 ----------
    get("/devhub/evidence") {
        call.respond(io.legado.model.DevHubEvidenceList(repository.evidence(call.request.queryParameters["taskId"])))
    }
    post("/devhub/evidence") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createEvidence(call.receive<DevHubEvidenceWriteRequest>()))
        }
    }

    // ---------- 风险 ----------
    get("/devhub/risks") {
        call.respond(io.legado.model.DevHubRiskList(repository.risks(call.request.queryParameters["status"])))
    }
    post("/devhub/risks") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createRisk(call.receive<DevHubRiskWriteRequest>()))
        }
    }
    post("/devhub/risks/{id}/status") {
        if (!call.requireSameOriginWrite()) return@post
        val id = call.parameters["id"].orEmpty()
        call.invalid {
            val ok = repository.setRiskStatus(id, call.receive<DevHubStatusRequest>().status)
            if (ok) call.respond(io.legado.model.DevHubOk()) else call.respond(HttpStatusCode.NotFound, ApiError("risk_not_found", "风险不存在"))
        }
    }

    // ---------- 决策 ----------
    get("/devhub/decisions") {
        call.respond(io.legado.model.DevHubDecisionList(repository.decisions(call.request.queryParameters["status"])))
    }
    post("/devhub/decisions") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.createDecision(call.receive<DevHubDecisionWriteRequest>()))
        }
    }
    post("/devhub/decisions/{id}/status") {
        if (!call.requireSameOriginWrite()) return@post
        val id = call.parameters["id"].orEmpty()
        call.invalid {
            val ok = repository.setDecisionStatus(id, call.receive<DevHubStatusRequest>().status)
            if (ok) call.respond(io.legado.model.DevHubOk()) else call.respond(HttpStatusCode.NotFound, ApiError("decision_not_found", "决策不存在"))
        }
    }

    // ---------- D4：自动接入（Git / 测试报告 / Agent 自报执行） ----------
    get("/devhub/automation") {
        call.respond(repository.automation())
    }
    get("/devhub/sync-status") {
        call.respond(repository.syncStatus())
    }
    get("/devhub/agent-runs") {
        call.respond(repository.agentRuns(call.request.queryParameters["limit"]?.toIntOrNull() ?: 50))
    }
    post("/devhub/agent-runs") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.recordAgentRun(call.receive<DevHubAgentRunWriteRequest>()))
        }
    }

    // ---------- 事件流 ----------
    get("/devhub/events") {
        call.respond(
            repository.events(
                after = call.request.queryParameters["after"]?.toLongOrNull(),
                limit = call.request.queryParameters["limit"]?.toIntOrNull() ?: 100,
            ),
        )
    }
    // ---------- D5：历史导入 / 导出恢复 ----------
    get("/devhub/export") {
        call.respond(repository.exportData())
    }
    post("/devhub/import") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(repository.importData(call.receive<DevHubImportRequest>()))
        }
    }
    post("/devhub/import-manifest") {
        if (!call.requireSameOriginWrite()) return@post
        call.invalid {
            call.respond(HttpStatusCode.Created, repository.importManifest(call.receive<DevHubImportManifestRequest>()))
        }
    }

}
