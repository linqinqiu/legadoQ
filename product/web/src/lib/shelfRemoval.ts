import { api } from './api'
import { clearOfflineBook } from './offlineStorage'

export type ShelfBookIdentifier = {
  sourceId: string
  bookUrl: string
}

type BatchDeleteResponse = {
  deleted: number
  total: number
  deletedBooks?: ShelfBookIdentifier[]
  failed?: number
  failedBooks?: ShelfBookIdentifier[]
  error?: string
}

type ShelfRemovalDependencies = {
  remove: (sourceId: string, bookUrl: string) => Promise<unknown>
  batchDelete: (books: ShelfBookIdentifier[]) => Promise<BatchDeleteResponse>
  clearOffline: (sourceId: string, bookUrl: string) => Promise<number>
}

const defaults: ShelfRemovalDependencies = {
  remove: (sourceId, bookUrl) => api.removeFromBookshelf(sourceId, bookUrl),
  batchDelete: books => api.batchDeleteBooks(books),
  clearOffline: clearOfflineBook,
}

export type OfflineCleanupFailure = ShelfBookIdentifier & {
  error: unknown
}

export type ShelfRemovalResult = {
  offlineDeleted: number
  offlineFailures: OfflineCleanupFailure[]
}

export type BatchShelfRemovalResult = ShelfRemovalResult & {
  remote: BatchDeleteResponse
  deletedBooks: ShelfBookIdentifier[]
}

const bookIdentity = (book: ShelfBookIdentifier) => `${book.sourceId}\0${book.bookUrl}`

const uniqueBooks = (books: ShelfBookIdentifier[]) => {
  const seen = new Set<string>()
  return books.filter(book => {
    const key = bookIdentity(book)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const clearBooks = async (
  books: ShelfBookIdentifier[],
  deps: ShelfRemovalDependencies,
): Promise<ShelfRemovalResult> => {
  let offlineDeleted = 0
  const offlineFailures: OfflineCleanupFailure[] = []
  for (const book of uniqueBooks(books)) {
    try {
      offlineDeleted += await deps.clearOffline(book.sourceId, book.bookUrl)
    } catch (error) {
      offlineFailures.push({ ...book, error })
    }
  }
  return { offlineDeleted, offlineFailures }
}

/**
 * 单本移出书架。远端删除失败时直接抛错，本地正文保持不动；
 * 远端成功后，本地 IndexedDB 的失败只作为清理结果返回，方便界面如实提示。
 */
export async function removeBookFromShelfAndDevice(
  sourceId: string,
  bookUrl: string,
  overrides: Partial<ShelfRemovalDependencies> = {},
): Promise<ShelfRemovalResult> {
  const deps = { ...defaults, ...overrides }
  await deps.remove(sourceId, bookUrl)
  return clearBooks([{ sourceId, bookUrl }], deps)
}

/**
 * 批量移出书架。只清理服务端明确列为已删除的书；
 * 旧服务端若没有返回 `deletedBooks`，只有在整批零失败时才清理，避免误删仍在书架上的离线正文。
 */
export async function batchRemoveBooksFromShelfAndDevice(
  books: ShelfBookIdentifier[],
  overrides: Partial<ShelfRemovalDependencies> = {},
): Promise<BatchShelfRemovalResult> {
  const deps = { ...defaults, ...overrides }
  const requested = uniqueBooks(books)
  const remote = await deps.batchDelete(requested)
  const requestedKeys = new Set(requested.map(bookIdentity))
  const deletedBooks = remote.deletedBooks
    ? uniqueBooks(remote.deletedBooks.filter(book => requestedKeys.has(bookIdentity(book))))
    : (remote.deleted === requested.length && (remote.failed ?? 0) === 0 && !remote.error
        ? requested
        : [])
  const cleanup = await clearBooks(deletedBooks, deps)
  return { remote, deletedBooks, ...cleanup }
}
