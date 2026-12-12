import React, { useCallback, useEffect, useState } from 'react'
import { devhub, type DevHubHealth, type DevHubTask } from '../../lib/api'
import './devhub.css'

/**
 * 「研发看板」：只给开发者/Agent 用的低频页面，深链 `#devhub` 进入，不占顶栏。
 *
 * D2 只接最小面：`GET /api/devhub/health` + `GET/POST /api/devhub/tasks`。
 * 其余 tab（阶段/流水线/交付物/证据/风险/决策）按任务书 D3/D4 分批接线 ——
 * 现在先如实显示「未接入」，不做假控件（仓库纪律：说谎控件比没有更糟）。
 *
 * 这一页不碰阅读器任何状态：不 import ReaderScreen、不读 localStorage 的阅读设置，
 * 所以即使后端 DevHub 表没建成，进入/退出它也影响不到阅读主链路。
 */
const TABS = [
  { key: 'overview', label: '总览' },
  { key: 'phases', label: '阶段' },
  { key: 'workstreams', label: '流水线' },
  { key: 'tasks', label: '任务' },
  { key: 'deliverables', label: '交付物' },
  { key: 'evidence', label: '证据' },
  { key: 'risks', label: '风险' },
  { key: 'decisions', label: '决策' },
] as const

type TabKey = (typeof TABS)[number]['key']

const EXEC_LABEL: Record<string, string> = {
  TODO: '待开始',
  DOING: '进行中',
  PAUSED: '暂停',
  BLOCKED: '阻塞',
  DONE: '完成',
}

export function DevHubPage() {
  const [tab, setTab] = useState<TabKey>('overview')
  const [health, setHealth] = useState<DevHubHealth | null>(null)
  const [tasks, setTasks] = useState<DevHubTask[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState('P2')
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    const [healthResult, tasksResult] = await Promise.allSettled([devhub.health(), devhub.tasks()])
    if (healthResult.status === 'fulfilled') setHealth(healthResult.value)
    else setError(healthResult.reason instanceof Error ? healthResult.reason.message : '健康检查失败')
    if (tasksResult.status === 'fulfilled') setTasks(tasksResult.value.tasks)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function createTask(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed || creating) return
    setCreating(true)
    try {
      const task = await devhub.createTask({ title: trimmed, priority })
      setTasks(current => [task, ...current])
      setTitle('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '新建任务失败')
    } finally {
      setCreating(false)
    }
  }

  return (
    <main className="devhub-page">
      <header className="devhub-head">
        <div>
          <h1>研发看板</h1>
          <p className="devhub-sub">LegadoQ 研发管理域（DevHub）。这一页只服务开发与 Agent 协作，不参与阅读。</p>
        </div>
        <button type="button" className="devhub-refresh" onClick={() => { setLoading(true); void load() }}>
          刷新
        </button>
      </header>

      <nav className="devhub-tabs" aria-label="研发看板分区">
        {TABS.map(item => (
          <button
            key={item.key}
            type="button"
            className={tab === item.key ? 'devhub-tab active' : 'devhub-tab'}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {error && <p className="devhub-error" role="alert">{error}</p>}

      {tab === 'overview' && (
        <section className="devhub-cards">
          <article className="devhub-card">
            <h2>服务</h2>
            {loading ? <p>读取中…</p> : health ? <p className="devhub-ok">已连接</p> : <p className="devhub-bad">未连接</p>}
            {health && (
              <dl className="devhub-kv">
                <div><dt>库版本</dt><dd>v{health.schemaVersion}</dd></div>
                <div><dt>DevHub 形状</dt><dd>v{health.devhubVersion}</dd></div>
                <div><dt>任务数</dt><dd>{health.tasks}</dd></div>
              </dl>
            )}
          </article>
          <article className="devhub-card">
            <h2>库文件</h2>
            <p className="devhub-path">{health?.dbPath ?? '（读不到）'}</p>
            <p className="devhub-hint">DevHub 与阅读库同文件不同表（`devhub_*` 前缀），删 DevHub 不影响书架与阅读数据。</p>
          </article>
        </section>
      )}

      {tab === 'tasks' && (
        <section className="devhub-tasks">
          <form className="devhub-create" onSubmit={createTask}>
            <input
              value={title}
              onChange={event => setTitle(event.target.value)}
              placeholder="新任务标题（必填）"
              maxLength={200}
              aria-label="新任务标题"
            />
            <select value={priority} onChange={event => setPriority(event.target.value)} aria-label="优先级">
              <option value="P0">P0</option>
              <option value="P1">P1</option>
              <option value="P2">P2</option>
              <option value="P3">P3</option>
            </select>
            <button type="submit" disabled={!title.trim() || creating}>{creating ? '创建中…' : '新建任务'}</button>
          </form>
          {tasks.length === 0 && !loading ? (
            <p className="devhub-empty">还没有任务。上面输入标题即可建第一条。</p>
          ) : (
            <ul className="devhub-task-list">
              {tasks.map(task => (
                <li key={task.id} className="devhub-task">
                  <div className="devhub-task-head">
                    <strong>{task.title}</strong>
                    <span className={`devhub-priority p-${task.priority}`}>{task.priority}</span>
                  </div>
                  <div className="devhub-task-meta">
                    <span>{EXEC_LABEL[task.execState] ?? task.execState}</span>
                    <span>{task.ownerKind === 'AGENT' ? `Agent ${task.ownerRef}` : '人'}</span>
                  </div>
                  {task.detail && <p className="devhub-task-detail">{task.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab !== 'overview' && tab !== 'tasks' && (
        <section className="devhub-placeholder">
          <h2>{TABS.find(item => item.key === tab)?.label}</h2>
          <p>这一块按任务书 D3/D4 接入，界面先留位、不做假控件。数据形状见设计冻结 §4。</p>
        </section>
      )}
    </main>
  )
}
