import type { BookSearchHit } from '../../lib/api'

export type BookSearchScope = 'all' | 'chapter'

export const BOOK_SEARCH_SCOPE_STORAGE_KEY = 'legado.reader.bookSearchScope'

type ScopeStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): ScopeStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function parseBookSearchScope(raw: string | null | undefined): BookSearchScope {
  return raw === 'chapter' ? 'chapter' : 'all'
}

export function readBookSearchScope(
  storage: Pick<Storage, 'getItem'> | null = defaultStorage(),
): BookSearchScope {
  if (!storage) return 'all'
  try {
    return parseBookSearchScope(storage.getItem(BOOK_SEARCH_SCOPE_STORAGE_KEY))
  } catch {
    return 'all'
  }
}

export function writeBookSearchScope(
  scope: BookSearchScope,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(BOOK_SEARCH_SCOPE_STORAGE_KEY, scope)
  } catch {
    return
  }
}

export function filterBookSearchHits(
  hits: readonly BookSearchHit[],
  scope: BookSearchScope,
  currentChapterIndex: number,
): BookSearchHit[] {
  if (scope === 'all') return [...hits]
  return hits.filter(hit => hit.chapterIndex === currentChapterIndex)
}
