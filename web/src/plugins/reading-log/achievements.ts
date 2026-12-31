import type { AchievementView } from '../../lib/api'

/**
 * 阅读成就（服务端口径）的前端展示口径。
 *
 * 指标、档位与解锁进度都由服务端 `GET /api/achievements` 算好（全时段、含笔记/书签维度）；
 * 这里只管文案格式化与汇总，不再自己算值——避免两端口径漂移。
 */

/** 秒 / 天 / 本 / 条 / 个 五种单位的展示文案；秒与阅读记录页「2 小时 5 分 / 40 秒」同口径。 */
export function formatAchievementValue(value: number, unit: string): string {
  const safe = Math.max(0, Math.round(value))
  if (unit === 'seconds') {
    const hours = Math.floor(safe / 3600)
    const minutes = Math.floor((safe % 3600) / 60)
    if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
    if (minutes > 0) return `${minutes} 分`
    return `${safe} 秒`
  }
  if (unit === 'days') return `${safe} 天`
  if (unit === 'books') return `${safe} 本`
  if (unit === 'notes') return `${safe} 条`
  if (unit === 'bookmarks') return `${safe} 个`
  return `${safe}`
}

/** 汇总：已解锁档位数 / 总档位数 / 至少解锁一档的成就数。 */
export function summarizeAchievements(list: readonly AchievementView[]) {
  let unlockedTiers = 0
  let totalTiers = 0
  let unlockedAchievements = 0
  for (const item of list) {
    unlockedTiers += item.tierIndex + 1
    totalTiers += item.tiers.length
    if (item.unlocked) unlockedAchievements += 1
  }
  return { unlockedTiers, totalTiers, unlockedAchievements }
}

/** 行尾文案：全部达成给最终值；否则「当前值 / 下一档目标」。 */
export function achievementMeta(item: AchievementView): string {
  const current = formatAchievementValue(item.value, item.unit)
  if (item.nextTarget == null) return `全部达成 · ${current}`
  return `${current} / ${formatAchievementValue(item.nextTarget, item.unit)}`
}
