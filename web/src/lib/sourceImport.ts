import type { ImportResponse } from './api/types'

export function extractSourcesFromRaw(raw: unknown): unknown[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.data)) return obj.data
    if (Array.isArray(obj.sources)) return obj.sources
    if (Array.isArray(obj.bookSources)) return obj.bookSources
    if (Array.isArray(obj.list)) return obj.list
    return [obj]
  }
  return []
}

export function parseSourceJsonText(rawText: string): unknown[] {
  const clean = rawText.replace(/^\uFEFF/, '').trim()
  if (!clean) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(clean)
  } catch {
    const lines = clean.split('\n').map(l => l.trim()).filter(Boolean)
    const lineItems: unknown[] = []
    for (const line of lines) {
      try {
        lineItems.push(JSON.parse(line))
      } catch {
        // ignore non-json line
      }
    }
    if (lineItems.length > 0) {
      parsed = lineItems
    } else {
      throw new Error('文件不是有效的 JSON 格式')
    }
  }
  return extractSourcesFromRaw(parsed)
}

export function sanitizeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!trimmed) return null
  if (/^(https?:\/\/|\/)/i.test(trimmed)) {
    return trimmed
  }
  return null
}

export function formatSourceImportResult(result: ImportResponse): string {
  const parts = [`新增 ${result.imported || 0} 个`, `更新 ${result.updated || 0} 个`]
  if (result.skipped > 0) parts.push(`跳过 ${result.skipped} 个`)
  let message = `导入完成：${parts.join('，')}`
  if (result.errors.length > 0) {
    const summary = result.errors.slice(0, 3).join('；') +
      (result.errors.length > 3 ? ` 等共 ${result.errors.length} 项错误` : '')
    message += ` (${summary})`
  }
  if (result.warnings.length > 0) {
    const summary = result.warnings.slice(0, 2).join('；') +
      (result.warnings.length > 2 ? ` 等共 ${result.warnings.length} 项告警` : '')
    message += `（兼容性告警：${summary}）`
  }
  return message
}
