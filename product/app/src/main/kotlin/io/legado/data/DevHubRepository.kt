package io.legado.data

import io.legado.data.devhub.DevHubDao
import io.legado.model.DevHubHealth
import io.legado.model.DevHubTask
import io.legado.model.DevHubTaskList
import io.legado.model.DevHubTaskWriteRequest
import java.util.UUID

/**
 * DevHub 领域服务：事务边界、事件写入、入参校验都在这里，HTTP 层只做解析与回包。
 *
 * 与既有仓储的口径一致：读走 `connect{}`（只读连接池），写走 `write{}`（全局唯一写连接）。
 * **一次业务动作只开一层 `write{}`**——里面再调 `write{}` 会把内层 autoCommit 复位，
 * 外层提交必炸（见 `Database.write` 注释）。
 */
class DevHubRepository(private val db: Database) {

    companion object {
        val PRIORITIES = setOf("P0", "P1", "P2", "P3")
        val OWNER_KINDS = setOf("HUMAN", "AGENT")
    }

    /** 健康探针：库版本 + 任务数 + 库路径。**不**暴露任何用户内容。 */
    fun health(): DevHubHealth = db.connect { connection ->
        DevHubHealth(
            schemaVersion = SchemaVersion.current(connection),
            devhubVersion = SchemaVersion.DEVHUB,
            dbPath = db.dbPath,
            tasks = DevHubDao.countTasks(connection),
        )
    }

    fun tasks(
        phaseId: String? = null,
        workstreamId: String? = null,
        execState: String? = null,
        limit: Int = 200,
    ): DevHubTaskList = db.connect { connection ->
        DevHubTaskList(
            tasks = DevHubDao.listTasks(connection, phaseId, workstreamId, execState, limit.coerceIn(1, 500)),
            total = DevHubDao.countTasks(connection),
        )
    }

    /**
     * 建任务：校验 → 单事务写 task + event。
     *
     * 拒绝口径用 `IllegalArgumentException`（HTTP 层翻 400）：标题空、优先级/归属方不认识
     * 都是调用方写错，不该落库、也不该报 500。
     */
    fun createTask(request: DevHubTaskWriteRequest): DevHubTask {
        val title = request.title.trim()
        require(title.isNotEmpty()) { "任务标题不能为空" }
        require(title.length <= 200) { "任务标题不能超过 200 字" }
        require(request.priority in PRIORITIES) { "优先级只能是 ${PRIORITIES.joinToString("/")}" }
        require(request.ownerKind in OWNER_KINDS) { "ownerKind 只能是 ${OWNER_KINDS.joinToString("/")}" }

        val now = System.currentTimeMillis()
        val task = DevHubTask(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            phaseId = request.phaseId?.takeIf { it.isNotBlank() },
            workstreamId = request.workstreamId?.takeIf { it.isNotBlank() },
            title = title,
            detail = request.detail,
            priority = request.priority,
            ownerKind = request.ownerKind,
            ownerRef = request.ownerRef.trim(),
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            DevHubDao.insertTask(connection, task)
            DevHubDao.insertEvent(
                db = connection,
                projectId = task.projectId,
                entityType = "task",
                entityId = task.id,
                kind = "created",
                actor = "human",
                now = now,
            )
        }
        return task
    }
}
