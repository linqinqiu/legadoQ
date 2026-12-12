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

    // ==================== D3：阶段 / 流水线 / 成果 / 证据 / 风险 / 决策 / 事件 / 依赖 / 搜索 ====================

    private fun ResultSet.toPhase() = io.legado.model.DevHubPhase(
        id = getString("id"),
        projectId = getString("project_id"),
        name = getString("name"),
        status = getString("status") ?: "PLANNED",
        seq = getInt("seq"),
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    fun listPhases(db: Connection): List<io.legado.model.DevHubPhase> =
        db.prepareStatement("select id, project_id, name, status, seq, created_at, updated_at from devhub_phase order by seq, created_at").use { st ->
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toPhase()) } }
        }

    fun insertPhase(db: Connection, phase: io.legado.model.DevHubPhase) {
        db.prepareStatement(
            "insert into devhub_phase(id, project_id, name, status, seq, created_at, updated_at) values(?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, phase.id)
            st.setString(2, phase.projectId)
            st.setString(3, phase.name)
            st.setString(4, phase.status)
            st.setInt(5, phase.seq)
            st.setLong(6, phase.createdAt)
            st.setLong(7, phase.updatedAt)
            st.executeUpdate()
        }
    }

    private fun ResultSet.toWorkstream() = io.legado.model.DevHubWorkstream(
        id = getString("id"),
        projectId = getString("project_id"),
        phaseId = getString("phase_id"),
        name = getString("name"),
        status = getString("status") ?: "ACTIVE",
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    fun listWorkstreams(db: Connection, phaseId: String?): List<io.legado.model.DevHubWorkstream> {
        val sql = "select id, project_id, phase_id, name, status, created_at, updated_at from devhub_workstream" +
            if (!phaseId.isNullOrBlank()) " where phase_id = ?" else "" + " order by created_at"
        return db.prepareStatement(sql).use { st ->
            if (!phaseId.isNullOrBlank()) st.setString(1, phaseId)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toWorkstream()) } }
        }
    }

    fun insertWorkstream(db: Connection, ws: io.legado.model.DevHubWorkstream) {
        db.prepareStatement(
            "insert into devhub_workstream(id, project_id, phase_id, name, status, created_at, updated_at) values(?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, ws.id)
            st.setString(2, ws.projectId)
            st.setString(3, ws.phaseId)
            st.setString(4, ws.name)
            st.setString(5, ws.status)
            st.setLong(6, ws.createdAt)
            st.setLong(7, ws.updatedAt)
            st.executeUpdate()
        }
    }

    private fun ResultSet.toDeliverable() = io.legado.model.DevHubDeliverable(
        id = getString("id"),
        projectId = getString("project_id"),
        taskId = getString("task_id"),
        kind = getString("kind"),
        status = getString("status") ?: "PLANNED",
        path = getString("path") ?: "",
        description = getString("description") ?: "",
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    fun listDeliverables(db: Connection, taskId: String?): List<io.legado.model.DevHubDeliverable> {
        val sql = "select id, project_id, task_id, kind, status, path, description, created_at, updated_at from devhub_deliverable" +
            if (!taskId.isNullOrBlank()) " where task_id = ?" else "" + " order by created_at desc"
        return db.prepareStatement(sql).use { st ->
            if (!taskId.isNullOrBlank()) st.setString(1, taskId)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toDeliverable()) } }
        }
    }

    fun countDeliverables(db: Connection): Int =
        db.prepareStatement("select count(*) from devhub_deliverable").use { st ->
            st.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 }
        }

    fun insertDeliverable(db: Connection, item: io.legado.model.DevHubDeliverable) {
        db.prepareStatement(
            "insert into devhub_deliverable(id, project_id, task_id, kind, status, path, description, created_at, updated_at) values(?,?,?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, item.id)
            st.setString(2, item.projectId)
            st.setString(3, item.taskId)
            st.setString(4, item.kind)
            st.setString(5, item.status)
            st.setString(6, item.path)
            st.setString(7, item.description)
            st.setLong(8, item.createdAt)
            st.setLong(9, item.updatedAt)
            st.executeUpdate()
        }
    }

    fun setDeliverableStatus(db: Connection, id: String, status: String, now: Long): Boolean =
        db.prepareStatement("update devhub_deliverable set status = ?, updated_at = ? where id = ?").use { st ->
            st.setString(1, status)
            st.setLong(2, now)
            st.setString(3, id)
            st.executeUpdate() > 0
        }

    private fun ResultSet.toEvidence() = io.legado.model.DevHubEvidence(
        id = getString("id"),
        projectId = getString("project_id"),
        taskId = getString("task_id"),
        kind = getString("kind"),
        strength = getString("strength") ?: "C",
        summary = getString("summary"),
        sourcePath = getString("source_path") ?: "",
        sourceCommand = getString("source_command") ?: "",
        sourceUrl = getString("source_url") ?: "",
        capturedAt = getLong("captured_at").takeUnless { wasNull() },
        createdAt = getLong("created_at"),
    )

    fun listEvidence(db: Connection, taskId: String?): List<io.legado.model.DevHubEvidence> {
        val sql = "select id, project_id, task_id, kind, strength, summary, source_path, source_command, source_url, captured_at, created_at from devhub_evidence" +
            if (!taskId.isNullOrBlank()) " where task_id = ?" else "" + " order by created_at desc"
        return db.prepareStatement(sql).use { st ->
            if (!taskId.isNullOrBlank()) st.setString(1, taskId)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toEvidence()) } }
        }
    }

    fun insertEvidence(db: Connection, item: io.legado.model.DevHubEvidence) {
        db.prepareStatement(
            "insert into devhub_evidence(id, project_id, task_id, kind, strength, summary, source_path, source_command, source_url, captured_at, created_at) values(?,?,?,?,?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, item.id)
            st.setString(2, item.projectId)
            st.setString(3, item.taskId)
            st.setString(4, item.kind)
            st.setString(5, item.strength)
            st.setString(6, item.summary)
            st.setString(7, item.sourcePath)
            st.setString(8, item.sourceCommand)
            st.setString(9, item.sourceUrl)
            val captured = item.capturedAt
            if (captured == null) st.setNull(10, java.sql.Types.INTEGER) else st.setLong(10, captured)
            st.setLong(11, item.createdAt)
            st.executeUpdate()
        }
    }

    private fun ResultSet.toRisk() = io.legado.model.DevHubRisk(
        id = getString("id"),
        projectId = getString("project_id"),
        title = getString("title"),
        severity = getString("severity") ?: "MEDIUM",
        status = getString("status") ?: "OPEN",
        detail = getString("detail") ?: "",
        mitigation = getString("mitigation") ?: "",
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    fun listRisks(db: Connection, status: String?): List<io.legado.model.DevHubRisk> {
        val sql = "select id, project_id, title, severity, status, detail, mitigation, created_at, updated_at from devhub_risk" +
            if (!status.isNullOrBlank()) " where status = ?" else "" + " order by created_at desc"
        return db.prepareStatement(sql).use { st ->
            if (!status.isNullOrBlank()) st.setString(1, status)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toRisk()) } }
        }
    }

    fun insertRisk(db: Connection, item: io.legado.model.DevHubRisk) {
        db.prepareStatement(
            "insert into devhub_risk(id, project_id, title, severity, status, detail, mitigation, created_at, updated_at) values(?,?,?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, item.id)
            st.setString(2, item.projectId)
            st.setString(3, item.title)
            st.setString(4, item.severity)
            st.setString(5, item.status)
            st.setString(6, item.detail)
            st.setString(7, item.mitigation)
            st.setLong(8, item.createdAt)
            st.setLong(9, item.updatedAt)
            st.executeUpdate()
        }
    }

    fun setRiskStatus(db: Connection, id: String, status: String, now: Long): Boolean =
        db.prepareStatement("update devhub_risk set status = ?, updated_at = ? where id = ?").use { st ->
            st.setString(1, status)
            st.setLong(2, now)
            st.setString(3, id)
            st.executeUpdate() > 0
        }

    private fun ResultSet.toDecision() = io.legado.model.DevHubDecision(
        id = getString("id"),
        projectId = getString("project_id"),
        title = getString("title"),
        rationale = getString("rationale") ?: "",
        alternatives = getString("alternatives") ?: "",
        status = getString("status") ?: "PROPOSED",
        decidedAt = getLong("decided_at").takeUnless { wasNull() },
        createdAt = getLong("created_at"),
        updatedAt = getLong("updated_at"),
    )

    fun listDecisions(db: Connection, status: String?): List<io.legado.model.DevHubDecision> {
        val sql = "select id, project_id, title, rationale, alternatives, status, decided_at, created_at, updated_at from devhub_decision" +
            if (!status.isNullOrBlank()) " where status = ?" else "" + " order by created_at desc"
        return db.prepareStatement(sql).use { st ->
            if (!status.isNullOrBlank()) st.setString(1, status)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toDecision()) } }
        }
    }

    fun insertDecision(db: Connection, item: io.legado.model.DevHubDecision) {
        db.prepareStatement(
            "insert into devhub_decision(id, project_id, title, rationale, alternatives, status, decided_at, created_at, updated_at) values(?,?,?,?,?,?,?,?,?)",
        ).use { st ->
            st.setString(1, item.id)
            st.setString(2, item.projectId)
            st.setString(3, item.title)
            st.setString(4, item.rationale)
            st.setString(5, item.alternatives)
            st.setString(6, item.status)
            val decided = item.decidedAt
            if (decided == null) st.setNull(7, java.sql.Types.INTEGER) else st.setLong(7, decided)
            st.setLong(8, item.createdAt)
            st.setLong(9, item.updatedAt)
            st.executeUpdate()
        }
    }

    fun setDecisionStatus(db: Connection, id: String, status: String, now: Long): Boolean =
        db.prepareStatement("update devhub_decision set status = ?, decided_at = ?, updated_at = ? where id = ?").use { st ->
            st.setString(1, status)
            if (status == "ACCEPTED") st.setLong(2, now) else st.setNull(2, java.sql.Types.INTEGER)
            st.setLong(3, now)
            st.setString(4, id)
            st.executeUpdate() > 0
        }

    /** 就地改任务三轴；只更新传了值的轴（null = 不动）。返回是否命中未删任务。 */
    fun updateTaskState(
        db: Connection,
        id: String,
        execState: String?,
        deliverableState: String?,
        qualityState: String?,
        blockedReason: String?,
        now: Long,
    ): Boolean =
        db.prepareStatement(
            """update devhub_task set
                 exec_state = coalesce(?, exec_state),
                 deliverable_state = coalesce(?, deliverable_state),
                 quality_state = coalesce(?, quality_state),
                 blocked_reason = ?,
                 updated_at = ?
               where id = ? and deleted_at is null""",
        ).use { st ->
            st.setString(1, execState)
            st.setString(2, deliverableState)
            st.setString(3, qualityState)
            st.setString(4, blockedReason)
            st.setLong(5, now)
            st.setString(6, id)
            st.executeUpdate() > 0
        }

    fun findTask(db: Connection, id: String): io.legado.model.DevHubTask? =
        db.prepareStatement("select $TASK_COLUMNS from devhub_task where id = ? and deleted_at is null").use { st ->
            st.setString(1, id)
            st.executeQuery().use { rs -> if (rs.next()) rs.toTask() else null }
        }

    private fun ResultSet.toEvent() = io.legado.model.DevHubEvent(
        id = getString("id"),
        projectId = getString("project_id"),
        entityType = getString("entity_type"),
        entityId = getString("entity_id"),
        kind = getString("kind"),
        actor = getString("actor") ?: "human",
        payloadJson = getString("payload_json") ?: "{}",
        createdAt = getLong("created_at"),
    )

    fun listEvents(db: Connection, after: Long?, limit: Int): List<io.legado.model.DevHubEvent> {
        val sql = "select id, project_id, entity_type, entity_id, kind, actor, payload_json, created_at from devhub_event" +
            if (after != null) " where created_at > ?" else "" + " order by created_at asc limit ?"
        return db.prepareStatement(sql).use { st ->
            var index = 1
            if (after != null) st.setLong(index++, after)
            st.setInt(index, limit)
            st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toEvent()) } }
        }
    }

    fun countEvents(db: Connection): Int =
        db.prepareStatement("select count(*) from devhub_event").use { st ->
            st.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 }
        }

    fun insertDependency(db: Connection, taskId: String, dependsOn: String, kind: String, now: Long) {
        db.prepareStatement(
            "insert or replace into devhub_task_dependency(task_id, depends_on_task_id, kind, created_at) values(?,?,?,?)",
        ).use { st ->
            st.setString(1, taskId)
            st.setString(2, dependsOn)
            st.setString(3, kind)
            st.setLong(4, now)
            st.executeUpdate()
        }
    }

    fun listDependencies(db: Connection, taskId: String): List<io.legado.model.DevHubDependency> =
        db.prepareStatement(
            "select task_id, depends_on_task_id, kind from devhub_task_dependency where task_id = ? order by created_at",
        ).use { st ->
            st.setString(1, taskId)
            st.executeQuery().use { rs ->
                buildList {
                    while (rs.next()) {
                        add(io.legado.model.DevHubDependency(rs.getString(1), rs.getString(2), rs.getString(3)))
                    }
                }
            }
        }

    /** 搜索：任务/成果/证据各查标题、摘要、路径；`like` 够用，不引 FTS。 */
    fun search(db: Connection, q: String, limit: Int): List<io.legado.model.DevHubSearchHit> {
        val like = "%$q%"
        val hits = mutableListOf<io.legado.model.DevHubSearchHit>()
        db.prepareStatement(
            "select id, title, detail, exec_state from devhub_task where deleted_at is null and (title like ? or detail like ?) order by updated_at desc limit ?",
        ).use { st ->
            st.setString(1, like); st.setString(2, like); st.setInt(3, limit)
            st.executeQuery().use { rs ->
                while (rs.next()) hits += io.legado.model.DevHubSearchHit(
                    entityType = "task", id = rs.getString(1), title = rs.getString(2),
                    snippet = rs.getString(3)?.take(160) ?: "", state = rs.getString(4) ?: "",
                )
            }
        }
        db.prepareStatement(
            "select id, kind, description, path, status from devhub_deliverable where description like ? or path like ? order by created_at desc limit ?",
        ).use { st ->
            st.setString(1, like); st.setString(2, like); st.setInt(3, limit)
            st.executeQuery().use { rs ->
                while (rs.next()) hits += io.legado.model.DevHubSearchHit(
                    entityType = "deliverable", id = rs.getString(1), title = rs.getString(2),
                    snippet = rs.getString(3)?.take(160) ?: rs.getString(4) ?: "", state = rs.getString(5) ?: "",
                )
            }
        }
        db.prepareStatement(
            "select id, kind, summary, source_path, strength from devhub_evidence where summary like ? or source_path like ? order by created_at desc limit ?",
        ).use { st ->
            st.setString(1, like); st.setString(2, like); st.setInt(3, limit)
            st.executeQuery().use { rs ->
                while (rs.next()) hits += io.legado.model.DevHubSearchHit(
                    entityType = "evidence", id = rs.getString(1), title = rs.getString(2),
                    snippet = rs.getString(3)?.take(160) ?: "", state = rs.getString(5) ?: "",
                )
            }
        }
        return hits
    }
}

// ==================== D4：Agent 执行记录（流水，只追加） ====================

private fun encodeList(values: List<String>): String =
    kotlinx.serialization.json.JsonArray(values.map { kotlinx.serialization.json.JsonPrimitive(it) }).toString()

private fun decodeList(raw: String?): List<String> {
    if (raw.isNullOrBlank() || raw == "[]") return emptyList()
    val element = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(raw) }.getOrNull() ?: return emptyList()
    return (element as? kotlinx.serialization.json.JsonArray)
        ?.mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }
        ?: emptyList()
}

private const val AGENT_RUN_COLUMNS =
    "id, project_id, agent_id, task_id, goal, summary, files_json, commit_ref, tests_json, deliverables_json, " +
        "incomplete_json, risks_json, confidence, started_at, ended_at, created_at"

private fun ResultSet.toAgentRun(): io.legado.model.DevHubAgentRun = io.legado.model.DevHubAgentRun(
    id = getString("id"),
    agentId = getString("agent_id"),
    taskId = getString("task_id"),
    goal = getString("goal") ?: "",
    summary = getString("summary") ?: "",
    files = decodeList(getString("files_json")),
    commit = getString("commit_ref"),
    tests = decodeList(getString("tests_json")),
    deliverables = decodeList(getString("deliverables_json")),
    incomplete = decodeList(getString("incomplete_json")),
    risks = decodeList(getString("risks_json")),
    confidence = getString("confidence") ?: "B",
    startedAt = getLong("started_at"),
    endedAt = getLong("ended_at"),
    createdAt = getLong("created_at"),
)

fun insertAgentRun(db: Connection, run: io.legado.model.DevHubAgentRun) {
    db.prepareStatement(
        "insert into devhub_agent_run($AGENT_RUN_COLUMNS) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).use { st ->
        st.setString(1, run.id)
        st.setString(2, DevHubDao.DEFAULT_PROJECT_ID)
        st.setString(3, run.agentId)
        st.setString(4, run.taskId)
        st.setString(5, run.goal)
        st.setString(6, run.summary)
        st.setString(7, encodeList(run.files))
        st.setString(8, run.commit)
        st.setString(9, encodeList(run.tests))
        st.setString(10, encodeList(run.deliverables))
        st.setString(11, encodeList(run.incomplete))
        st.setString(12, encodeList(run.risks))
        st.setString(13, run.confidence)
        st.setLong(14, run.startedAt)
        st.setLong(15, run.endedAt)
        st.setLong(16, run.createdAt)
        st.executeUpdate()
    }
}

fun listAgentRuns(db: Connection, limit: Int): List<io.legado.model.DevHubAgentRun> =
    db.prepareStatement("select $AGENT_RUN_COLUMNS from devhub_agent_run order by ended_at desc, created_at desc limit ?").use { st ->
        st.setInt(1, limit)
        st.executeQuery().use { rs ->
            buildList { while (rs.next()) add(rs.toAgentRun()) }
        }
    }

fun countAgentRuns(db: Connection): Int =
    db.createStatement().use { st ->
        st.executeQuery("select count(*) from devhub_agent_run").use { rs -> if (rs.next()) rs.getInt(1) else 0 }
    }

/** Agent 上报一条执行记录时，把仍处于 TODO/PAUSED/BLOCKED 的任务推进到 DOING；不动 DONE。 */
fun markTaskExecuting(db: Connection, taskId: String, now: Long): Boolean =
    db.prepareStatement(
        "update devhub_task set exec_state = 'DOING', updated_at = ? where id = ? and deleted_at is null and exec_state in ('TODO','PAUSED','BLOCKED')",
    ).use { st ->
        st.setLong(1, now)
        st.setString(2, taskId)
        st.executeUpdate() > 0
    }

fun taskExecState(db: Connection, taskId: String): String? =
    db.prepareStatement("select exec_state from devhub_task where id = ? and deleted_at is null").use { st ->
        st.setString(1, taskId)
        st.executeQuery().use { rs -> if (rs.next()) rs.getString("exec_state") else null }
    }
