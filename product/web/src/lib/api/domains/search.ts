/** 搜索、发现、书籍详情、目录、正文相关 API。 */
import { request } from '../client'
import { SingleFlight } from '../singleFlight'
import { withTokenQuery } from '../../accessToken'
import { putOfflineChapter, getOfflineChapter, preferOfflineFirst } from '../../offlineStorage'
import { bookKey } from '../../bookKey'
import type {
  BookDetails,
  BookSearchHit,
  Chapter,
  ChapterReview,
  ExploreTab,
  RssArticle,
  RssArticleContent,
  RssSourceSummary,
  SearchResult,
  SearchStreamEvent,
  TocRefreshResult,
} from '../types'

/** 搜索。 */
export const search = {
  /** 同步搜索：到点截断返回已搜到的部分。 */
  run: (
    keyword: string,
    sourceIds?: string[],
    signal?: AbortSignal,
  ) =>
    request<SearchResult[]>('/api/search', {
      method: 'POST',
      body: JSON.stringify({ keyword, sourceIds }),
      signal,
    }),
  /** 流式搜索：WebSocket，逐帧回调 SearchStreamEvent。 */
  stream: (
    keyword: string,
    sourceIds: string[] | undefined,
    onEvent: (event: SearchStreamEvent) => void,
    onError: (message: string) => void,
    onClose: () => void,
  ): WebSocket => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(withTokenQuery(`${protocol}//${location.host}/api/search/stream`))
    let reported = false
    socket.addEventListener('open', () => {
      queueMicrotask(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ keyword, sourceIds }))
        }
      })
    })
    socket.addEventListener('message', (event) => {
      try {
        onEvent(JSON.parse(event.data) as SearchStreamEvent)
      } catch {
        reported = true
        onError('搜索响应格式无效')
      }
    })
    socket.addEventListener('error', () => {
      if (!reported) {
        reported = true
        onError('搜索连接中断，请重试')
      }
    })
    socket.addEventListener('close', () => {
      if (!reported) onClose()
    })
    return socket
  },
}

/** 发现页。 */
export const explore = {
  list: () => request<ExploreTab[]>('/api/explore/sources'),
  run: (sourceId: string, url: string, page = 1, signal?: AbortSignal) =>
    request<SearchResult[]>('/api/explore', {
      method: 'POST',
      body: JSON.stringify({ sourceId, url, page }),
      signal,
    }),
}

/** 书籍详情。 */
export const book = {
  details: (sourceId: string, bookUrl: string, signal?: AbortSignal) =>
    request<BookDetails>('/api/books/details', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl }),
      signal,
    }),
  chapters: (sourceId: string, bookUrl: string, signal?: AbortSignal) =>
    request<Chapter[]>('/api/books/chapters', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl }),
      signal,
    }),
  /** 手动刷新目录：重取详情与目录，成功后同步新目录地址和缓存。 */
  // 连点两次「刷新目录」（或阅读器与书籍详情同时刷）只回源一次：force 刷新是幂等的，
  // 第二次点击等第一次的结果即可，别让服务端把同一本书的目录重切两遍、还各弹一条 toast。
  refreshToc: (sourceId: string, bookUrl: string, signal?: AbortSignal) =>
    tocFlight.join(
      bookKey(sourceId, bookUrl),
      flightSignal => request<TocRefreshResult>('/api/books/chapters', {
        method: 'POST',
        body: JSON.stringify({ sourceId, bookUrl, force: true }),
        signal: flightSignal,
      }),
      signal,
    ),
  content: (
    sourceId: string,
    chapterUrl: string,
    bookUrl?: string,
    signal?: AbortSignal,
    force = false,
  ) => {
    // 同一章在飞时复用同一个 Promise（跨组件实例）：阅读器首屏会同时有
    // 「主加载 / 续接窗口 / 相邻章预取」几路取同一章，各自发一次会让服务端
    // 串行回源三次（2026-12-05 真浏览器门禁量到 3 次 1 条地址）。
    // 键必须带 bookUrl：正文接口的入参含 bookUrl，同一 chapterUrl 在不同书下
    // 可以是不同正文（换源 URL 常相同）。少这一段就会把上一本书的在飞回包
    // 当成当前书的结果（R2-01 判据，`web/test/ChapterContentCache.test.ts`）。
    //
    // R3-02：复用不等于共享取消 —— 某个等待者 abort 只让它自己收到 AbortError，
    // 真正的那次网络请求要等所有等待者都走开才中止（`web/test/SingleFlight.test.ts`）。
    const key = `${sourceId}\u0000${bookUrl ?? ''}\u0000${chapterUrl}\u0000${force ? 1 : 0}`
    return contentFlight.join(key, async flightSignal => {
    try {
      // 离线优先：已明确断网时先拿本地正文，别先发一次注定失败的请求再回落（那一下就是加载态闪烁）。
      if (bookUrl && preferOfflineFirst(typeof navigator === 'undefined' ? undefined : navigator.onLine, force)) {
        const offlineFirst = await getOfflineChapter(sourceId, bookUrl, chapterUrl).catch(() => null)
        if (offlineFirst?.content) return { title: offlineFirst.title ?? undefined, content: offlineFirst.content }
      }
      const res = await request<{
        title?: string
        content: string
        mediaUrl?: string
      }>('/api/books/content', {
        method: 'POST',
        body: JSON.stringify({ sourceId, chapterUrl, bookUrl, ...(force ? { force: true } : {}) }),
        signal: flightSignal,
      })
      if (res?.content && bookUrl) {
        // 落离线池是后台动作：IndexedDB 不可用（无痕/测试环境）时不能变成未处理拒绝。
        void putOfflineChapter(sourceId, bookUrl, chapterUrl, res.title || null, res.content).catch(() => undefined)
      }
      return res
    } catch (err) {
      // 调用方主动中止（换章/关阅读器）不是「回源失败」：直接往上抛，
      // 别拿离线旧正文冒充成功，也别让离线库不可用的错误盖掉中止原因。
      if ((err as { name?: string })?.name === 'AbortError') throw err
      // 手动刷新（force）失败时要让调用方看到错误：拿 IndexedDB 里的旧正文当成功，
      // 用户会以为"刷新了还是这些字"，实际是回源失败。
      if (!force && bookUrl) {
        // 离线库读失败（无痕/测试环境）不能盖掉真正的网络错误。
        const offline = await getOfflineChapter(sourceId, bookUrl, chapterUrl).catch(() => null)
        if (offline && offline.content) {
          return { title: offline.title ?? undefined, content: offline.content }
        }
      }
      throw err
    }
    }, signal)
  },
  refreshChapters: (
    sourceId: string,
    bookUrl: string,
    chapterUrls: string[],
    signal?: AbortSignal,
  ) =>
    request<{
      refreshed: string[]
      failed: Array<{ chapterUrl: string; message: string }>
      remaining: number
    }>('/api/books/content-refresh', {
      method: 'POST',
      body: JSON.stringify({ sourceId, bookUrl, chapterUrls }),
      signal,
    }),
  /** 段评详情列表（S0/C-03，只读）。书源须配 ruleReview.detailListRule。 */
  reviews: (sourceId: string, url: string, page = 1, signal?: AbortSignal) =>
    request<ChapterReview[]>('/api/books/reviews', {
      method: 'POST',
      body: JSON.stringify({ sourceId, url, page }),
      signal,
    }),
}

/** 本书正文检索（已缓存章节正文）。 */
/** 正文在飞去重：key = sourceId + chapterUrl + force（R3-02：按等待者引用计数中止）。 */
const contentFlight = new SingleFlight()

/** 目录刷新同 key 合并：连点两次只回源一次（R3-03）。 */
const tocFlight = new SingleFlight()

export const bookSearch = {
  run: (
    sourceId: string,
    bookUrl: string,
    query: string,
    signal?: AbortSignal,
  ) =>
    request<BookSearchHit[]>(
      `/api/book-search?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&q=${encodeURIComponent(query)}`,
      { signal },
    ),
}

/** RSS 订阅源（手机「订阅」页）。 */
export const rss = {
  list: (query?: string, signal?: AbortSignal) =>
    request<RssSourceSummary[]>(
      `/api/rss/sources${query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`,
      { signal },
    ),
  add: (sources: string[]) =>
    request<{
      imported: number
      updated: number
      skipped: number
      errors: string[]
    }>('/api/rss/sources', {
      method: 'POST',
      body: JSON.stringify({ sources }),
    }),
  setEnabled: (sourceUrl: string, enabled: boolean) =>
    request<void>('/api/rss/sources/enabled', {
      method: 'POST',
      body: JSON.stringify({ sourceUrl, enabled }),
    }),
  remove: (sourceUrl: string) =>
    request<void>(
      `/api/rss/sources?sourceUrl=${encodeURIComponent(sourceUrl)}`,
      { method: 'DELETE' },
    ),
  tabs: (sourceUrl: string, signal?: AbortSignal) =>
    request<ExploreTab[]>(`/api/rss/tabs?sourceUrl=${encodeURIComponent(sourceUrl)}`, { signal }),
  articles: (sourceUrl: string, url: string, page = 1, signal?: AbortSignal) =>
    request<RssArticle[]>('/api/rss/articles', {
      method: 'POST',
      body: JSON.stringify({ sourceUrl, url, page }),
      signal,
    }),
  content: (sourceUrl: string, link: string, description = '', signal?: AbortSignal) =>
    request<RssArticleContent>('/api/rss/content', {
      method: 'POST',
      body: JSON.stringify({ sourceUrl, link, description }),
      signal,
    }),
}
