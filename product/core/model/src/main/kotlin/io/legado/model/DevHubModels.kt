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
