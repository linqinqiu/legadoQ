import type { ReadingLogEntry } from '../../../lib/api'

/**
 * 阅读统计的聚合（纯函数，组件只负责取数与渲染）。
 *
 * 数据源是 `/api/books/reading-log?days=30` 的「一天 · 一本书」记录；
 * 这里只做加法与去重，不做任何估算 —— 没记录就是 0，不编造。
 */
export type ReadingStats = {
  /** 今天累计秒数。 */
  todaySeconds: number
  /** 窗口内累计秒数。 */
  totalSeconds: number
  /** 窗口内有记录的天数（`day` 去重）。 */
  activeDays: number
  /** 截至今天的连续阅读天数：今天没记录就是 0。 */
  streakDays: number
  /** 按书聚合的时长，降序，取前 N。 */
  topBooks: { name: string; seconds: number }[]
}

export function summarizeReading(entries: ReadingLogEntry[], today: string, topN = 3): ReadingStats {
  const perBook = new Map<string, number>()
  const days = new Set<string>()
  let todaySeconds = 0
  let totalSeconds = 0
  for (const entry of entries) {
    const seconds = Math.max(0, Math.round(entry.seconds))
    if (!(seconds > 0)) continue
    totalSeconds += seconds
    if (entry.day === today) todaySeconds += seconds
    if (entry.day) days.add(entry.day)
    const name = entry.bookName?.trim() || '未知书籍'
    perBook.set(name, (perBook.get(name) ?? 0) + seconds)
  }
  const topBooks = [...perBook.entries()]
    .map(([name, seconds]) => ({ name, seconds }))
    .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, topN))
  return { todaySeconds, totalSeconds, activeDays: days.size, streakDays: streakEndingAt(days, today), topBooks }
}

/** 从 `today` 往回数连续有记录的天数；`today` 当天没记录时返回 0（不把昨天算成今天）。 */
export function streakEndingAt(days: ReadonlySet<string>, today: string): number {
  let cursor = today
  let streak = 0
  while (days.has(cursor)) {
    streak += 1
    cursor = previousDay(cursor)
  }
  return streak
}

/** `YYYY-MM-DD` 减一天。用 UTC 计算避免夏令时把日期算丢；输入非法时返回空串。 */
export function previousDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return ''
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (Number.isNaN(date.getTime())) return ''
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** 本地日 `YYYY-MM-DD`（`reading-log` 的 `day` 口径就是本地日）。 */
export function localDay(date = new Date()): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 秒 → 「1 小时 5 分」/「25 分钟」/「40 秒」。只给统计面板用，不参与任何位置计算。 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total} 秒`
  const minutes = Math.round(total / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`
}
