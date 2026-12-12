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

// ==================== D4 自动化接入 ====================

/** Agent 自报一条执行记录（`POST /api/devhub/agent-runs`）。可信度恒为 B，不进「已验证」。 */
@Serializable
data class DevHubAgentRunWriteRequest(
    val agentId: String = "",
    val taskId: String? = null,
    val goal: String = "",
    val summary: String = "",
    val files: List<String> = emptyList(),
    val commit: String? = null,
    val tests: List<String> = emptyList(),
    val deliverables: List<String> = emptyList(),
    val incomplete: List<String> = emptyList(),
    val risks: List<String> = emptyList(),
    val startedAt: Long = 0,
    val endedAt: Long = 0,
)

@Serializable
data class DevHubAgentRun(
    val id: String,
    val agentId: String,
    val taskId: String? = null,
    val goal: String = "",
    val summary: String = "",
    val files: List<String> = emptyList(),
    val commit: String? = null,
    val tests: List<String> = emptyList(),
    val deliverables: List<String> = emptyList(),
    val incomplete: List<String> = emptyList(),
    val risks: List<String> = emptyList(),
    val confidence: String = "B",
    val startedAt: Long,
    val endedAt: Long,
    val createdAt: Long,
)

@Serializable
data class DevHubAgentRunList(val runs: List<DevHubAgentRun>, val total: Int)

/** 上报回执：不带 commit 时只算「已执行，未验收」，绝不替任务收口。 */
@Serializable
data class DevHubAgentRunReceipt(
    val run: DevHubAgentRun,
    val verificationState: String,
    val taskState: String? = null,
)

/** 单个数据源的同步状态；`state` 三值，页面按源显示而不是整页报错。 */
@Serializable
data class DevHubSourceStatus(
    val source: String,
    val state: String,
    val lastAt: Long? = null,
    val error: String? = null,
)

@Serializable
data class DevHubSyncStatus(val sources: List<DevHubSourceStatus>, val at: Long)

@Serializable
data class DevHubGitStatus(
    val available: Boolean,
    val head: String? = null,
    val lastCommitAuthor: String? = null,
    val lastCommitAt: String? = null,
    val dirty: Boolean = false,
    val changedFiles: List<String> = emptyList(),
    val error: String? = null,
)

@Serializable
data class DevHubTestFailure(
    val className: String,
    val name: String,
    val message: String,
    val reportPath: String,
)

@Serializable
data class DevHubTestReport(
    val available: Boolean,
    val stale: Boolean = false,
    val tests: Int = 0,
    val failures: Int = 0,
    val errors: Int = 0,
    val skipped: Int = 0,
    val lastRunAt: Long? = null,
    val sourcePath: String? = null,
    val failureSamples: List<DevHubTestFailure> = emptyList(),
    val error: String? = null,
)

/** 自动化区块一次拉齐：Git + 测试 + 最近 Agent 执行 + 各源同步状态。 */
@Serializable
data class DevHubAutomation(
    val git: DevHubGitStatus,
    val tests: DevHubTestReport,
    val agentRuns: DevHubAgentRunList,
    val sync: DevHubSyncStatus,
    val at: Long,
)

// ==================== D5：历史导入 / 导出恢复 ====================

/** 扫描脚本产出的一条历史成果（manifest 的一次确认）。 */
@Serializable
data class DevHubManifestItem(
    val path: String,
    val size: Long = 0,
    val sha256: String = "",
    val kind: String = "DOC",
    val specialty: String = "ENG",
    val firstCommit: String? = null,
    val lastCommit: String? = null,
    val lastDate: String? = null,
)

/** 只接受「人工确认过的 manifest」：脚本产出 → 人删改 → 提交这里。 */
@Serializable
data class DevHubImportManifestRequest(
    val items: List<DevHubManifestItem> = emptyList(),
)

@Serializable
data class DevHubImportManifestReceipt(
    val created: Int,
    val skipped: Int,
    val taskId: String,
)

/**
 * 全库导出：`schemaVersion` 必须与目标库当前版本一致才允许导入。
 * `tables` 用 `JsonObject` 保留列类型（Long/Double/String/null 原样往返）。
 */
@Serializable
data class DevHubExport(
    val schemaVersion: Int,
    val exportedAt: Long,
    val tables: Map<String, List<kotlinx.serialization.json.JsonObject>>,
)

@Serializable
data class DevHubImportRequest(
    val schemaVersion: Int,
    val exportedAt: Long = 0,
    val tables: Map<String, List<kotlinx.serialization.json.JsonObject>> = emptyMap(),
)

@Serializable
data class DevHubImportReceipt(
    val imported: Map<String, Int>,
)
