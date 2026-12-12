package io.legado.data

import io.legado.data.devhub.DevHubDao
import io.legado.data.devhub.countAgentRuns
import io.legado.data.devhub.insertAgentRun
import io.legado.data.devhub.listAgentRuns
import io.legado.data.devhub.markTaskExecuting
import io.legado.data.devhub.taskExecState
import io.legado.devhub.GitProbe
import io.legado.devhub.JUnitReportParser
import io.legado.model.*
import io.legado.model.DevHubTask
import io.legado.model.DevHubTaskList
import io.legado.model.DevHubExport
import io.legado.model.DevHubImportReceipt
import io.legado.model.DevHubImportRequest
import io.legado.model.DevHubImportManifestReceipt
import io.legado.model.DevHubImportManifestRequest
import io.legado.model.DevHubManifestItem
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import io.legado.model.DevHubTaskWriteRequest
import java.util.UUID

/** D5 导出/导入涉及的表（父表在前）。 */
private object D5Tables {
    const val HIST_TASK_ID = "task-hist-import"
    val EXPORT_TABLES = listOf(
        "devhub_project", "devhub_phase", "devhub_workstream", "devhub_task",
        "devhub_deliverable", "devhub_evidence", "devhub_risk", "devhub_decision",
        "devhub_snapshot", "devhub_attachment", "devhub_task_dependency",
        "devhub_agent_run", "devhub_event",
    )
}

/**
 * DevHub 领域服务：事务边界、事件写入、入参校验都在这里，HTTP 层只做解析与回包。
 *
 * 与既有仓储的口径一致：读走 `connect{}`（只读连接池），写走 `write{}`（全局唯一写连接）。
 * **一次业务动作只开一层 `write{}`**——里面再调 `write{}` 会把内层 autoCommit 复位，
 * 外层提交必炸（见 `Database.write` 注释）。
 */
class DevHubRepository(
    private val db: Database,
    /** 探测根目录（Git / 测试报告都在它下面找）；生产不传 = 进程工作目录。 */
    private val probeRoot: java.nio.file.Path? = null,
) {

    companion object {
        val PRIORITIES = setOf("P0", "P1", "P2", "P3")
        val OWNER_KINDS = setOf("HUMAN", "AGENT")
        val EXEC_STATES = setOf("TODO", "DOING", "PAUSED", "BLOCKED", "DONE")
        val DELIVERABLE_STATES = setOf("NONE", "PARTIAL", "DONE")
        val QUALITY_STATES = setOf("UNTESTED", "TESTED", "VERIFIED")
        val DELIVERABLE_KINDS = setOf("DOC", "CODE", "BUILD", "DATA", "REPORT", "OTHER")
        val EVIDENCE_KINDS = setOf("COMMAND", "FILE", "URL", "SCREENSHOT", "REPORT")
        val EVIDENCE_STRENGTHS = setOf("A", "B", "C", "D")
        val RISK_SEVERITIES = setOf("LOW", "MEDIUM", "HIGH", "CRITICAL")
        val RISK_STATUSES = setOf("OPEN", "MITIGATED", "CLOSED", "ACCEPTED")
        val DECISION_STATUSES = setOf("PROPOSED", "ACCEPTED", "REJECTED", "SUPERSEDED")
        val DELIVERABLE_STATUSES = setOf("PLANNED", "IN_PROGRESS", "DONE", "CANCELLED")
    }

    private val root: java.nio.file.Path
        get() = probeRoot ?: java.nio.file.Paths.get("").toAbsolutePath()

    /** 健康探针：库版本 + 任务数 + 库路径。**不**暴露任何用户内容。 */
    fun health(): DevHubHealth = db.connect { connection ->
        DevHubHealth(
            schemaVersion = SchemaVersion.current(connection),
            devhubVersion = SchemaVersion.TARGET,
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

    // ==================== D3：核心管理功能 ====================

    private fun now(): Long = System.currentTimeMillis()

    private fun requireText(value: String, field: String, max: Int = 200): String {
        val trimmed = value.trim()
        require(trimmed.isNotEmpty()) { "$field 不能为空" }
        require(trimmed.length <= max) { "$field 不能超过 $max 字" }
        return trimmed
    }

    fun phases(): List<DevHubPhase> = db.connect { DevHubDao.listPhases(it) }

    fun createPhase(request: DevHubPhaseWriteRequest): DevHubPhase {
        val name = requireText(request.name, "阶段名")
        val now = now()
        val phase = DevHubPhase(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            name = name,
            seq = request.seq,
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            DevHubDao.insertPhase(connection, phase)
            DevHubDao.insertEvent(connection, phase.projectId, "phase", phase.id, "created", "human", now)
        }
        return phase
    }

    fun workstreams(phaseId: String?): List<DevHubWorkstream> = db.connect { DevHubDao.listWorkstreams(it, phaseId) }

    fun createWorkstream(request: DevHubWorkstreamWriteRequest): DevHubWorkstream {
        val name = requireText(request.name, "流水线名")
        val now = now()
        val ws = DevHubWorkstream(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            phaseId = request.phaseId?.takeIf { it.isNotBlank() },
            name = name,
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            DevHubDao.insertWorkstream(connection, ws)
            DevHubDao.insertEvent(connection, ws.projectId, "workstream", ws.id, "created", "human", now)
        }
        return ws
    }

    fun deliverables(taskId: String?): List<DevHubDeliverable> = db.connect { DevHubDao.listDeliverables(it, taskId) }

    fun createDeliverable(request: DevHubDeliverableWriteRequest): DevHubDeliverable {
        val kind = requireText(request.kind, "成果类型", 40).uppercase()
        require(kind in DELIVERABLE_KINDS) { "成果类型只能是 ${DELIVERABLE_KINDS.joinToString("/")}" }
        val now = now()
        val item = DevHubDeliverable(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            taskId = requireText(request.taskId, "taskId"),
            kind = kind,
            path = request.path.trim(),
            description = request.description.trim(),
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            requireNotNull(DevHubDao.findTask(connection, item.taskId)) { "任务不存在或已删除：${item.taskId}" }
            DevHubDao.insertDeliverable(connection, item)
            DevHubDao.insertEvent(connection, item.projectId, "deliverable", item.id, "created", "human", now)
        }
        return item
    }

    fun setDeliverableStatus(id: String, status: String): Boolean {
        val next = requireText(status, "status", 40).uppercase()
        require(next in DELIVERABLE_STATUSES) { "成果状态只能是 ${DELIVERABLE_STATUSES.joinToString("/")}" }
        val now = now()
        return db.write { connection ->
            val ok = DevHubDao.setDeliverableStatus(connection, id, next, now)
            if (ok) DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "deliverable", id, "status:$next", "human", now)
            ok
        }
    }

    fun evidence(taskId: String?): List<DevHubEvidence> = db.connect { DevHubDao.listEvidence(it, taskId) }

    fun createEvidence(request: DevHubEvidenceWriteRequest): DevHubEvidence {
        val kind = requireText(request.kind, "证据类型", 40).uppercase()
        require(kind in EVIDENCE_KINDS) { "证据类型只能是 ${EVIDENCE_KINDS.joinToString("/")}" }
        val strength = requireText(request.strength, "证据强度", 4).uppercase()
        require(strength in EVIDENCE_STRENGTHS) { "证据强度只能是 ${EVIDENCE_STRENGTHS.joinToString("/")}" }
        val now = now()
        val item = DevHubEvidence(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            taskId = requireText(request.taskId, "taskId"),
            kind = kind,
            strength = strength,
            summary = requireText(request.summary, "证据摘要", 500),
            sourcePath = request.sourcePath.trim(),
            sourceCommand = request.sourceCommand.trim(),
            sourceUrl = request.sourceUrl.trim(),
            capturedAt = now,
            createdAt = now,
        )
        db.write { connection ->
            requireNotNull(DevHubDao.findTask(connection, item.taskId)) { "任务不存在或已删除：${item.taskId}" }
            DevHubDao.insertEvidence(connection, item)
            DevHubDao.insertEvent(connection, item.projectId, "evidence", item.id, "captured", "human", now)
        }
        return item
    }

    fun risks(status: String?): List<DevHubRisk> = db.connect { DevHubDao.listRisks(it, status) }

    fun createRisk(request: DevHubRiskWriteRequest): DevHubRisk {
        val title = requireText(request.title, "风险标题")
        val severity = requireText(request.severity, "严重度", 16).uppercase()
        require(severity in RISK_SEVERITIES) { "严重度只能是 ${RISK_SEVERITIES.joinToString("/")}" }
        val now = now()
        val item = DevHubRisk(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            title = title,
            severity = severity,
            detail = request.detail.trim(),
            mitigation = request.mitigation.trim(),
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            DevHubDao.insertRisk(connection, item)
            DevHubDao.insertEvent(connection, item.projectId, "risk", item.id, "raised", "human", now)
        }
        return item
    }

    fun setRiskStatus(id: String, status: String): Boolean {
        val next = requireText(status, "status", 16).uppercase()
        require(next in RISK_STATUSES) { "风险状态只能是 ${RISK_STATUSES.joinToString("/")}" }
        val now = now()
        return db.write { connection ->
            val ok = DevHubDao.setRiskStatus(connection, id, next, now)
            if (ok) DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "risk", id, "status:$next", "human", now)
            ok
        }
    }

    fun decisions(status: String?): List<DevHubDecision> = db.connect { DevHubDao.listDecisions(it, status) }

    fun createDecision(request: DevHubDecisionWriteRequest): DevHubDecision {
        val title = requireText(request.title, "决策标题")
        val now = now()
        val item = DevHubDecision(
            id = UUID.randomUUID().toString(),
            projectId = DevHubDao.DEFAULT_PROJECT_ID,
            title = title,
            rationale = request.rationale.trim(),
            alternatives = request.alternatives.trim(),
            createdAt = now,
            updatedAt = now,
        )
        db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            DevHubDao.insertDecision(connection, item)
            DevHubDao.insertEvent(connection, item.projectId, "decision", item.id, "proposed", "human", now)
        }
        return item
    }

    fun setDecisionStatus(id: String, status: String): Boolean {
        val next = requireText(status, "status", 16).uppercase()
        require(next in DECISION_STATUSES) { "决策状态只能是 ${DECISION_STATUSES.joinToString("/")}" }
        val now = now()
        return db.write { connection ->
            val ok = DevHubDao.setDecisionStatus(connection, id, next, now)
            if (ok) DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "decision", id, "status:$next", "human", now)
            ok
        }
    }

    /** 就地改任务三轴：校验各轴取值；`blockedReason` 只有 BLOCKED 时保留。返回更新后的任务，null = 不存在。 */
    fun updateTaskState(id: String, request: DevHubTaskStateRequest): DevHubTask? {
        request.execState?.let { require(it in EXEC_STATES) { "execState 只能是 ${EXEC_STATES.joinToString("/")}" } }
        request.deliverableState?.let { require(it in DELIVERABLE_STATES) { "deliverableState 只能是 ${DELIVERABLE_STATES.joinToString("/")}" } }
        request.qualityState?.let { require(it in QUALITY_STATES) { "qualityState 只能是 ${QUALITY_STATES.joinToString("/")}" } }
        val now = now()
        return db.write { connection ->
            val ok = DevHubDao.updateTaskState(
                connection, id, request.execState, request.deliverableState,
                request.qualityState, request.blockedReason, now,
            )
            if (!ok) return@write null
            DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "task", id, "state", "human", now)
            DevHubDao.findTask(connection, id)
        }
    }

    fun events(after: Long?, limit: Int): DevHubEventList = db.connect { connection ->
        DevHubEventList(
            events = DevHubDao.listEvents(connection, after, limit.coerceIn(1, 500)),
            total = DevHubDao.countEvents(connection),
        )
    }

    fun dependencies(taskId: String): DevHubDependencyList =
        db.connect { DevHubDependencyList(DevHubDao.listDependencies(it, taskId)) }

    fun addDependency(taskId: String, request: DevHubDependencyRequest): Boolean {
        val dependsOn = requireText(request.dependsOnTaskId, "dependsOnTaskId")
        val now = now()
        return db.write { connection ->
            requireNotNull(DevHubDao.findTask(connection, taskId)) { "任务不存在或已删除：$taskId" }
            requireNotNull(DevHubDao.findTask(connection, dependsOn)) { "依赖任务不存在或已删除：$dependsOn" }
            require(taskId != dependsOn) { "任务不能依赖自己" }
            DevHubDao.insertDependency(connection, taskId, dependsOn, request.kind, now)
            DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "task", taskId, "dependency:add", "human", now)
            true
        }
    }

    fun search(query: String): DevHubSearchResult {
        val q = query.trim()
        require(q.isNotEmpty()) { "搜索词不能为空" }
        return db.connect { DevHubSearchResult(q, DevHubDao.search(it, q, 50)) }
    }

    fun intentCounts(): Map<String, Int> = db.connect { connection ->
        mapOf(
            "tasks" to DevHubDao.countTasks(connection),
            "events" to DevHubDao.countEvents(connection),
            "deliverables" to DevHubDao.countDeliverables(connection),
        )
    }

// ==================== D4：Agent 执行与看板同步状态 ====================

    /**
     * 接收 Agent 自报的一条执行记录。
     *
     * 可信度恒 B：这是「执行方自述」，不是「验收方证据」；所以只把任务从 TODO/PAUSED/BLOCKED
     * 推进到 DOING，绝不自动置 DONE、绝不写 quality_state/已验证。
     * `commit` 缺省时回执 `已执行，未验收`，把「没提交」这件事显式化给看板。
     */
    fun recordAgentRun(request: DevHubAgentRunWriteRequest): DevHubAgentRunReceipt {
        val agentId = request.agentId.trim()
        require(agentId.isNotEmpty()) { "agentId 不能为空" }
        require(agentId.length <= 100) { "agentId 不能超过 100 字" }
        require(request.goal.length <= 500) { "goal 不能超过 500 字" }
        require(request.summary.length <= 4000) { "summary 不能超过 4000 字" }
        val taskId = request.taskId?.trim()?.takeIf { it.isNotEmpty() }
        val now = System.currentTimeMillis()
        val startedAt = request.startedAt.takeIf { it > 0 } ?: now
        val endedAt = request.endedAt.takeIf { it > 0 } ?: now
        require(endedAt >= startedAt) { "endedAt 不能早于 startedAt" }

        val run = DevHubAgentRun(
            id = UUID.randomUUID().toString(),
            agentId = agentId,
            taskId = taskId,
            goal = request.goal,
            summary = request.summary,
            files = request.files.filter { it.isNotBlank() }.take(500),
            commit = request.commit?.trim()?.takeIf { it.isNotEmpty() },
            tests = request.tests.filter { it.isNotBlank() }.take(200),
            deliverables = request.deliverables.filter { it.isNotBlank() }.take(200),
            incomplete = request.incomplete.filter { it.isNotBlank() }.take(200),
            risks = request.risks.filter { it.isNotBlank() }.take(200),
            confidence = "B",
            startedAt = startedAt,
            endedAt = endedAt,
            createdAt = now,
        )

        val taskState = db.write { connection ->
            if (taskId != null) {
                require(taskExecState(connection, taskId) != null) { "taskId 指向的任务不存在或已删除" }
            }
            insertAgentRun(connection, run)
            if (taskId != null) markTaskExecuting(connection, taskId, now)
            DevHubDao.insertEvent(
                db = connection,
                projectId = DevHubDao.DEFAULT_PROJECT_ID,
                entityType = "AGENT_RUN",
                entityId = run.id,
                kind = "AGENT_RUN_RECORDED",
                actor = agentId,
                now = now,
            )
            taskId?.let { taskExecState(connection, it) }
        }

        return DevHubAgentRunReceipt(
            run = run,
            verificationState = if (run.commit == null) "已执行，未验收" else "已执行，附提交",
            taskState = taskState,
        )
    }

    fun agentRuns(limit: Int = 50): DevHubAgentRunList = db.connect { connection ->
        DevHubAgentRunList(
            runs = listAgentRuns(connection, limit.coerceIn(1, 200)),
            total = countAgentRuns(connection),
        )
    }

    /** 各源同步状态：一个源失败只把那个源标成 unavailable，其余照常。 */
    fun syncStatus(now: Long = System.currentTimeMillis()): DevHubSyncStatus {
        val git = GitProbe.probe(root, now)
        val tests = JUnitReportParser.parse(root, now)
        val agents = agentRuns(1)
        return DevHubSyncStatus(
            sources = listOf(
                DevHubSourceStatus(
                    source = "GIT",
                    state = if (!git.available) "unavailable" else "ok",
                    lastAt = null,
                    error = git.error,
                ),
                DevHubSourceStatus(
                    source = "TESTS",
                    state = when {
                        !tests.available -> "unavailable"
                        tests.stale -> "stale"
                        else -> "ok"
                    },
                    lastAt = tests.lastRunAt,
                    error = tests.error,
                ),
                DevHubSourceStatus(
                    source = "AGENT_RUN",
                    state = if (agents.total > 0) "ok" else "unavailable",
                    lastAt = agents.runs.firstOrNull()?.endedAt,
                    error = if (agents.total == 0) "Agent 尚未上报执行记录" else null,
                ),
            ),
            at = now,
        )
    }

    /** 自动化面板一次拉齐：Git、测试、最近 Agent 记录、源状态。 */
    fun automation(now: Long = System.currentTimeMillis()): DevHubAutomation {
        val git = GitProbe.probe(root, now)
        val tests = JUnitReportParser.parse(root, now)
        val agents = agentRuns(20)
        return DevHubAutomation(
            git = git,
            tests = tests,
            agentRuns = agents,
            sync = syncStatus(now),
            at = now,
        )
    }
    // ==================== D5：历史导入 / 导出恢复 ====================

    /** 导出全部 devhub_* 行；`schemaVersion` 取库当前版本，导入时据此拒绝跨版本猜。 */
    fun exportData(now: Long = System.currentTimeMillis()): DevHubExport = db.connect { connection ->
        val tables = D5Tables.EXPORT_TABLES.associateWith { table ->
            connection.createStatement().use { st ->
                st.executeQuery("select * from $table").use { rs ->
                    val meta = rs.metaData
                    val columns = (1..meta.columnCount).map { meta.getColumnLabel(it) }
                    buildList {
                        while (rs.next()) {
                            add(JsonObject(columns.associateWith { col -> rs.jsonValue(col) }))
                        }
                    }
                }
            }
        }
        DevHubExport(schemaVersion = SchemaVersion.current(connection), exportedAt = now, tables = tables)
    }

    /** 导入：版本必须与当前库一致；整批替换，失败由 `Database.write` 回滚。 */
    fun importData(request: DevHubImportRequest): DevHubImportReceipt = db.write { connection ->
        val current = SchemaVersion.current(connection)
        require(request.schemaVersion == current) {
            "导出文件 schemaVersion=${request.schemaVersion} 与当前库 $current 不一致，拒绝跨版本导入"
        }
        D5Tables.EXPORT_TABLES.asReversed().forEach { table ->
            connection.createStatement().use { it.executeUpdate("delete from $table") }
        }
        val counts = LinkedHashMap<String, Int>()
        for (table in D5Tables.EXPORT_TABLES) {
            val rows = request.tables[table].orEmpty()
            if (rows.isEmpty()) {
                counts[table] = 0
                continue
            }
            val columns = rows.first().keys.toList()
            require(rows.all { it.keys.size == columns.size }) { "表 $table 的行列数不一致" }
            val sql = "insert into $table (${columns.joinToString(",")}) values (${columns.joinToString(",") { "?" }})"
            connection.prepareStatement(sql).use { st ->
                for (row in rows) {
                    columns.forEachIndexed { index, column -> bindJson(st, index + 1, row[column]) }
                    st.addBatch()
                }
                st.executeBatch()
            }
            counts[table] = rows.size
        }
        DevHubImportReceipt(imported = counts)
    }

    /**
     * 历史成果导入：只接受人工确认过的 manifest；一律写成「待核验」，**绝不写「已验证」**。
     * 同路径重复导入直接跳过（sha256 不参与去重，路径就是身份）。
     */
    fun importManifest(request: DevHubImportManifestRequest): DevHubImportManifestReceipt {
        val now = now()
        val items = request.items
        require(items.isNotEmpty()) { "manifest 为空，无可导入内容" }
        items.forEach { item ->
            val path = item.path.trim()
            require(path.isNotEmpty()) { "manifest 条目 path 不能为空" }
            require(!path.startsWith("/") && !path.contains("..")) { "manifest 条目路径必须是仓库相对路径：$path" }
            require(item.kind.uppercase() in DELIVERABLE_KINDS) { "manifest 条目 kind 只能是 ${DELIVERABLE_KINDS.joinToString("/")}：$path" }
        }
        return db.write { connection ->
            DevHubDao.ensureProject(connection, now)
            val histTask = DevHubDao.findTask(connection, D5Tables.HIST_TASK_ID) ?: DevHubTask(
                id = D5Tables.HIST_TASK_ID,
                projectId = DevHubDao.DEFAULT_PROJECT_ID,
                phaseId = null,
                workstreamId = null,
                title = "历史成果（自动导入，待核验）",
                detail = "由 product/scripts/devhub-scan.mjs 生成的 manifest 导入；每条成果的核验状态一律为待核验。",
                priority = "P2",
                ownerKind = "HUMAN",
                ownerRef = "devhub-scan",
                createdAt = now,
                updatedAt = now,
            ).also {
                DevHubDao.insertTask(connection, it)
                DevHubDao.insertEvent(connection, it.projectId, "task", it.id, "created", "devhub-scan", now)
            }
            val seen = connection.createStatement().use { st ->
                st.executeQuery("select source_path from devhub_evidence where task_id = '${D5Tables.HIST_TASK_ID}'").use { rs ->
                    buildSet { while (rs.next()) add(rs.getString(1)) }
                }
            }.toMutableSet()
            var created = 0
            var skipped = 0
            for (item in items) {
                val path = item.path.trim()
                if (!seen.add(path)) {
                    skipped++
                    continue
                }
                val id = UUID.randomUUID().toString()
                val deliverable = DevHubDeliverable(
                    id = id,
                    projectId = DevHubDao.DEFAULT_PROJECT_ID,
                    taskId = D5Tables.HIST_TASK_ID,
                    kind = item.kind.uppercase(),
                    status = "PLANNED",
                    path = path,
                    description = "历史成果（待核验）：${item.specialty} · ${item.lastDate ?: "时间未知"} · sha256=${item.sha256.take(12)}",
                    createdAt = now,
                    updatedAt = now,
                )
                DevHubDao.insertDeliverable(connection, deliverable)
                DevHubDao.insertEvidence(
                    connection,
                    DevHubEvidence(
                        id = UUID.randomUUID().toString(),
                        projectId = DevHubDao.DEFAULT_PROJECT_ID,
                        taskId = D5Tables.HIST_TASK_ID,
                        kind = "FILE",
                        strength = "C",
                        summary = "历史文档：${path.substringAfterLast('/')}（导入时未复核，核验列默认空）",
                        sourcePath = path,
                        sourceCommand = item.lastCommit?.let { "git show $it" } ?: "",
                        sourceUrl = "",
                        capturedAt = now,
                        createdAt = now,
                    ),
                )
                created++
            }
            DevHubDao.insertEvent(connection, DevHubDao.DEFAULT_PROJECT_ID, "task", D5Tables.HIST_TASK_ID, "import:$created", "devhub-scan", now)
            DevHubImportManifestReceipt(created = created, skipped = skipped, taskId = D5Tables.HIST_TASK_ID)
        }
    }

    private fun java.sql.ResultSet.jsonValue(column: String): JsonElement = when (val value = getObject(column)) {
        null -> JsonNull
        is Long -> JsonPrimitive(value)
        is Int -> JsonPrimitive(value)
        is Short -> JsonPrimitive(value)
        is Double -> JsonPrimitive(value)
        is Float -> JsonPrimitive(value.toDouble())
        is Boolean -> JsonPrimitive(value)
        else -> JsonPrimitive(value.toString())
    }

    private fun bindJson(st: java.sql.PreparedStatement, index: Int, element: JsonElement?) {
        when {
            element == null || element is JsonNull -> st.setObject(index, null)
            element is JsonPrimitive && element.isString -> st.setString(index, element.content)
            element is JsonPrimitive -> {
                val text = element.content
                val asLong = text.toLongOrNull()
                val asDouble = text.toDoubleOrNull()
                when {
                    asLong != null -> st.setLong(index, asLong)
                    asDouble != null -> st.setDouble(index, asDouble)
                    else -> st.setString(index, text)
                }
            }
            else -> st.setString(index, element.toString())
        }
    }

}
