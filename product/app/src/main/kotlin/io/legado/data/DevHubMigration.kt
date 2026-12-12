package io.legado.data

import java.sql.Connection

/**
 * v4：DevHub（研发管理）独立域的 11 张实体表 + 1 张关系表。
 *
 * 设计见 `docs/research/研究-DevHub设计冻结-2026-12-13.md` §4。四条硬约束：
 * 1. **独立域**：表名一律 `devhub_` 前缀，不建外键到书架/书源/阅读任何表，删 DevHub 只影响本域。
 * 2. **只建表不回填**：D2 只保证形状存在；不改、不读任何既有表，老库升级是纯增量。
 * 3. **幂等**：`create table if not exists` + `create index if not exists`，重跑不炸。
 * 4. **不塞种子数据**：任务/阶段由用户或 Agent 经 API 写入；迁移里写「示例项目」会让
 *    每次升级都多一条没人要的行。
 *
 * 时间列一律 epoch ms（`integer`），id 一律 TEXT（UUID 或调用方给的稳定键），
 * 与库内既有表的口径一致；JSON 扩展列（`payload_json`）只做旁路，不参与检索。
 */
object DevHubMigration {

    /** 建出的表清单：测试据此核对「12 张一张不少」。 */
    internal val TABLES = listOf(
        "devhub_project",
        "devhub_phase",
        "devhub_workstream",
        "devhub_task",
        "devhub_deliverable",
        "devhub_evidence",
        "devhub_risk",
        "devhub_decision",
        "devhub_event",
        "devhub_snapshot",
        "devhub_attachment",
        "devhub_task_dependency",
    )

    private val CREATE_SQL = """
        create table if not exists devhub_project (
          id text primary key,
          name text not null,
          goal text not null default '',
          created_at integer not null,
          updated_at integer not null
        );
        create table if not exists devhub_phase (
          id text primary key,
          project_id text not null references devhub_project(id),
          name text not null,
          status text not null default 'PLANNED',
          seq integer not null default 0,
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_phase_project on devhub_phase(project_id, seq);
        create table if not exists devhub_workstream (
          id text primary key,
          project_id text not null references devhub_project(id),
          phase_id text references devhub_phase(id),
          name text not null,
          status text not null default 'ACTIVE',
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_workstream_project on devhub_workstream(project_id);
        create table if not exists devhub_task (
          id text primary key,
          project_id text not null references devhub_project(id),
          phase_id text references devhub_phase(id),
          workstream_id text references devhub_workstream(id),
          title text not null,
          detail text not null default '',
          priority text not null default 'P2',
          owner_kind text not null default 'HUMAN',
          owner_ref text not null default '',
          exec_state text not null default 'TODO',
          deliverable_state text not null default 'NONE',
          quality_state text not null default 'UNTESTED',
          blocked_reason text,
          deleted_at integer,
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_task_project on devhub_task(project_id, deleted_at);
        create index if not exists idx_devhub_task_phase on devhub_task(phase_id);
        create index if not exists idx_devhub_task_workstream on devhub_task(workstream_id);
        create index if not exists idx_devhub_task_exec on devhub_task(exec_state, deleted_at);
        create table if not exists devhub_deliverable (
          id text primary key,
          project_id text not null references devhub_project(id),
          task_id text not null references devhub_task(id),
          kind text not null,
          status text not null default 'PLANNED',
          path text not null default '',
          description text not null default '',
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_deliverable_task on devhub_deliverable(task_id);
        create table if not exists devhub_evidence (
          id text primary key,
          project_id text not null references devhub_project(id),
          task_id text not null references devhub_task(id),
          kind text not null,
          strength text not null default 'C',
          summary text not null,
          source_path text not null default '',
          source_command text not null default '',
          source_url text not null default '',
          captured_at integer,
          created_at integer not null
        );
        create index if not exists idx_devhub_evidence_task on devhub_evidence(task_id);
        create table if not exists devhub_risk (
          id text primary key,
          project_id text not null references devhub_project(id),
          title text not null,
          severity text not null default 'MEDIUM',
          status text not null default 'OPEN',
          detail text not null default '',
          mitigation text not null default '',
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_risk_project on devhub_risk(project_id, status);
        create table if not exists devhub_decision (
          id text primary key,
          project_id text not null references devhub_project(id),
          title text not null,
          rationale text not null default '',
          alternatives text not null default '',
          status text not null default 'PROPOSED',
          decided_at integer,
          created_at integer not null,
          updated_at integer not null
        );
        create index if not exists idx_devhub_decision_project on devhub_decision(project_id, status);
        create table if not exists devhub_event (
          id text primary key,
          project_id text not null references devhub_project(id),
          entity_type text not null,
          entity_id text not null,
          kind text not null,
          actor text not null default 'human',
          payload_json text not null default '{}',
          created_at integer not null
        );
        create index if not exists idx_devhub_event_project on devhub_event(project_id, created_at);
        create index if not exists idx_devhub_event_entity on devhub_event(entity_type, entity_id);
        create table if not exists devhub_snapshot (
          id text primary key,
          project_id text not null references devhub_project(id),
          captured_at integer not null,
          payload_json text not null default '{}',
          created_at integer not null
        );
        create index if not exists idx_devhub_snapshot_project on devhub_snapshot(project_id, captured_at);
        create table if not exists devhub_attachment (
          id text primary key,
          project_id text not null references devhub_project(id),
          entity_type text not null,
          entity_id text not null,
          file_name text not null,
          mime text not null default 'application/octet-stream',
          size_bytes integer not null default 0,
          rel_path text not null,
          sha256 text not null default '',
          created_at integer not null
        );
        create index if not exists idx_devhub_attachment_entity on devhub_attachment(entity_type, entity_id);
        create table if not exists devhub_task_dependency (
          task_id text not null references devhub_task(id),
          depends_on_task_id text not null references devhub_task(id),
          kind text not null default 'BLOCKS',
          created_at integer not null,
          primary key (task_id, depends_on_task_id)
        );
        create index if not exists idx_devhub_dependency_target on devhub_task_dependency(depends_on_task_id);
    """.trimIndent()

    /** v3 → v4 迁移体：只建表。必须在写事务内调用（`SchemaVersion.migrate` 的约定）。 */
    fun createAll(db: Connection) {
        // 与 `Schema.createTables` 同口径：整段多语句一次交给驱动执行（本项目 sqlite 驱动支持）。
        db.createStatement().use { it.executeUpdate(CREATE_SQL) }
    }
}
