import type { OpenBook } from './openBook'

export type ReaderSnapshot = { book: OpenBook; index: number }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isOptionalNullableString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string'

const isOptionalNullableNumber = (value: unknown): boolean =>
  value === undefined || value === null || isFiniteNumber(value)

function isValidAlternateSource(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.sourceId !== 'string' || typeof value.name !== 'string' || typeof value.bookUrl !== 'string') return false
  if (!isOptionalNullableString(value.author) || !isOptionalNullableString(value.coverUrl)) return false
  if (!isOptionalNullableString(value.intro) || !isOptionalNullableString(value.kind)) return false
  if (!isOptionalNullableString(value.wordCount) || !isOptionalNullableString(value.lastChapter)) return false
  return isOptionalNullableNumber(value.sourceType)
}

function isValidDetails(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.sourceId !== 'string' || !value.sourceId.trim()) return false
  if (typeof value.name !== 'string') return false
  if (typeof value.tocUrl !== 'string') return false
  if (!isOptionalNullableString(value.author) || !isOptionalNullableString(value.intro)) return false
  if (!isOptionalNullableString(value.coverUrl) || !isOptionalNullableString(value.kind)) return false
  if (!isOptionalNullableString(value.wordCount) || !isOptionalNullableString(value.lastChapter)) return false
  if (!isOptionalNullableString(value.imageStyle) || !isOptionalNullableNumber(value.sourceType)) return false
  if (value.alternateSources !== undefined && value.alternateSources !== null) {
    if (!Array.isArray(value.alternateSources) || !value.alternateSources.every(isValidAlternateSource)) return false
  }
  return true
}

function isValidChapter(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.index !== 'number' || !Number.isSafeInteger(value.index) || value.index < 0) return false
  if (typeof value.title !== 'string' || typeof value.url !== 'string') return false
  if (value.isVolume !== undefined && typeof value.isVolume !== 'boolean') return false
  if (value.isVolume !== true && !value.url.trim()) return false
  return true
}

function isValidProgress(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.sourceId !== 'string' || typeof value.bookUrl !== 'string') return false
  if (typeof value.chapterUrl !== 'string') return false
  if (typeof value.chapterIndex !== 'number' || !Number.isSafeInteger(value.chapterIndex) || value.chapterIndex < 0) return false
  if (!isFiniteNumber(value.scrollPosition) || !isFiniteNumber(value.updatedAt)) return false
  if (!isOptionalNullableNumber(value.charOffset) || !isOptionalNullableString(value.paragraphAnchor)) return false
  if (!isOptionalNullableNumber(value.positionVersion) || !isOptionalNullableString(value.positionChecksum)) return false
  return isOptionalNullableNumber(value.positionEpoch)
}

/**
 * 解析 sessionStorage 里的阅读器快照。
 *
 * 浏览器刷新/恢复标签页时会拿到上次写下的 JSON；目录为空、历史格式残缺或手改过的数据
 * 都不能直接塞进 ReaderScreen（否则 `chapters[chapterIndex]` 为 undefined，整屏崩掉）。
 * 这里只做结构校验：合法就原样返回，不补字段、不改数据。
 */
export function parseReaderSnapshot(raw: string | null | undefined): ReaderSnapshot | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (typeof parsed.index !== 'number' || !Number.isSafeInteger(parsed.index) || parsed.index < 0) return null
  if (!isRecord(parsed.book)) return null
  const book = parsed.book
  if (typeof book.bookUrl !== 'string' || !book.bookUrl.trim()) return null
  if (!isValidDetails(book.details)) return null
  if (!Array.isArray(book.chapters) || book.chapters.length === 0) return null
  if (!book.chapters.every(isValidChapter)) return null
  if (book.progress !== undefined && !isValidProgress(book.progress)) return null
  if (parsed.index >= book.chapters.length) return null
  return parsed as ReaderSnapshot
}
