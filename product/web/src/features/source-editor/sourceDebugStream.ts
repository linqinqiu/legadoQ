export const SOURCE_DEBUG_FATAL_FALLBACK = '调试因规则执行异常中止，请查看服务日志。'

export function parseSourceDebugFatal(raw: unknown): string {
  if (typeof raw !== 'string') return SOURCE_DEBUG_FATAL_FALLBACK
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'string' && parsed.trim()) return parsed
  } catch {}
  return SOURCE_DEBUG_FATAL_FALLBACK
}
