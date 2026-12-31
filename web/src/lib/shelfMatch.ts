import { cleanAuthor, cleanTitle } from './searchFilters'

/** 书架上的一条（只取匹配要用的字段）。 */
export type ShelfMatchItem = {
  sourceId: string
  bookUrl: string
  name: string
  author?: string | null
}

/** 详情里这本书（只取匹配要用的字段）。 */
export type ShelfMatchBook = {
  sourceId: string
  bookUrl: string
  name: string
  author?: string | null
}

/** 形似书名、实际不可用的占位名：拿它做回退匹配会把不相干的书认成同一本。 */
const SENTINEL_TITLES = new Set(['未命名书籍', '未知书名', ''])

/**
 * 详情里这本书是否已经在那排书架上。
 *
 * 两条口径：①同一副本 = 书源 + 书地址都相同（最可靠，多路源各是一份）；
 * ②不同源但同一本书 = 书名与作者清洗后都相同（换源之后仍要认得出是同一本）。
 * ②只在书名真实存在时才算 —— 书名缺失时 `cleanTitle` 返回空串，若拿空串比较，
 * 任何一本「作者为空的书」都会被认成同一本，详情里就会显示「已在书架」并禁用加入按钮。
 */
export function isSameBookOnShelf(item: ShelfMatchItem, book: ShelfMatchBook): boolean {
  if (item.sourceId === book.sourceId && item.bookUrl === book.bookUrl) return true
  const title = cleanTitle(item.name).toLowerCase()
  const detailTitle = cleanTitle(book.name).toLowerCase()
  if (SENTINEL_TITLES.has(title) || SENTINEL_TITLES.has(detailTitle)) return false
  if (title !== detailTitle) return false
  return (cleanAuthor(item.author ?? undefined) || '').toLowerCase() === (cleanAuthor(book.author ?? undefined) || '').toLowerCase()
}
