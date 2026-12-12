/** DevHub（研发看板）域客户端：`/api/devhub/*`。
 *
 * 与界面同源，写操作靠浏览器自带 Origin 过闸门；token 由 `client.request` 统一注入。
 * 路径必须带 `/api` 前缀（同 `prefs.ts` 的教训：漏了只会静默 404）。
 */
import { request } from '../client'

const BASE = '/api/devhub'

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
}
