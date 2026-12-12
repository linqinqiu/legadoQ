package io.legado.data.devhub

import io.legado.model.DevHubTask
import java.sql.Connection
import java.sql.ResultSet

/**
 * DevHub 的 SQL 面：只做「一条语句进、一条语句出」，事务与事件编排留给 [DevHubRepository]。
 *
 * 为什么参数是 `Connection` 而不是 `Database`：建任务一次要写 task + event 两行，
 * 必须落在**同一个**写事务里（库只有一条写连接，嵌套 `Database.write{}` 会把内层 autoCommit
 * 复位成 true，导致外层 commit 抛错）。所以这里只收调用方已经拿到的连接。
 */
internal object DevHubDao {

    /** D2 单项目：任务都挂在这一个稳定 id 上，D3 做多项目时再让调用方传。 */
    const val DEFAULT_PROJECT_ID = "legadoq"
    const val DEFAULT_PROJECT_NAME = "LegadoQ"

    private const val TASK_COLUMNS =
        "id, project_id, phase_id, workstream_id, title, detail, priority, owner_kind, owner_ref, " +
            "exec_state, deliverable_state, quality_state, blocked_reason, deleted_at, created_at, updated_at"

    private fun ResultSet.toTask(): DevHubTask = DevHubTask(
        id = getString("id"),
        projectId = getString("project_id"),
        phaseId = getString("phase_id"),
        workstreamId = getString("workstream_id"),
        title = getString("title"),
        detail = getString("detail") ?: "",
        priority = getString("priority") ?: "P2",
        ownerKind = getString("owner_kind") ?: "HUMAN",
        ownerRef = getString("owner_ref") ?: "",
        execState = getString("exec_state") ?: "TODO",
        deliverableState = getString("deliverable_state") ?: "NONE",
        qualityState = getString("quality_state") ?: "UNTESTED",
        blockedReason = getString("blocked_reason"),
        deletedAt = getLong("deleted_at").takeUnless { wasNull() },
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    /** 项目行不存在就补一条：任务有外键指向它，不能先写任务。幂等。 */
    fun ensureProject(db: Connection, now: Long) {
        db.prepareStatement(
            "insert or ignore into devhub_project(id, name, goal, created_at, updated_at) values(?,?,?,?,?)",
        ).use { st ->
            st.setString(1, DEFAULT_PROJECT_ID)
            st.setString(2, DEFAULT_PROJECT_NAME)
            st.setString(3, "")
            st.setLong(4, now)
            st.setLong(5, now)
            st.executeUpdate()
        }
    }

    fun countTasks(db: Connection): Int =
        db.prepareStatement("select count(*) from devhub_task where deleted_at is null").use { st ->
            st.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 }
        }

    fun listTasks(
        db: Connection,
        phaseId: String?,
        workstreamId: String?,
        execState: String?,
        limit: Int,
    ): List<DevHubTask> {
        val conditions = mutableListOf("deleted_at is null")
        val params = mutableListOf<String>()
        phaseId?.takeIf { it.isNotBlank() }?.let { conditions.add("phase_id = ?"); params.add(it) }
        workstreamId?.takeIf { it.isNotBlank() }?.let { conditions.add("workstream_id = ?"); params.add(it) }
        execState?.takeIf { it.isNotBlank() }?.let { conditions.add("exec_state = ?"); params.add(it) }
        val sql = "select $TASK_COLUMNS from devhub_task where ${conditions.joinToString(" and ")} " +
            "order by updated_at desc, created_at desc limit ?"
        return db.prepareStatement(sql).use { st ->
            params.forEachIndexed { index, value -> st.setString(index + 1, value) }
            st.setInt(params.size + 1, limit)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toTask()) } }
        }
    }

    fun insertTask(db: Connection, task: DevHubTask) {
        db.prepareStatement(
            """insert into devhub_task($TASK_COLUMNS) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        ).use { st ->
            st.setString(1, task.id)
            st.setString(2, task.projectId)
            st.setString(3, task.phaseId)
            st.setString(4, task.workstreamId)
            st.setString(5, task.title)
            st.setString(6, task.detail)
            st.setString(7, task.priority)
            st.setString(8, task.ownerKind)
            st.setString(9, task.ownerRef)
            st.setString(10, task.execState)
            st.setString(11, task.deliverableState)
            st.setString(12, task.qualityState)
            st.setString(13, task.blockedReason)
            val deletedAt = task.deletedAt
            if (deletedAt == null) {
                st.setNull(14, java.sql.Types.INTEGER)
            } else {
                st.setLong(14, deletedAt)
            }
            st.setLong(15, task.createdAt)
            st.setLong(16, task.updatedAt)
            st.executeUpdate()
        }
    }

    /** 追加一条事件（append-only，永不更新）。与任务写入同事务。 */
    fun insertEvent(
        db: Connection,
        projectId: String,
        entityType: String,
        entityId: String,
        kind: String,
        actor: String,
        now: Long,
    ) {
        db.prepareStatement(
            """insert into devhub_event(id, project_id, entity_type, entity_id, kind, actor, payload_json, created_at)
               values(?,?,?,?,?,?,'{}',?)""",
        ).use { st ->
            st.setString(1, java.util.UUID.randomUUID().toString())
            st.setString(2, projectId)
            st.setString(3, entityType)
            st.setString(4, entityId)
            st.setString(5, kind)
            st.setString(6, actor)
            st.setLong(7, now)
            st.executeUpdate()
        }
    }
}
