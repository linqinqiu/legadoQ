import type { SwitchImpact } from './api/types'

/**
 * 换源影响面 → 人话。
 *
 * 换源（`POST /api/bookshelf/switch-source`）会从旧书源删掉这本书的笔记、书签、进度、
 * 正文与目录缓存 —— 用户一般以为"换源只是换个地址读"。这里只做翻译，不做判断：
 * 哪些项算损失、0 条要不要显示，全按服务端给的统计来。
 */
export function describeSwitchImpact(impact: SwitchImpact | null | undefined): string[] {
  if (!impact) return []
  const items: string[] = []
  if (impact.notes > 0) items.push(`${impact.notes} 条笔记/划线`)
  if (impact.bookmarks > 0) items.push(`${impact.bookmarks} 个书签`)
  if (impact.hasProgress) items.push('阅读进度')
  if (impact.cachedChapters > 0) items.push(`${impact.cachedChapters} 章正文缓存`)
  if (impact.tocCached) items.push('目录缓存')
  return items
}

/** 换源到底会不会丢东西：false 表示只换书源、不丢任何数据。 */
export function switchIsDestructive(impact: SwitchImpact | null | undefined): boolean {
  return describeSwitchImpact(impact).length > 0
}
