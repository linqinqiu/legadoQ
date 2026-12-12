package io.legado.data

import java.sql.Connection

/**
 * v5：DevHub 的 Agent 执行记录表（D4 自动接入）。
 *
 * 为什么要独立一张表：D3 的 12 张表是「人管理的研发对象」，这条是「Agent 自报的执行事实」，
 * 可信度一律 B、只追加不修订，天然是流水而不是资产；混进 `devhub_task` 会让人误以为
 * 任务状态被自动改了。
 *
 * 只建表不回填：老库升 v5 是纯增量；Agent 不上报时表为空，界面对应区块显式「未接入」。
 */
object AgentRunMigration {

    internal val TABLES = listOf("devhub_agent_run")

    private val CREATE_SQL = """
        create table if not exists devhub_agent_run (
          id text primary key,
          project_id text not null references devhub_project(id),
          agent_id text not null,
          task_id text,
          goal text not null default '',
          summary text not null default '',
          files_json text not null default '[]',
          commit_ref text,
          tests_json text not null default '[]',
          deliverables_json text not null default '[]',
          incomplete_json text not null default '[]',
          risks_json text not null default '[]',
          confidence text not null default 'B',
          started_at integer not null,
          ended_at integer not null,
          created_at integer not null
        );
        create index if not exists idx_devhub_agent_run_task on devhub_agent_run(task_id, ended_at);
        create index if not exists idx_devhub_agent_run_started on devhub_agent_run(started_at);
    """.trimIndent()

    fun createAll(db: Connection) {
        db.createStatement().use { it.executeUpdate(CREATE_SQL) }
    }
}
