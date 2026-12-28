import type { BookshelfItem, ReadingLogEntry } from '../../lib/api'

/**
 * 阅读成就 v1（纯函数，无新表、无新接口）。
 *
 * 原料全部来自现有两份数据：`/api/reading-log?days=365`（一天·一本书·秒数）与 `/api/bookshelf`
 * （`completed` 读完标记）。口径写死在这里，界面与判据共用；等同步底座落地后，解锁记录再上服务端。
 *
 * 时间窗口：接口把 `days` 夹在 1..365，所以「累计阅读时长 / 阅读天数 / 最长连续」都是**近一年**口径，
 * 文案里照实说「近一年」，不写成"累计"。
 */

export type AchievementUnit = 'seconds' | 'days' | 'books'

export type AchievementDef = {
  id: string
  group: string
  title: string
  /** 条件说明（悬停提示用），与数值口径一致。 */
  description: string
  unit: AchievementUnit
  /** 档位目标，严格递增；空数组不合法（判据钉住）。 */
  tiers: readonly number[]
}

export type AchievementInput = {
  entries: readonly ReadingLogEntry[]
  books: readonly BookshelfItem[]
}

export type AchievementStatus = {
  def: AchievementDef
  value: number
  /** 已解锁到的档位下标；-1 = 一档未解锁。 */
  tierIndex: number
  /** 下一档目标；全部达成时为 null。 */
  nextTarget: number | null
  /** 当前档到下一档之间的进度 0..1（全部达成 = 1，一档未解锁从 0 起算）。 */
  tierProgress: number
  unlocked: boolean
}

const HOUR = 3600
const DAY_MS = 86_400_000

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'reading-time',
    group: '阅读',
    title: '阅读时光',
    description: '近一年累计阅读时长',
    unit: 'seconds',
    tiers: [1 * HOUR, 10 * HOUR, 100 * HOUR, 300 * HOUR],
  },
  {
    id: 'reading-days',
    group: '习惯',
    title: '开卷日常',
    description: '有阅读记录的天数（近一年）',
    unit: 'days',
    tiers: [7, 30, 100, 200],
  },
  {
    id: 'reading-streak',
    group: '习惯',
    title: '手不释卷',
    description: '最长连续阅读天数（近一年）',
    unit: 'days',
    tiers: [3, 7, 30, 100],
  },
  {
    id: 'finished-books',
    group: '书架',
    title: '完读一本',
    description: '书架上标记为「读完」的书',
    unit: 'books',
    tiers: [1, 10, 50],
  },
  {
    id: 'shelf-books',
    group: '书架',
    title: '藏书渐丰',
    description: '书架上的书',
    unit: 'books',
    tiers: [10, 50, 200],
  },
]

/** 秒 / 天 / 本三种单位的展示文案；与阅读记录页「2 小时 5 分 / 12 分 / 40 秒」同口径。 */
export function formatAchievementValue(value: number, unit: AchievementUnit): string {
  const safe = Math.max(0, Math.round(value))
  if (unit === 'seconds') {
    const hours = Math.floor(safe / 3600)
    const minutes = Math.floor((safe % 3600) / 60)
    if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
    if (minutes > 0) return `${minutes} 分`
    return `${safe} 秒`
  }
  return unit === 'days' ? `${safe} 天` : `${safe} 本`
}

/** 去重后的有阅读记录的天数。 */
export function activeDaysOf(entries: readonly ReadingLogEntry[]): number {
  return new Set(entries.map(entry => entry.day)).size
}

/** 本地日 YYYY-MM-DD → 自 Unix 纪元起的天序号（UTC 零点算，避开夏令时）。 */
function dayNumber(day: string): number | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!matched) return null
  const stamp = Date.UTC(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]))
  return Number.isFinite(stamp) ? Math.floor(stamp / DAY_MS) : null
}

/** 最长连续天数：把去重日期升序排好，相邻差 1 天就接着数；乱序输入与坏日期都能吃。 */
export function longestStreak(days: Iterable<string>): number {
  const values = [...new Set(days)]
    .map(dayNumber)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b)
  let best = 0
  let run = 0
  let previous: number | null = null
  for (const value of values) {
    if (previous !== null && value === previous) continue
    run = previous !== null && value - previous === 1 ? run + 1 : 1
    if (run > best) best = run
    previous = value
  }
  return best
}

/** 五项指标的当前值；顺序无关，缺项按 0。 */
export function achievementValues(input: AchievementInput): Readonly<Record<string, number>> {
  const { entries, books } = input
  let totalSeconds = 0
  for (const entry of entries) totalSeconds += Math.max(0, entry.seconds)
  return {
    'reading-time': totalSeconds,
    'reading-days': activeDaysOf(entries),
    'reading-streak': longestStreak(entries.map(entry => entry.day)),
    'finished-books': books.filter(book => book.completed).length,
    'shelf-books': books.length,
  }
}

/** 按定义顺序评估每个成就：值、已解锁档位、下一档、档内进度。 */
export function evaluateAchievements(input: AchievementInput): AchievementStatus[] {
  const values = achievementValues(input)
  return ACHIEVEMENTS.map(def => {
    const value = values[def.id] ?? 0
    let tierIndex = -1
    for (let index = 0; index < def.tiers.length; index++) {
      if (value >= def.tiers[index]) tierIndex = index
      else break
    }
    const base = tierIndex >= 0 ? def.tiers[tierIndex] : 0
    const nextTarget = tierIndex + 1 < def.tiers.length ? def.tiers[tierIndex + 1] : null
    const tierProgress = nextTarget === null
      ? 1
      : Math.min(1, Math.max(0, (value - base) / Math.max(1, nextTarget - base)))
    return { def, value, tierIndex, nextTarget, tierProgress, unlocked: tierIndex >= 0 }
  })
}

/** 汇总：已解锁档位数 / 总档位数 / 至少解锁一档的成就数。 */
export function summarizeAchievements(statuses: readonly AchievementStatus[]) {
  let unlockedTiers = 0
  let totalTiers = 0
  let unlockedAchievements = 0
  for (const status of statuses) {
    unlockedTiers += status.tierIndex + 1
    totalTiers += status.def.tiers.length
    if (status.unlocked) unlockedAchievements += 1
  }
  return { unlockedTiers, totalTiers, unlockedAchievements }
}
