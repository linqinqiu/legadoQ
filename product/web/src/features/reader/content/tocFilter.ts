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

/**
 * 目录倒序在会话之间记住（2026-12-05）：`ReaderCatalog` 之前只在组件里 useState，
 * 关掉阅读器就回到正序。单列成可注入 storage 的纯函数，便于在 node:test 里断言
 * 「没有 storage / storage 抛错 / 脏值」都不把阅读器弄崩。
 */
export const TOC_REVERSE_STORAGE_KEY = 'legado-reader-toc-reverse'

export function parseTocReverse(raw: string | null): boolean {
  return raw === '1' || raw === 'true'
}

type Reader = { getItem(key: string): string | null }
type Writer = { setItem(key: string, value: string): void }

export function readStoredTocReverse(storage?: Reader | null): boolean {
  try {
    return parseTocReverse(storage?.getItem(TOC_REVERSE_STORAGE_KEY) ?? null)
  } catch {
    return false
  }
}

export function storeTocReverse(reverse: boolean, storage?: Writer | null): void {
  try {
    storage?.setItem(TOC_REVERSE_STORAGE_KEY, reverse ? '1' : '0')
  } catch {
    // 隐私模式 / 配额满：记不住不影响这一次的显示顺序。
  }
}
