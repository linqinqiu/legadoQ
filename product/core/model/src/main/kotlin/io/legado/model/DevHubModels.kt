package io.legado.model

import kotlinx.serialization.Serializable

/**
 * DevHub（研发管理）共享 DTO。设计见 `docs/research/研究-DevHub设计冻结-2026-12-13.md`。
 *
 * 这是**独立域**：只经 `DevHubRepository` 进出，不碰书架/阅读/书源任何表或模型。
 * 状态三轴（exec / deliverable / quality）在 D2 只落字段，§5 状态机守卫在 D3 接入。
 */

/** `GET /api/devhub/health`：表存在、版本对、库路径，回答「这一版能不能用」。 */
@Serializable
data class DevHubHealth(
    /** 库当前版本（应等于 `SchemaVersion.TARGET`）。 */
    val schemaVersion: Int,
    /** DevHub 自身数据形状版本，与库版本分开：后者变才需要迁移。 */
    val devhubVersion: Int = 1,
    val dbPath: String,
    /** 未删除任务数，顺手给前端一个「库活着」的实证。 */
    val tasks: Int,
)

/**
 * 一条研发任务。`execState` / `deliverableState` / `qualityState` 三轴正交，
 * 取值见设计冻结 §5；D2 不做状态机校验，只保证形状稳定。
 */
@Serializable
data class DevHubTask(
    val id: String,
    val projectId: String,
    val phaseId: String? = null,
    val workstreamId: String? = null,
    val title: String,
    val detail: String = "",
    val priority: String = "P2",
    /** HUMAN | AGENT；与 `ownerRef` 一起表达「谁认领」。 */
    val ownerKind: String = "HUMAN",
    val ownerRef: String = "",
    val execState: String = "TODO",
    val deliverableState: String = "NONE",
    val qualityState: String = "UNTESTED",
    val blockedReason: String? = null,
    /** 软删时间；null = 未删。 */
    val deletedAt: Long? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

/** `POST /api/devhub/tasks` 的请求体：只收用户能决定的字段，id/时间/状态由服务端定。 */
@Serializable
data class DevHubTaskWriteRequest(
    val title: String,
    val detail: String = "",
    val priority: String = "P2",
    val phaseId: String? = null,
    val workstreamId: String? = null,
    val ownerKind: String = "HUMAN",
    val ownerRef: String = "",
)

/** `GET /api/devhub/tasks` 的回包：信封包一层，后续加游标/总数不用破形状。 */
@Serializable
data class DevHubTaskList(
    val tasks: List<DevHubTask>,
    val total: Int,
)

// ==================== D3：阶段 / 流水线 / 成果 / 证据 / 风险 / 决策 / 事件 ====================

@Serializable
data class DevHubPhase(
    val id: String,
    val projectId: String,
    val name: String,
    val status: String = "PLANNED",
    val seq: Int = 0,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class DevHubPhaseWriteRequest(val name: String, val seq: Int = 0)

@Serializable
data class DevHubPhaseList(val phases: List<DevHubPhase>)

@Serializable
data class DevHubWorkstream(
    val id: String,
    val projectId: String,
    val phaseId: String? = null,
    val name: String,
    val status: String = "ACTIVE",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class DevHubWorkstreamWriteRequest(val name: String, val phaseId: String? = null)

@Serializable
data class DevHubWorkstreamList(val workstreams: List<DevHubWorkstream>)

@Serializable
data class DevHubDeliverable(
    val id: String,
    val projectId: String,
    val taskId: String,
    val kind: String,
    val status: String = "PLANNED",
    val path: String = "",
    val description: String = "",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class DevHubDeliverableWriteRequest(
    val taskId: String,
    val kind: String,
    val path: String = "",
    val description: String = "",
)

@Serializable
data class DevHubDeliverableList(val deliverables: List<DevHubDeliverable>)

@Serializable
data class DevHubEvidence(
    val id: String,
    val projectId: String,
    val taskId: String,
    val kind: String,
    /** A/B/C/D：证据强度（实测/A 级源码/文档/自述）。 */
    val strength: String = "C",
    val summary: String,
    val sourcePath: String = "",
    val sourceCommand: String = "",
    val sourceUrl: String = "",
    val capturedAt: Long? = null,
    val createdAt: Long = 0,
)

@Serializable
data class DevHubEvidenceWriteRequest(
    val taskId: String,
    val kind: String,
    val strength: String = "C",
    val summary: String,
    val sourcePath: String = "",
    val sourceCommand: String = "",
    val sourceUrl: String = "",
)

@Serializable
data class DevHubEvidenceList(val evidence: List<DevHubEvidence>)

@Serializable
data class DevHubRisk(
    val id: String,
    val projectId: String,
    val title: String,
    val severity: String = "MEDIUM",
    val status: String = "OPEN",
    val detail: String = "",
    val mitigation: String = "",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class DevHubRiskWriteRequest(
    val title: String,
    val severity: String = "MEDIUM",
    val detail: String = "",
    val mitigation: String = "",
)

@Serializable
data class DevHubRiskList(val risks: List<DevHubRisk>)

@Serializable
data class DevHubDecision(
    val id: String,
    val projectId: String,
    val title: String,
    val rationale: String = "",
    val alternatives: String = "",
    val status: String = "PROPOSED",
    val decidedAt: Long? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class DevHubDecisionWriteRequest(
    val title: String,
    val rationale: String = "",
    val alternatives: String = "",
)

@Serializable
data class DevHubDecisionList(val decisions: List<DevHubDecision>)

@Serializable
data class DevHubEvent(
    val id: String,
    val projectId: String,
    val entityType: String,
    val entityId: String,
    val kind: String,
    val actor: String,
    val payloadJson: String = "{}",
    val createdAt: Long,
)

@Serializable
data class DevHubEventList(val events: List<DevHubEvent>, val total: Int)

/** 任务状态三轴的就地更新：只允许改这三轴与阻塞原因，其余字段建完即定。 */
@Serializable
data class DevHubTaskStateRequest(
    val execState: String? = null,
    val deliverableState: String? = null,
    val qualityState: String? = null,
    val blockedReason: String? = null,
)

/** 状态收口：成果取消、风险关闭、决策取代都用这一条（这些表没有 deleted_at 列）。 */
@Serializable
data class DevHubStatusRequest(val status: String)

@Serializable
data class DevHubDependencyRequest(val dependsOnTaskId: String, val kind: String = "BLOCKS")

@Serializable
data class DevHubDependency(val taskId: String, val dependsOnTaskId: String, val kind: String)

@Serializable
data class DevHubDependencyList(val dependencies: List<DevHubDependency>)

/** `GET /api/devhub/search?q=`：一个查询覆盖任务/成果/证据，带各自类型标识便于前端分组。 */
@Serializable
data class DevHubSearchHit(
    val entityType: String,
    val id: String,
    val title: String,
    val snippet: String = "",
    val state: String = "",
)

@Serializable
data class DevHubSearchResult(val query: String, val hits: List<DevHubSearchHit>)

/** 简单写回执：状态收口这类「改一个布尔」的端点用。 */
@Serializable
data class DevHubOk(val ok: Boolean = true)
