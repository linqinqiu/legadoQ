/** 阅读器、书架、笔记、缓存、分章规则、封面、本地书相关 API。 */
import { ApiRequestError, request, requestBlob, requestWithMeta } from '../client'
import { book } from './search'
import type {
  AchievementView,
  BackupImportSummary,
  BookshelfItem,
  BookshelfSourceSwitch,
  BookshelfWrite,
  BookNote,
  BookNoteWrite,
  BookSearchHit,
  Chapter,
  LocalBookImportResponse,
  ReadingLogEntry,
  ReadingProgress,
  ReplaceRule,
  ReplaceRuleImportResponse,
  ReplaceRulePreviewRequest,
  ReplaceRulePreviewResponse,
  SourceSummary,
  SourceSwitchResponse,
  SwitchImpact,
  TocRuleApplyResult,
  TocRuleList,
  LocalBookReparseResult,
} from '../types'

export type BookshelfUrlImportResult = {
  item: BookshelfItem
  outcome: 'added' | 'existing'
}

const BOOKSHELF_URL_IMPORT_OUTCOME_HEADER = 'X-Legado-Bookshelf-Import'

async function addBookFromUrl(
  url: string,
  sourceId?: string,
  signal?: AbortSignal,
): Promise<BookshelfUrlImportResult> {
  const { data, headers } = await requestWithMeta<BookshelfItem>('/api/bookshelf/from-url', {
    method: 'POST',
    body: JSON.stringify({
      url,
      ...(sourceId?.trim() ? { sourceId: sourceId.trim() } : {}),
    }),
    ...(signal ? { signal } : {}),
  })
  return {
    item: data,
    outcome: headers.get(BOOKSHELF_URL_IMPORT_OUTCOME_HEADER)?.trim().toLowerCase() === 'existing'
      ? 'existing'
      : 'added',
  }
}

/** 书架。 */
export const bookshelf = {
  list: async () => {
    try {
      const list = await request<BookshelfItem[]>('/api/bookshelf')
      return list
    } catch (err) {
      // 降级到本地快照
      throw err
    }
  },
  add: (book: BookshelfWrite) =>
    request<BookshelfItem>('/api/bookshelf', {
      method: 'POST',
      body: JSON.stringify(book),
    }),
  addFromUrl: async (url: string, sourceId?: string, signal?: AbortSignal) =>
    (await addBookFromUrl(url, sourceId, signal)).item,
  addFromUrlWithOutcome: (url: string, sourceId?: string, signal?: AbortSignal) =>
    addBookFromUrl(url, sourceId, signal),
  remove: (sourceId: string, bookUrl: string) =>
    request<void>(
      `/api/bookshelf?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
      { method: 'DELETE' },
    ),
  batchDelete: (books: Array<{ sourceId: string; bookUrl: string }>) =>
    request<{
      deleted: number
      total: number
      deletedBooks: Array<{ sourceId: string; bookUrl: string }>
      failed: number
      failedBooks: Array<{ sourceId: string; bookUrl: string }>
      error?: string
    }>('/api/bookshelf/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ books }),
    }),
  batchMoveToGroup: (
    books: Array<{ sourceId: string; bookUrl: string }>,
    groupId: number | null,
  ) =>
    request<{ moved: number; total: number }>('/api/bookshelf/batch-move-group', {
      method: 'POST',
      body: JSON.stringify({ books, groupId }),
    }),
  batchMarkAsRead: (
    books: Array<{ sourceId: string; bookUrl: string }>,
    isRead: boolean,
  ) =>
    request<{ marked: number; total: number }>('/api/bookshelf/batch-mark-read', {
      method: 'POST',
      body: JSON.stringify({ books, isRead }),
    }),
  cacheBook: (sourceId: string, bookUrl: string) =>
    request<{ status: string }>('/api/bookshelf/cache', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl }),
    }),
  cacheRange: (data: {
    sourceId: string
    bookUrl: string
    startIndex?: number
    endIndex?: number
    count?: number
  }) =>
    request<{ status: string }>('/api/bookshelf/cache', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getCachedChapters: (sourceId: string, bookUrl: string) =>
    request<{
      sourceId: string
      bookUrl: string
      cachedChapterUrls: string[]
      cachedCount: number
      totalChapters: number
      cachedWordCounts?: number[]
      /** 已缓存但不在当前目录里的章节；只有 tocKnown 为真时才可信。 */
      orphanChapters?: { chapterUrl: string; title?: string | null; chapterIndex?: number; wordCount?: number }[]
      tocKnown?: boolean
    }>(
      `/api/bookshelf/cached-chapters?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
    ),
  clearCacheData: (sourceId: string, bookUrl: string) =>
    request<void>(
      `/api/bookshelf/cache?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&clearData=true`,
      { method: 'DELETE' },
    ),
  cancelCache: (sourceId: string, bookUrl: string) =>
    request<void>(
      `/api/bookshelf/cache?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
      { method: 'DELETE' },
    ),
  setCompleted: (sourceId: string, bookUrl: string, completed: boolean) =>
    request<BookshelfItem>('/api/bookshelf/status', {
      method: 'PUT',
      body: JSON.stringify({ sourceId, bookUrl, completed }),
    }),
  updateInfo: (data: {
    sourceId: string
    bookUrl: string
    name: string
    author?: string
    coverUrl?: string
  }) =>
    request<BookshelfItem>('/api/bookshelf/info', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  /** 换源：响应里除了书，还带回「旧章 → 新章」匹配统计与笔记搬迁结果（P0-1）。 */
  switchSource: (value: BookshelfSourceSwitch) =>
    request<SourceSwitchResponse>('/api/bookshelf/switch-source', {
      method: 'POST',
      body: JSON.stringify(value),
    }),
  /** 换源前的影响面：切换会从旧书源删掉笔记 / 书签 / 进度 / 缓存，界面据此先披露。 */
  switchImpact: (sourceId: string, bookUrl: string) =>
    request<SwitchImpact>(
      `/api/bookshelf/switch-impact?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
    ),
}

/** 分组。 */
export const bookshelfGroups = {
  list: () => request<Array<{ id: number; name: string; bookCount: number }>>(
    '/api/bookshelf/groups',
  ),
  create: (name: string) =>
    request<{ id: number; name: string; bookCount: number }>(
      '/api/bookshelf/groups',
      { method: 'POST', body: JSON.stringify({ name }) },
    ),
  remove: (id: number) =>
    request<void>(`/api/bookshelf/groups/${id}`, { method: 'DELETE' }),
  setBookGroup: (sourceId: string, bookUrl: string, groupId: number) =>
    request<BookshelfItem>('/api/bookshelf/group', {
      method: 'PUT',
      body: JSON.stringify({ sourceId, bookUrl, groupId }),
    }),
}

/** 阅读进度。 */

/**
 * G1-02 · S4 观测：409 之后仍以本端为准重写，等于「覆盖别人刚写的进度」。
 * 这里只把两边的差记下来，**不改判据** —— 先看这种覆盖到底多久发生一次、是不是真的
 * 每次都往「旧」的方向覆盖，再决定要不要让重试放弃写入（dry-run → on）。
 */
export type OverwriteSample = {
  /** 同一章才是「覆盖进度」，换章属于正常跳章。 */
  scope: 'same-chapter' | 'other-chapter'
  /** 同一章内：本端更大=forward（正常续读），更小=backward（可疑：旧写覆盖新写）。 */
  direction: 'forward' | 'backward' | 'same' | 'other-chapter'
  /** 同一章内 scrollPosition 差（负数代表本端更靠前）。 */
  delta: number
}

export function describeOverwrite(
  incoming: { chapterIndex: number; scrollPosition: number },
  server: { chapterIndex: number; scrollPosition: number },
): OverwriteSample {
  const delta = Number((incoming.scrollPosition - server.scrollPosition).toFixed(4))
  if (incoming.chapterIndex !== server.chapterIndex) {
    return { scope: 'other-chapter', direction: 'other-chapter', delta }
  }
  const direction = delta > 0.001 ? 'forward' : delta < -0.001 ? 'backward' : 'same'
  return { scope: 'same-chapter', direction, delta }
}

export const progress = {
  get: (sourceId: string, bookUrl: string, signal?: AbortSignal) =>
    request<ReadingProgress | undefined>(
      `/api/reading-progress?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
      { signal },
    ),
  save: async (
    sourceId: string,
    bookUrl: string,
    chapterUrl: string,
    chapterIndex: number,
    scrollPosition: number,
    position?: {
      charOffset?: number
      paragraphAnchor?: string | null
      positionChecksum?: string | null
    },
    /** G1-03：写前读到的版本号；带上即发 If-Match 乐观锁。 */
    epoch?: number,
  ) => {
    let progressItem = {
      sourceId,
      bookUrl,
      chapterUrl,
      chapterIndex,
      scrollPosition,
      ...(position
        ? {
            ...(position.charOffset != null ? { charOffset: position.charOffset } : {}),
            paragraphAnchor: position.paragraphAnchor ?? null,
            positionVersion: 1,
            positionChecksum: position.positionChecksum ?? null,
          }
        : {}),
      updatedAt: Date.now(),
    }
    const put = (expected?: number) =>
      request<ReadingProgress>('/api/reading-progress', {
        method: 'PUT',
        body: JSON.stringify(progressItem),
        keepalive: true,
        headers: expected == null ? undefined : { 'If-Match': `"${expected}"` },
      })

    try {
      return await put(epoch)
    } catch (err) {
      // 活动会话以本端为准：409 说明别人先写过。先重取当前进度和当前目录，把用户正在读的
      // chapterUrl 重新定位到当前章序，再带最新 epoch 重试一次；目录缺失/重复或请求失败时
      // 不猜测章序、不盲目重试，直接抛出原始 409。chapter 引用被服务端拒绝的 409 同样不重试。
      if (!(err instanceof ApiRequestError) || err.status !== 409) throw err
      const conflict = err.details as { code?: string; current?: ReadingProgress } | undefined
      if (conflict?.code && conflict.code !== 'progress_conflict') throw err
      let latest: ReadingProgress | undefined
      let chapters: Chapter[]
      try {
        ;[latest, chapters] = await Promise.all([
          progress.get(sourceId, bookUrl),
          book.chapters(sourceId, bookUrl),
        ])
      } catch {
        throw err
      }
      if (!latest || typeof latest.positionEpoch !== 'number') throw err
      const matches = chapters.filter(chapter => chapter.url === progressItem.chapterUrl)
      if (matches.length !== 1) throw err
      progressItem = { ...progressItem, chapterIndex: matches[0].index, updatedAt: Date.now() }
      // 观测一条：本次 409 冲突长什么样（换章 / 往前 / 往回）。
      // console.info 只传一个字符串：对象文本的格式各 Chromium 版本不一，探针只解析我们自己拼的串。
      const sample = describeOverwrite(progressItem, latest)
      console.info(`progress-conflict-overwrite ${JSON.stringify({ ...sample, serverEpoch: latest.positionEpoch })}`)
      return await put(latest.positionEpoch)
    }
  },
}

/** 阅读记录。 */
export const readingLog = {
  list: (days = 30, signal?: AbortSignal) =>
    request<ReadingLogEntry[]>(`/api/reading-log?days=${days}`, { signal }),
  add: (entry: {
    sourceId: string
    bookUrl: string
    bookName?: string
    chapterIndex?: number
      chapterUrl?: string
    seconds: number
  }) =>
    request<ReadingLogEntry>('/api/reading-log', {
      method: 'POST',
      body: JSON.stringify(entry),
    }),
  /** 清空全部阅读记录（设置里的「清除统计」），只删统计，不碰进度与书架。 */
  clear: () => request<{ removed: number }>('/api/reading-log', { method: 'DELETE' }),
}

/** 阅读成就（服务端口径）：全时段聚合七项指标，只读。 */
export const achievements = {
  list: (signal?: AbortSignal) => request<AchievementView[]>('/api/achievements', { signal }),
}

/** 笔记 / 划线。 */
export const notes = {
  list: (sourceId: string, bookUrl: string, signal?: AbortSignal) =>
    request<BookNote[]>(
      `/api/notes?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
      { signal },
    ),
  add: (write: BookNoteWrite) =>
    request<BookNote>('/api/notes', {
      method: 'POST',
      body: JSON.stringify(write),
    }),
  update: (id: number, note: string) =>
    request<void>(`/api/notes/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ note }),
    }),
  remove: (id: number) =>
    request<void>(`/api/notes/${id}`, { method: 'DELETE' }),
}

/** 离线缓存（书架章节缓存）。 */
export const cache = {
  book: (sourceId: string, bookUrl: string) =>
    request<{ status: string }>('/api/bookshelf/cache', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl }),
    }),
  range: (data: {
    sourceId: string
    bookUrl: string
    startIndex?: number
    endIndex?: number
    count?: number
  }) =>
    request<{ status: string }>('/api/bookshelf/cache', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getCachedChapters: (sourceId: string, bookUrl: string) =>
    request<{
      sourceId: string
      bookUrl: string
      cachedChapterUrls: string[]
      cachedCount: number
      totalChapters: number
      cachedWordCounts?: number[]
      /** 已缓存但不在当前目录里的章节；只有 tocKnown 为真时才可信。 */
      orphanChapters?: { chapterUrl: string; title?: string | null; chapterIndex?: number; wordCount?: number }[]
      tocKnown?: boolean
    }>(
      `/api/bookshelf/cached-chapters?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
    ),
  /** 目录之外的旧缓存章正文（清理缓存前先存档）。只读，服务端不删缓存也不改目录。 */
  cachedChapterExport: (sourceId: string, bookUrl: string, limit = 50) =>
    request<{
      sourceId: string
      bookUrl: string
      tocKnown?: boolean
      truncated?: boolean
      chapters?: { chapterUrl: string; title: string; chapterIndex?: number; content?: string }[]
    }>(
      `/api/bookshelf/cached-chapters/export?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&limit=${limit}`,
    ),
  /** 整本导出：按目录顺序取已缓存章节，服务端直接给 EPUB / TXT 二进制。 */
  /** 一本书的划线 / 想法导出；服务端按章序生成，前端只负责把字节存下来。 */
  notesExport: (sourceId: string, bookUrl: string, format: 'md' | 'txt' = 'md') =>
    requestBlob(
      `/api/notes/export?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&format=${format}`,
    ),
  bookExport: (sourceId: string, bookUrl: string, format: 'epub' | 'txt' = 'epub') =>
    requestBlob(
      `/api/bookshelf/export?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&format=${format}`,
    ),
  clearData: (sourceId: string, bookUrl: string) =>
    request<void>(
      `/api/bookshelf/cache?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&clearData=true`,
      { method: 'DELETE' },
    ),
  cancel: (sourceId: string, bookUrl: string) =>
    request<void>(
      `/api/bookshelf/cache?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`,
      { method: 'DELETE' },
    ),
}

/** 分章规则。 */
export const tocRules = {
  list: () => request<TocRuleList>('/api/books/toc-rules'),
  applyBackup: () =>
    request<TocRuleApplyResult>('/api/books/toc-rules/apply-backup', {
      method: 'POST',
    }),
  reset: () =>
    request<{ cleared: boolean; total: number }>('/api/books/toc-rules/reset', {
      method: 'POST',
    }),
  toggle: (key: string, enable: boolean) =>
    request<{ id: number; name: string; enable: boolean }>(
      '/api/books/toc-rules/toggle',
      { method: 'POST', body: JSON.stringify({ key, enable }) },
    ),
  save: (rule: {
    key?: string
    name: string
    rule: string
    example?: string
    enable: boolean
  }) =>
    request<{
      id: number
      name: string
      rule: string
      enable: boolean
      total: number
    }>('/api/books/toc-rules/save', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  delete: (key: string) =>
    request<{ removed: boolean; total: number }>(
      '/api/books/toc-rules/delete',
      { method: 'POST', body: JSON.stringify({ key, enable: true }) },
    ),
  reparse: (sourceId: string, bookUrl: string, ruleKey: string) =>
    request<LocalBookReparseResult>('/api/books/reparse-local', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl, ruleKey }),
    }),
}

/** 本地书。 */
export const localBooks = {
  import: async (files: File[], tocRule?: string) => {
    const formData = new FormData()
    for (const file of files) {
      formData.append('file', file, file.name)
    }
    return request<LocalBookImportResponse>(
      `/api/bookshelf/import-local${tocRule && tocRule !== 'auto' ? `?tocRule=${encodeURIComponent(tocRule)}` : ''}`,
      { method: 'POST', body: formData },
    )
  },
}

/** 封面代理。 */
export const cover = {
  /** 封面 key → 同源地址（服务端按 key 落盘缓存的那一份）。
   *
   * 与 `proxy` 分工别混：`key` 收的是**库里的封面键**（可能含 `?`），一直编码成
   * `/api/covers/<key>`；`proxy` 收的是**外域完整 URL**，非 http(s) 原样返回。
   * 拆域时把两者合并会静默改掉封面地址（`api.cover('covers/b1?x=1')` 会变成原样返回）。
   */
  key: (key: string) => `/api/covers/${encodeURIComponent(key)}`,
  proxy: (url: string, referer?: string) => {
    if (!/^https?:\/\//i.test(url)) return url
    const params = new URLSearchParams({ url })
    if (referer) params.set('referer', referer)
    return `/api/covers/proxy?${params.toString()}`
  },
  refresh: (url: string, page?: string) =>
    request<{ key: string; contentType: string }>(
      `/api/book/image/refresh?url=${encodeURIComponent(url)}${page ? `&page=${encodeURIComponent(page)}` : ''}`,
      { method: 'POST' },
    ),
}

/** 书籍正文/条目配图代取。 */
export const bookImage = {
  url: (url: string, page?: string, version?: string, sourceId?: string) => {
    if (!/^https?:\/\//i.test(url)) return url
    const params = new URLSearchParams({ url })
    if (page) params.set('page', page)
    if (version) params.set('v', version)
    if (sourceId) params.set('sourceId', sourceId)
    return `/api/book/image?${params.toString()}`
  },
}

/** 媒体流式代理。 */
export const bookMedia = {
  url: (url: string, referer?: string) => {
    if (!/^https?:\/\//i.test(url)) return url
    const params = new URLSearchParams({ url })
    if (referer) params.set('referer', referer)
    return `/api/book/media?${params.toString()}`
  },
}

/** 替换净化规则。 */
export const replaceRules = {
  list: (params?: { q?: string; group?: string; scope?: string }) => {
    const sp = new URLSearchParams()
    if (params?.q) sp.set('q', params.q)
    if (params?.group) sp.set('group', params.group)
    if (params?.scope) sp.set('scope', params.scope)
    const qs = sp.toString()
    return request<ReplaceRule[]>(`/api/replace-rules${qs ? `?${qs}` : ''}`)
  },
  get: (id: string) =>
    request<ReplaceRule>(`/api/replace-rules/${encodeURIComponent(id)}`),
  create: (rule: Partial<ReplaceRule>) =>
    request<ReplaceRule>('/api/replace-rules', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  update: (id: string, rule: Partial<ReplaceRule>) =>
    request<ReplaceRule>(`/api/replace-rules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(rule),
    }),
  remove: (id: string) =>
    request<void>(`/api/replace-rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  removeBatch: (ids: string[]) =>
    request<{ deleted: number }>('/api/replace-rules/delete-batch', {
      method: 'POST',
      body: JSON.stringify(ids),
    }),
  toggle: (ids: string[], enabled: boolean) =>
    request<{ updated: number }>('/api/replace-rules/toggle', {
      method: 'POST',
      body: JSON.stringify({ ids, enabled }),
    }),
  importText: (text: string) =>
    request<ReplaceRuleImportResponse>('/api/replace-rules/import', {
      method: 'POST',
      body: text,
    }),
  importUrl: (url: string) =>
    request<ReplaceRuleImportResponse>('/api/replace-rules/import', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  preview: (req: ReplaceRulePreviewRequest) =>
    request<ReplaceRulePreviewResponse>('/api/replace-rules/preview', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
}

/** TTS 朗读。 */
export const tts = {
  voices: () => request<Array<{
    id: string
    name: string
    lang: string
    gender: string
    localeName: string
    engine: string
    description?: string
  }>>('/api/tts/voices'),
  createSession: (signal?: AbortSignal) =>
    request<{
      sessionId: string
      audioUrl: string
      eventsUrl: string
    }>('/api/tts/session', { method: 'POST', body: '{}', signal }),
  appendChunk: (sessionId: string, chunk: {
    text: string
    chapterIndex: number
    paragraphIndex: number
    engine: string
    voice: string
    rate: number
    pitch: number
    customUrl?: string
    customHeader?: string
    customMethod?: string
    customBody?: string
  }) =>
    request<{ accepted: boolean }>(
      `/api/tts/session/${encodeURIComponent(sessionId)}/chunks`,
      { method: 'POST', body: JSON.stringify(chunk) },
    ),
  control: (sessionId: string, action: 'pause' | 'resume' | 'stop') =>
    request<{ accepted: boolean }>(
      `/api/tts/session/${encodeURIComponent(sessionId)}/control`,
      { method: 'POST', body: JSON.stringify({ action }) },
    ),
  delete: (sessionId: string) =>
    request<void>(`/api/tts/session/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  speak: async (req: {
    text: string
    voice?: string
    rate?: number
    pitch?: number
    engine?: string
    customUrl?: string
    customHeader?: string
    customMethod?: string
    customBody?: string
  }): Promise<Blob> =>
    requestBlob('/api/tts/speak', { method: 'POST', body: JSON.stringify(req) }),
}
