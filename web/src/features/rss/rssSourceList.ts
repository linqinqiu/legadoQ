import type { RssSourceSummary } from '../../lib/api'

/**
 * RSS 订阅源列表的纯函数部分：筛选、排序、分页。
 *
 * 源数量可能上千，列表只渲染当前页；计算集中在这里，判据见 `test/RssSourceList.test.ts`。
 * 搜索词仍由服务端 `?q=` 先筛一遍，这里的本地过滤只负责收敛分组、可读性与翻页后的一致性。
 */

export type RssSourceSort = 'default' | 'name' | 'group' | 'enabled'

export const RSS_SOURCE_PAGE_SIZE = 20

export type RssSourceFilters = {
  query: string
  group: string
  onlyReadable: boolean
  sort: RssSourceSort
}

function sourceGroups(item: RssSourceSummary): string[] {
  return (item.group ?? '')
    .split(',')
    .map(name => name.trim())
    .filter(Boolean)
}

function byName(a: RssSourceSummary, b: RssSourceSummary): number {
  return a.name.localeCompare(b.name, 'zh-Hans-CN') || a.sourceUrl.localeCompare(b.sourceUrl)
}

/** 分组与条目数，按中文名称排序。 */
export function rssSourceGroups(sources: readonly RssSourceSummary[]): Array<[string, number]> {
  const counts = new Map<string, number>()
  for (const item of sources) {
    for (const name of sourceGroups(item)) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
}

/** 按搜索词、分组、可读性和排序返回新数组；默认顺序保持服务端返回原样。 */
export function filterRssSources(
  sources: readonly RssSourceSummary[],
  filters: RssSourceFilters,
): RssSourceSummary[] {
  const needle = filters.query.trim().toLowerCase()
  const filtered = sources.filter(item => {
    if (filters.onlyReadable && !item.hasListRule) return false
    if (filters.group && !sourceGroups(item).includes(filters.group)) return false
    if (!needle) return true
    return item.name.toLowerCase().includes(needle)
      || item.sourceUrl.toLowerCase().includes(needle)
      || (item.group ?? '').toLowerCase().includes(needle)
  })
  if (filters.sort === 'default') return filtered
  return [...filtered].sort((a, b) => {
    if (filters.sort === 'name') return byName(a, b)
    if (filters.sort === 'group') {
      return (sourceGroups(a)[0] ?? '').localeCompare(sourceGroups(b)[0] ?? '', 'zh-Hans-CN') || byName(a, b)
    }
    return Number(b.enabled) - Number(a.enabled) || byName(a, b)
  })
}

export function rssPageCount(total: number, pageSize = RSS_SOURCE_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)))
}

export function clampRssPage(page: number, total: number, pageSize = RSS_SOURCE_PAGE_SIZE): number {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.trunc(page)) : 1
  return Math.min(safePage, rssPageCount(total, pageSize))
}

/** 取当前页；页码越界时自动落到最后一页，删除条目后不必额外写一次同步。 */
export function rssPageSlice<T>(items: readonly T[], page: number, pageSize = RSS_SOURCE_PAGE_SIZE): T[] {
  const safePage = clampRssPage(page, items.length, pageSize)
  const start = (safePage - 1) * Math.max(1, pageSize)
  return items.slice(start, start + Math.max(1, pageSize))
}
