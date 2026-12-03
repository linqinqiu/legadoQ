import type { Chapter } from '../../../lib/api'

/**
 * 目录搜索与倒序的纯函数版本（R2 审计补齐：原逻辑内联在 `ReaderCatalog` 里，没有判据）。
 *
 * 契约：
 * - 查询去首尾空白后不区分大小写匹配标题；
 * - 纯数字当成章号：`100` 命中 index 99（第 100 章）或 100（同号标题的另一种口径），
 *   和「第 100 章」这类标题里的数字无关——标题命中仍走 includes；
 * - 空查询返回原数组（不复制）；
 * - 倒序只改显示顺序，章节对象的 index/url 不变，跳转仍用原始 index。
 */
export function filterToc(chapters: Chapter[], query: string): Chapter[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return chapters
  const numQuery = /^\d+$/.test(needle) ? parseInt(needle, 10) : null
  return chapters.filter(item => {
    if (item.title.toLowerCase().includes(needle)) return true
    if (numQuery !== null && (item.index === numQuery - 1 || item.index === numQuery)) return true
    return false
  })
}

export function orderToc(chapters: Chapter[], reverse: boolean): Chapter[] {
  return reverse ? chapters.slice().reverse() : chapters
}
