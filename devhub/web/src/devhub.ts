/** DevHub 独立工具的 API 客户端：同源 `/api/devhub/*`，不依赖 legadoQ 的 client。 */
const BASE = '/api/devhub'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) }
  if (init?.body) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, { ...init, headers })
  const text = await response.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${response.status}`
    throw new Error(message)
  }
  return data as T
}

// ==================== D4 自动化接入 ====================

export type DevHubSourceStatus = {
  source: string
  state: 'ok' | 'stale' | 'unavailable' | string
  lastAt?: number | null
  error?: string | null
}

export type DevHubSyncStatus = { sources: DevHubSourceStatus[]; at: number }

export type DevHubGitStatus = {
  available: boolean
  head?: string | null
  lastCommitAuthor?: string | null
  lastCommitAt?: string | null
  dirty: boolean
  changedFiles: string[]
  error?: string | null
}

export type DevHubTestFailure = { className: string; name: string; message: string; reportPath: string }

export type DevHubTestReport = {
  available: boolean
  stale: boolean
  tests: number
  failures: number
  errors: number
  skipped: number
  lastRunAt?: number | null
  sourcePath?: string | null
  failureSamples: DevHubTestFailure[]
  error?: string | null
}

export type DevHubAgentRun = {
  id: string
  agentId: string
  taskId?: string | null
  goal: string
  summary: string
  files: string[]
  commit?: string | null
  tests: string[]
  deliverables: string[]
  incomplete: string[]
  risks: string[]
  confidence: string
  startedAt: number
  endedAt: number
  createdAt: number
}

export type DevHubAutomation = {
  git: DevHubGitStatus
  tests: DevHubTestReport
  agentRuns: { runs: DevHubAgentRun[]; total: number }
  sync: DevHubSyncStatus
  at: number
}

export type DevHubHealth = {
  schemaVersion: number
  devhubVersion: number
  dbPath: string
  tasks: number
}

export type DevHubTask = {
  id: string
  projectId: string
  phaseId?: string | null
  workstreamId?: string | null
  title: string
  detail: string
  priority: string
  ownerKind: string
  ownerRef: string
  execState: string
  deliverableState: string
  qualityState: string
  blockedReason?: string | null
  deletedAt?: number | null
  createdAt: number
  updatedAt: number
}

export type DevHubTaskWriteRequest = {
  title: string
  detail?: string
  priority?: string
  phaseId?: string | null
  workstreamId?: string | null
  ownerKind?: string
  ownerRef?: string
}

export type DevHubTaskStateRequest = {
  execState?: string
  deliverableState?: string
  qualityState?: string
  blockedReason?: string | null
}

export type DevHubPhase = {
  id: string
  projectId: string
  name: string
  status: string
  seq: number
  createdAt: number
  updatedAt: number
}

export type DevHubWorkstream = {
  id: string
  projectId: string
  phaseId?: string | null
  name: string
  status: string
  createdAt: number
  updatedAt: number
}

export type DevHubDeliverable = {
  id: string
  projectId: string
  taskId: string
  kind: string
  status: string
  path: string
  description: string
  createdAt: number
  updatedAt: number
}

export type DevHubEvidence = {
  id: string
  projectId: string
  taskId: string
  kind: string
  strength: string
  summary: string
  sourcePath: string
  sourceCommand: string
  sourceUrl: string
  capturedAt?: number | null
  createdAt: number
}

export type DevHubRisk = {
  id: string
  projectId: string
  title: string
  severity: string
  status: string
  detail: string
  mitigation: string
  createdAt: number
  updatedAt: number
}

export type DevHubDecision = {
  id: string
  projectId: string
  title: string
  rationale: string
  alternatives: string
  status: string
  decidedAt?: number | null
  createdAt: number
  updatedAt: number
}

export type DevHubEvent = {
  id: string
  projectId: string
  entityType: string
  entityId: string
  kind: string
  actor: string
  payloadJson: string
  createdAt: number
}

export type DevHubSearchHit = {
  entityType: string
  id: string
  title: string
  snippet: string
  state: string
}

export const devhub = {
  health: () => request<DevHubHealth>(`${BASE}/health`),
  tasks: (query: { phaseId?: string; workstreamId?: string; execState?: string; limit?: number } = {}) => {
    const params = new URLSearchParams()
    if (query.phaseId) params.set('phaseId', query.phaseId)
    if (query.workstreamId) params.set('workstreamId', query.workstreamId)
    if (query.execState) params.set('execState', query.execState)
    if (query.limit) params.set('limit', String(query.limit))
    const suffix = params.toString() ? `?${params}` : ''
    return request<{ tasks: DevHubTask[]; total: number }>(`${BASE}/tasks${suffix}`)
  },
  createTask: (body: DevHubTaskWriteRequest) =>
    request<DevHubTask>(`${BASE}/tasks`, { method: 'POST', body: JSON.stringify(body) }),
  updateTaskState: (id: string, body: DevHubTaskStateRequest) =>
    request<DevHubTask>(`${BASE}/tasks/${encodeURIComponent(id)}/state`, { method: 'POST', body: JSON.stringify(body) }),

  phases: () => request<{ phases: DevHubPhase[] }>(`${BASE}/phases`),
  createPhase: (body: { name: string; seq?: number }) =>
    request<DevHubPhase>(`${BASE}/phases`, { method: 'POST', body: JSON.stringify(body) }),

  workstreams: (phaseId?: string) =>
    request<{ workstreams: DevHubWorkstream[] }>(
      `${BASE}/workstreams${phaseId ? `?phaseId=${encodeURIComponent(phaseId)}` : ''}`,
    ),
  createWorkstream: (body: { name: string; phaseId?: string | null }) =>
    request<DevHubWorkstream>(`${BASE}/workstreams`, { method: 'POST', body: JSON.stringify(body) }),

  deliverables: (taskId?: string) =>
    request<{ deliverables: DevHubDeliverable[] }>(
      `${BASE}/deliverables${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ''}`,
    ),
  createDeliverable: (body: { taskId: string; kind: string; path?: string; description?: string }) =>
    request<DevHubDeliverable>(`${BASE}/deliverables`, { method: 'POST', body: JSON.stringify(body) }),
  setDeliverableStatus: (id: string, status: string) =>
    request<{ ok: boolean }>(`${BASE}/deliverables/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  evidence: (taskId?: string) =>
    request<{ evidence: DevHubEvidence[] }>(
      `${BASE}/evidence${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ''}`,
    ),
  createEvidence: (body: {
    taskId: string
    kind: string
    strength?: string
    summary: string
    sourcePath?: string
    sourceCommand?: string
    sourceUrl?: string
  }) => request<DevHubEvidence>(`${BASE}/evidence`, { method: 'POST', body: JSON.stringify(body) }),

  risks: (status?: string) =>
    request<{ risks: DevHubRisk[] }>(`${BASE}/risks${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  createRisk: (body: { title: string; severity?: string; detail?: string; mitigation?: string }) =>
    request<DevHubRisk>(`${BASE}/risks`, { method: 'POST', body: JSON.stringify(body) }),
  setRiskStatus: (id: string, status: string) =>
    request<{ ok: boolean }>(`${BASE}/risks/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  decisions: (status?: string) =>
    request<{ decisions: DevHubDecision[] }>(
      `${BASE}/decisions${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
  createDecision: (body: { title: string; rationale?: string; alternatives?: string }) =>
    request<DevHubDecision>(`${BASE}/decisions`, { method: 'POST', body: JSON.stringify(body) }),
  setDecisionStatus: (id: string, status: string) =>
    request<{ ok: boolean }>(`${BASE}/decisions/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  events: (after?: number, limit = 100) => {
    const params = new URLSearchParams()
    if (after) params.set('after', String(after))
    params.set('limit', String(limit))
    return request<{ events: DevHubEvent[]; total: number }>(`${BASE}/events?${params}`)
  },
  search: (q: string) =>
    request<{ query: string; hits: DevHubSearchHit[] }>(`${BASE}/search?q=${encodeURIComponent(q)}`),

  automation: () => request<DevHubAutomation>(`${BASE}/automation`),
  syncStatus: () => request<DevHubSyncStatus>(`${BASE}/sync-status`),
  agentRuns: (limit = 50) => request<{ runs: DevHubAgentRun[]; total: number }>(`${BASE}/agent-runs?limit=${limit}`),
  recordAgentRun: (body: {
    agentId: string
    taskId?: string | null
    goal?: string
    summary?: string
    files?: string[]
    commit?: string | null
    tests?: string[]
    deliverables?: string[]
    incomplete?: string[]
    risks?: string[]
    startedAt?: number
    endedAt?: number
  }) => request<{ run: DevHubAgentRun; verificationState: string; taskState?: string | null }>(`${BASE}/agent-runs`, {
    method: 'POST',
    body: JSON.stringify(body),
  }),
}
