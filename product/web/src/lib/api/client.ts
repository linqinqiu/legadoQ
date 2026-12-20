/** 统一 fetch 基础客户端：所有域 API 客户端复用此 request。 */

import { fetchWithMetrics } from '../performance'
import { clearAccessToken, getAccessToken, signalUnauthorized } from '../accessToken'
import { registerAppBusy } from '../appBusy'

/**
 * 写操作仍由服务端的同源闸门把关（浏览器自带 Origin）。这里唯一注入的是可选的对外访问
 * token（S3-B）：服务端未设 `LEGADO_ACCESS_TOKEN` 时 getAccessToken() 为 null，一个头都不加，
 * 行为与历史逐字节一致；设了且当前是非回环访问时，服务端会校验这个 Bearer 头。
 */

type RequestOptions = { timeoutMs?: number }

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const MUTATION_BUSY_SOURCE = 'api-mutation'

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** 非 2xx 的 JSON 体（如 409 的 ProgressConflict），供调用方读 current。 */
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiRequestError'
  }
}

/**
 * 发请求并做统一处理：补 JSON 头、带同源凭据、走性能采集、非 2xx 抛服务端那句话。
 *
 * 单独留出 `Response` 这一层，是因为有些端点回的不是 JSON（更新日志是文本、语音是
 * Blob、字体是 ArrayBuffer）——它们仍然要走同一个超时 / 采集 / 错误口径，不能各写一份裸 fetch。
 */
async function requestResponse(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<Response> {
  const headers = new Headers(init.headers)
  // FormData 必须留给浏览器自己带 boundary，写死 application/json 会让服务端收不到文件
  if (init.body && !(typeof FormData !== 'undefined' && init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  // S3-B：本地存了 token 就带上；没存（单机默认）一个头都不加。
  const token = getAccessToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  // 走性能监控版 fetch：慢请求（>300ms）会进 collector，`__legadoPerf.report()` 能查。
  const response = await fetchWithMetrics(
    path,
    { ...init, headers, credentials: 'same-origin' },
    opts.timeoutMs,
  )
  if (response.status === 401) {
    // token 缺失/失效：清掉可能过期的旧值并弹输入框（复用已有 token 却仍 401 说明它错了）。
    clearAccessToken()
    signalUnauthorized()
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: response.statusText })) as { message?: string; code?: string }
    throw new ApiRequestError(body.message ?? '请求失败', response.status, body.code, body)
  }
  return response
}

/** 写请求从发起到响应体解析完成都算 pending mutation；GET 不阻塞 PWA 刷新。 */
async function withMutationActivity<T>(init: RequestInit, operation: () => Promise<T>): Promise<T> {
  const release = MUTATION_METHODS.has((init.method ?? 'GET').toUpperCase())
    ? registerAppBusy(MUTATION_BUSY_SOURCE)
    : null
  try {
    return await operation()
  } finally {
    release?.()
  }
}

/**
 * @param opts.timeoutMs 给了就统一超时（浏览器 `fetch` 本身没有超时）。默认不设：
 *   「书源体检」这类端点本来就要跑几十分钟，给所有请求套一个通用上限会把正常的长任务掐死。
 *   需要上限的调用方（AI 探测、单次短请求）各自显式传。
 */
export async function request<T>(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<T> {
  return withMutationActivity(init, async () => {
    const response = await requestResponse(path, init, opts)
    return parseJsonResponse<T>(response)
  })
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>)
}

/**
 * 读取 JSON 响应体和响应头。需要区分同一状态码下的不同结果时使用；
 * 超时、身份、非 2xx 错误处理仍与 [request] 共用同一条链路。
 */
export async function requestWithMeta<T>(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<{ data: T; headers: Headers }> {
  return withMutationActivity(init, async () => {
    const response = await requestResponse(path, init, opts)
    return {
      data: await parseJsonResponse<T>(response),
      headers: response.headers,
    }
  })
}

/** 取纯文本（更新日志、备份 kept 条目这类端点）。非 2xx 与 request 同一套错误口径。 */
export async function requestText(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<string> {
  return withMutationActivity(init, async () => (await requestResponse(path, init, opts)).text())
}

/** 取二进制 Blob（语音合成这类端点）。 */
export async function requestBlob(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<Blob> {
  return withMutationActivity(init, async () => (await requestResponse(path, init, opts)).blob())
}

/** 取二进制 ArrayBuffer（字体文件这类端点）。 */
export async function requestArrayBuffer(
  path: string,
  init: RequestInit = {},
  opts: RequestOptions = {},
): Promise<ArrayBuffer> {
  return withMutationActivity(init, async () => (await requestResponse(path, init, opts)).arrayBuffer())
}
