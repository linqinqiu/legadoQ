import React, { useCallback, useEffect, useState } from 'react'
import {
  devhub,
  type DevHubDecision,
  type DevHubDeliverable,
  type DevHubEvidence,
  type DevHubEvent,
  type DevHubHealth,
  type DevHubPhase,
  type DevHubRisk,
  type DevHubSearchHit,
  type DevHubAgentRun,
  type DevHubAutomation,
  type DevHubTask,
  type DevHubWorkstream,
} from '../../lib/api'
import './devhub.css'

/**
 * 「研发看板」：只给开发者/Agent 用的低频页面，深链 `#devhub` 进入，不占顶栏。
 *
 * D3 接核心管理面：阶段/流水线/任务/交付物/证据/风险/决策七类记录可建、可改状态、
 * 变更落 `devhub_event`；总览显示最近事件与全库搜索。
 * D4 接自动化面板：Git/测试报告/Agent 自报执行三块真数据 + 三源同步状态，20s 轮询（页面隐藏时暂停）。
 * 取不到的数据一律显式「未接入」，不拿假数字充数 —— 仓库纪律：说谎控件比没有更糟。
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
  { key: 'automation', label: '自动化' },
] as const

type TabKey = (typeof TABS)[number]['key']

const EXEC_LABEL: Record<string, string> = {
  TODO: '待开始',
  DOING: '进行中',
  PAUSED: '暂停',
  BLOCKED: '阻塞',
  DONE: '完成',
}

const DELIVERABLE_KINDS = ['DOC', 'CODE', 'BUILD', 'DATA', 'REPORT', 'OTHER']
const EVIDENCE_KINDS = ['COMMAND', 'FILE', 'URL', 'SCREENSHOT', 'REPORT']

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback
}


function formatAt(ms?: number | null): string {
  if (!ms) return '—'
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return '—'
  }
}

const SYNC_LABEL: Record<string, { text: string; className: string }> = {
  ok: { text: '已同步', className: 'devhub-sync-ok' },
  stale: { text: '可能过期', className: 'devhub-sync-stale' },
  unavailable: { text: '未接入', className: 'devhub-sync-off' },
}

function SyncBadge({ source, state, lastAt }: { source: string; state: string; lastAt?: number | null }) {
  const badge = SYNC_LABEL[state] ?? { text: state, className: 'devhub-sync-off' }
  return (
    <li className={`devhub-sync ${badge.className}`}>
      <strong>{source}</strong>
      <span>{badge.text}</span>
      <time>{formatAt(lastAt)}</time>
    </li>
  )
}

export function DevHubPage() {
  const [tab, setTab] = useState<TabKey>('overview')
  const [health, setHealth] = useState<DevHubHealth | null>(null)
  const [tasks, setTasks] = useState<DevHubTask[]>([])
  const [phases, setPhases] = useState<DevHubPhase[]>([])
  const [workstreams, setWorkstreams] = useState<DevHubWorkstream[]>([])
  const [deliverables, setDeliverables] = useState<DevHubDeliverable[]>([])
  const [evidence, setEvidence] = useState<DevHubEvidence[]>([])
  const [risks, setRisks] = useState<DevHubRisk[]>([])
  const [decisions, setDecisions] = useState<DevHubDecision[]>([])
  const [events, setEvents] = useState<DevHubEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<DevHubSearchHit[] | null>(null)
  const [automation, setAutomation] = useState<DevHubAutomation | null>(null)

  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState('P2')
  const [phaseName, setPhaseName] = useState('')
  const [wsName, setWsName] = useState('')
  const [wsPhase, setWsPhase] = useState('')
  const [delTask, setDelTask] = useState('')
  const [delKind, setDelKind] = useState('DOC')
  const [delPath, setDelPath] = useState('')
  const [evTask, setEvTask] = useState('')
  const [evKind, setEvKind] = useState('COMMAND')
  const [evSummary, setEvSummary] = useState('')
  const [riskTitle, setRiskTitle] = useState('')
  const [riskSeverity, setRiskSeverity] = useState('MEDIUM')
  const [decisionTitle, setDecisionTitle] = useState('')
  const [decisionRationale, setDecisionRationale] = useState('')

  const load = useCallback(async () => {
    setError(null)
    const results = await Promise.allSettled([
      devhub.health(),
      devhub.tasks(),
      devhub.phases(),
      devhub.workstreams(),
      devhub.deliverables(),
      devhub.evidence(),
      devhub.risks(),
      devhub.decisions(),
      devhub.events(undefined, 20),
      devhub.automation(),
    ])
    if (results[0].status === 'fulfilled') setHealth(results[0].value)
    else setError(message(results[0].reason, '健康检查失败'))
    if (results[1].status === 'fulfilled') setTasks(results[1].value.tasks)
    if (results[2].status === 'fulfilled') setPhases(results[2].value.phases)
    if (results[3].status === 'fulfilled') setWorkstreams(results[3].value.workstreams)
    if (results[4].status === 'fulfilled') setDeliverables(results[4].value.deliverables)
    if (results[5].status === 'fulfilled') setEvidence(results[5].value.evidence)
    if (results[6].status === 'fulfilled') setRisks(results[6].value.risks)
    if (results[7].status === 'fulfilled') setDecisions(results[7].value.decisions)
    if (results[8].status === 'fulfilled') setEvents(results[8].value.events)
    if (results[9].status === 'fulfilled') setAutomation(results[9].value)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function submit(event: React.FormEvent, run: () => Promise<void>) {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    try {
      await run()
    } catch (reason) {
      setError(message(reason, '写入失败'))
    } finally {
      setCreating(false)
    }
  }


  // 20s 轮询只刷自动化面板；页面隐藏时跳过（后台标签页不该一直打后端）。
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void devhub.automation().then(setAutomation).catch(() => undefined)
    }, 20_000)
    return () => clearInterval(timer)
  }, [])

  async function changeTaskState(task: DevHubTask, execState: string) {
    try {
      const updated = await devhub.updateTaskState(task.id, { execState })
      setTasks(current => current.map(item => (item.id === updated.id ? updated : item)))
    } catch (reason) {
      setError(message(reason, '改状态失败'))
    }
  }

  async function changeRiskStatus(risk: DevHubRisk, status: string) {
    try {
      await devhub.setRiskStatus(risk.id, status)
      setRisks(current => current.map(item => (item.id === risk.id ? { ...item, status } : item)))
    } catch (reason) {
      setError(message(reason, '改风险状态失败'))
    }
  }

  async function changeDecisionStatus(item: DevHubDecision, status: string) {
    try {
      await devhub.setDecisionStatus(item.id, status)
      setDecisions(current => current.map(row => (row.id === item.id ? { ...row, status } : row)))
    } catch (reason) {
      setError(message(reason, '改决策状态失败'))
    }
  }

  async function search(event: React.FormEvent) {
    event.preventDefault()
    const q = query.trim()
    if (!q) {
      setHits(null)
      return
    }
    try {
      const result = await devhub.search(q)
      setHits(result.hits)
    } catch (reason) {
      setError(message(reason, '搜索失败'))
    }
  }

  return (
    <main className="devhub-page">
      <header className="devhub-head">
        <div>
          <h1>研发看板</h1>
          <p className="devhub-sub">LegadoQ 研发管理域（DevHub）。这一页只服务开发与 Agent 协作，不参与阅读。</p>
        </div>
        <div className="devhub-head-actions">
          <form className="devhub-search" onSubmit={search} role="search">
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索任务/交付物/证据"
              aria-label="搜索研发记录"
            />
            <button type="submit">搜</button>
          </form>
          <button type="button" className="devhub-refresh" onClick={() => { setLoading(true); void load() }}>
            刷新
          </button>
        </div>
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
      {hits !== null && (
        <section className="devhub-search-result">
          <p>{hits.length === 0 ? '没有匹配的记录' : `命中 ${hits.length} 条`}</p>
          <ul>
            {hits.map(hit => (
              <li key={`${hit.entityType}:${hit.id}`}>
                <span className="devhub-tag">{hit.entityType}</span> {hit.title}
                {hit.state && <span className="devhub-muted"> · {hit.state}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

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
                <div><dt>事件数</dt><dd>{events.length}</dd></div>
              </dl>
            )}
          </article>
          <article className="devhub-card">
            <h2>最近事件</h2>
            {events.length === 0 ? (
              <p className="devhub-empty">还没有事件。任何写操作都会落一条。</p>
            ) : (
              <ul className="devhub-event-list">
                {events.slice(-10).reverse().map(event => (
                  <li key={event.id}>
                    <time>{new Date(event.createdAt).toLocaleString()}</time>
                    <span className="devhub-tag">{event.entityType}</span>
                    {event.kind}
                  </li>
                ))}
              </ul>
            )}
          </article>
        </section>
      )}

      {tab === 'phases' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            const created = await devhub.createPhase({ name: phaseName, seq: phases.length + 1 })
            setPhases(current => [...current, created])
            setPhaseName('')
          })}>
            <input value={phaseName} onChange={e => setPhaseName(e.target.value)} placeholder="阶段名（如 D1）" maxLength={200} aria-label="阶段名" />
            <button type="submit" disabled={!phaseName.trim() || creating}>新建阶段</button>
          </form>
          <ul className="devhub-list">
            {phases.map(phase => (
              <li key={phase.id}><strong>{phase.name}</strong> <span className="devhub-muted">seq {phase.seq} · {phase.status}</span></li>
            ))}
          </ul>
          {phases.length === 0 && !loading && <p className="devhub-empty">还没有阶段。</p>}
        </section>
      )}

      {tab === 'workstreams' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            const created = await devhub.createWorkstream({ name: wsName, phaseId: wsPhase || null })
            setWorkstreams(current => [...current, created])
            setWsName('')
          })}>
            <input value={wsName} onChange={e => setWsName(e.target.value)} placeholder="流水线名（如 D3 核心管理）" maxLength={200} aria-label="流水线名" />
            <select value={wsPhase} onChange={e => setWsPhase(e.target.value)} aria-label="所属阶段">
              <option value="">（不挂阶段）</option>
              {phases.map(phase => <option key={phase.id} value={phase.id}>{phase.name}</option>)}
            </select>
            <button type="submit" disabled={!wsName.trim() || creating}>新建流水线</button>
          </form>
          <ul className="devhub-list">
            {workstreams.map(ws => (
              <li key={ws.id}><strong>{ws.name}</strong> <span className="devhub-muted">{phases.find(p => p.id === ws.phaseId)?.name ?? '无阶段'} · {ws.status}</span></li>
            ))}
          </ul>
          {workstreams.length === 0 && !loading && <p className="devhub-empty">还没有流水线。</p>}
        </section>
      )}

      {tab === 'tasks' && (
        <section className="devhub-tasks">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            const created = await devhub.createTask({ title, priority })
            setTasks(current => [created, ...current])
            setTitle('')
          })}>
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder="新任务标题（必填）" maxLength={200} aria-label="新任务标题" />
            <select value={priority} onChange={e => setPriority(e.target.value)} aria-label="优先级">
              {['P0', 'P1', 'P2', 'P3'].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <button type="submit" disabled={!title.trim() || creating}>新建任务</button>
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
                    <select value={task.execState} onChange={e => void changeTaskState(task, e.target.value)} aria-label={`改「${task.title}」执行状态`}>
                      {Object.entries(EXEC_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                    <span>交付 {task.deliverableState}</span>
                    <span>质量 {task.qualityState}</span>
                    <span>{task.ownerKind === 'AGENT' ? `Agent ${task.ownerRef}` : '人'}</span>
                  </div>
                  {task.detail && <p className="devhub-task-detail">{task.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'deliverables' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            if (!delTask) return
            const created = await devhub.createDeliverable({ taskId: delTask, kind: delKind, path: delPath })
            setDeliverables(current => [created, ...current])
            setDelPath('')
          })}>
            <select value={delTask} onChange={e => setDelTask(e.target.value)} aria-label="交付物所属任务">
              <option value="">选任务</option>
              {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
            <select value={delKind} onChange={e => setDelKind(e.target.value)} aria-label="交付物类型">
              {DELIVERABLE_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
            </select>
            <input value={delPath} onChange={e => setDelPath(e.target.value)} placeholder="路径（可空）" aria-label="交付物路径" />
            <button type="submit" disabled={!delTask || creating}>登记交付物</button>
          </form>
          <ul className="devhub-list">
            {deliverables.map(item => (
              <li key={item.id}>
                <span className="devhub-tag">{item.kind}</span> <strong>{item.path || '（无路径）'}</strong>
                <span className="devhub-muted"> · {item.status} · {tasks.find(t => t.id === item.taskId)?.title ?? item.taskId}</span>
              </li>
            ))}
          </ul>
          {deliverables.length === 0 && !loading && <p className="devhub-empty">还没有交付物。</p>}
        </section>
      )}

      {tab === 'evidence' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            if (!evTask) return
            const created = await devhub.createEvidence({ taskId: evTask, kind: evKind, summary: evSummary })
            setEvidence(current => [created, ...current])
            setEvSummary('')
          })}>
            <select value={evTask} onChange={e => setEvTask(e.target.value)} aria-label="证据所属任务">
              <option value="">选任务</option>
              {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
            <select value={evKind} onChange={e => setEvKind(e.target.value)} aria-label="证据类型">
              {EVIDENCE_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
            </select>
            <input value={evSummary} onChange={e => setEvSummary(e.target.value)} placeholder="证据摘要（必填）" maxLength={500} aria-label="证据摘要" />
            <button type="submit" disabled={!evTask || !evSummary.trim() || creating}>挂证据</button>
          </form>
          <ul className="devhub-list">
            {evidence.map(item => (
              <li key={item.id}>
                <span className="devhub-tag">{item.kind}/{item.strength}</span> {item.summary}
                <span className="devhub-muted"> · {tasks.find(t => t.id === item.taskId)?.title ?? item.taskId}</span>
              </li>
            ))}
          </ul>
          {evidence.length === 0 && !loading && <p className="devhub-empty">还没有证据。</p>}
        </section>
      )}

      {tab === 'risks' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            const created = await devhub.createRisk({ title: riskTitle, severity: riskSeverity })
            setRisks(current => [created, ...current])
            setRiskTitle('')
          })}>
            <input value={riskTitle} onChange={e => setRiskTitle(e.target.value)} placeholder="风险标题（必填）" maxLength={200} aria-label="风险标题" />
            <select value={riskSeverity} onChange={e => setRiskSeverity(e.target.value)} aria-label="风险严重度">
              {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(level => <option key={level} value={level}>{level}</option>)}
            </select>
            <button type="submit" disabled={!riskTitle.trim() || creating}>记风险</button>
          </form>
          <ul className="devhub-list">
            {risks.map(risk => (
              <li key={risk.id}>
                <strong>{risk.title}</strong> <span className="devhub-muted">{risk.severity}</span>
                <select value={risk.status} onChange={e => void changeRiskStatus(risk, e.target.value)} aria-label={`改「${risk.title}」状态`}>
                  {['OPEN', 'MITIGATED', 'CLOSED', 'ACCEPTED'].map(status => <option key={status} value={status}>{status}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {risks.length === 0 && !loading && <p className="devhub-empty">还没有风险记录。</p>}
        </section>
      )}

      {tab === 'decisions' && (
        <section className="devhub-collection">
          <form className="devhub-create" onSubmit={e => submit(e, async () => {
            const created = await devhub.createDecision({ title: decisionTitle, rationale: decisionRationale })
            setDecisions(current => [created, ...current])
            setDecisionTitle('')
            setDecisionRationale('')
          })}>
            <input value={decisionTitle} onChange={e => setDecisionTitle(e.target.value)} placeholder="决策标题（必填）" maxLength={200} aria-label="决策标题" />
            <input value={decisionRationale} onChange={e => setDecisionRationale(e.target.value)} placeholder="理由（可空）" maxLength={500} aria-label="决策理由" />
            <button type="submit" disabled={!decisionTitle.trim() || creating}>记决策</button>
          </form>
          <ul className="devhub-list">
            {decisions.map(item => (
              <li key={item.id}>
                <strong>{item.title}</strong>
                <select value={item.status} onChange={e => void changeDecisionStatus(item, e.target.value)} aria-label={`改「${item.title}」状态`}>
                  {['PROPOSED', 'ACCEPTED', 'REJECTED', 'SUPERSEDED'].map(status => <option key={status} value={status}>{status}</option>)}
                </select>
                {item.rationale && <p className="devhub-task-detail">{item.rationale}</p>}
              </li>
            ))}
          </ul>
          {decisions.length === 0 && !loading && <p className="devhub-empty">还没有决策。</p>}
        </section>
      )}

      {tab === 'automation' && (
        <section className="devhub-collection devhub-automation">
          <ul className="devhub-sync-list" aria-label="数据源同步状态">
            {(automation?.sync.sources ?? []).map(source => (
              <SyncBadge key={source.source} source={source.source} state={source.state} lastAt={source.lastAt} />
            ))}
            {!automation && !loading && <li className="devhub-sync devhub-sync-off">尚未加载</li>}
          </ul>
          <div className="devhub-auto-cards">
            <article className="devhub-auto-card">
              <h2>Git</h2>
              {automation?.git.available ? (
                <>
                  <p>
                    <code>{automation.git.head?.slice(0, 12) ?? '—'}</code>{' '}
                    {automation.git.dirty
                      ? <span className="devhub-badge devhub-badge-warn">工作树有改动</span>
                      : <span className="devhub-badge">干净</span>}
                  </p>
                  <p className="devhub-muted">
                    {automation.git.lastCommitAuthor ?? '—'} ·{' '}
                    {formatAt(automation.git.lastCommitAt ? Date.parse(automation.git.lastCommitAt) : null)}
                  </p>
                  {automation.git.changedFiles.length > 0 && (
                    <ul className="devhub-list">
                      {automation.git.changedFiles.slice(0, 8).map(file => (
                        <li key={file}><code>{file}</code></li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="devhub-empty">Git 未接入：{automation?.git.error ?? '尚未探测'}</p>
              )}
            </article>
            <article className="devhub-auto-card">
              <h2>测试报告</h2>
              {automation?.tests.available ? (
                <>
                  <p>
                    共 {automation.tests.tests} 项 · 失败 {automation.tests.failures} · 错误 {automation.tests.errors}
                    {automation.tests.stale && <span className="devhub-badge devhub-badge-warn">可能过期</span>}
                  </p>
                  <p className="devhub-muted">
                    最近一次：{formatAt(automation.tests.lastRunAt)} ·{' '}
                    <code>{automation.tests.sourcePath?.split('/').slice(-1)[0] ?? '—'}</code>
                  </p>
                  {automation.tests.failureSamples.length > 0 && (
                    <ul className="devhub-list">
                      {automation.tests.failureSamples.map(failure => (
                        <li key={failure.reportPath + failure.name}>
                          <strong>{failure.className}.{failure.name}</strong>
                          <p className="devhub-task-detail">{failure.message}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="devhub-empty">测试报告未接入：{automation?.tests.error ?? '尚未解析'}</p>
              )}
            </article>
            <article className="devhub-auto-card">
              <h2>Agent 执行</h2>
              {automation && automation.agentRuns.runs.length > 0 ? (
                <ul className="devhub-list">
                  {automation.agentRuns.runs.map((run: DevHubAgentRun) => (
                    <li key={run.id}>
                      <strong>{run.agentId}</strong>{' '}
                      <span className="devhub-muted">
                        {run.commit ? `已执行，附提交 ${run.commit.slice(0, 8)}` : '已执行，未验收'}
                      </span>
                      {run.summary && <p className="devhub-task-detail">{run.summary}</p>}
                      <time className="devhub-muted">{formatAt(run.endedAt)}</time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="devhub-empty">Agent 尚未上报执行记录（上报即出现在这里，可信度 B）。</p>
              )}
            </article>
          </div>
        </section>
      )}
    </main>
  )
}