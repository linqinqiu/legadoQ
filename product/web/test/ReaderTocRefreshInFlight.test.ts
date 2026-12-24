import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { book, type Chapter, type ReadingProgress, type TocRefreshResult } from '../src/lib/api'
import type { OpenBook } from '../src/lib/openBook'
import { toast } from '../src/components/Toast'
import { useReaderTocMaintenance } from '../src/features/reader/hooks/useReaderTocMaintenance'

/**
 * 「刷新目录」的请求在途时，读者仍可继续翻章：刷新按钮在目录抽屉里点一下就发请求，
 * 不锁导航。回包到了之后必须按**回来的这一刻**读者所在的那一章在新目录里定位，
 * 不能再用发起时闭包里的 `chapterUrl` / `chapterIndex`——否则慢网络下读者刚翻到下一章，
 * 回包就把他拉回发起时那一章，随后保存进度也把阅读位置写回旧章。
 *
 * 这里用 SSR 渲染真实 hook，挂起 refreshToc 的 Promise，等请求发出后改当前章 URL ref
 * （ReaderScreen 每次渲染都写 `currentChapterUrlRef.current = chapter?.url ?? ''`），
 * 再放行回包，检查 goToChapter 收到的下标和会话快照里的 index。
 */

const oldChapters: Chapter[] = [
  { index: 0, title: '第一章', url: 'https://toc-live.example/c/0' },
  { index: 1, title: '第二章', url: 'https://toc-live.example/c/1' },
  { index: 2, title: '第三章', url: 'https://toc-live.example/c/2' },
]
// 刷新回来的目录：前面多了一章楔子，旧章 URL 原样保留。旧序号整体错位 +1。
const refreshedChapters: Chapter[] = [
  { index: 0, title: '楔子', url: 'https://toc-live.example/c/new' },
  ...oldChapters.map((chapter, index) => ({ ...chapter, index: index + 1 })),
]

const progress: ReadingProgress = {
  sourceId: 'toc-live', bookUrl: 'https://toc-live.example/book', chapterUrl: oldChapters[0].url,
  chapterIndex: 0, scrollPosition: 0, updatedAt: 1, positionEpoch: 1,
}

const makeBook = (): OpenBook => ({
  bookUrl: 'https://toc-live.example/book',
  details: { sourceId: 'toc-live', name: '目录刷新在途测试', tocUrl: 'https://toc-live.example/toc' },
  chapters: oldChapters,
  progress,
})

function installSessionStorage() {
  const data = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) },
      removeItem: (key: string) => { data.delete(key) },
    },
  })
  return {
    read: (key: string) => data.get(key),
    restore: () => {
      if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
      else delete (globalThis as { sessionStorage?: unknown }).sessionStorage
    },
  }
}

function installDeferredRefresh() {
  const originalRefresh = book.refreshToc
  const originalSuccess = toast.success
  const originalError = toast.error
  let resolveRefresh: ((value: TocRefreshResult) => void) | null = null
  book.refreshToc = () => new Promise<TocRefreshResult>(resolve => { resolveRefresh = resolve })
  toast.success = () => ''
  toast.error = () => ''
  return {
    resolve: (value: TocRefreshResult) => {
      if (!resolveRefresh) throw new Error('刷新请求尚未发出')
      resolveRefresh(value)
    },
    isInFlight: () => resolveRefresh !== null,
    restore: () => {
      book.refreshToc = originalRefresh
      toast.success = originalSuccess
      toast.error = originalError
    },
  }
}

type Harness = {
  getBook: () => OpenBook
  /** 模拟阅读器里另一条 setCurrentBook 更新（例如 onSaved 刚把新进度排进队列）。 */
  setBook: (next: OpenBook) => void
  currentChapterUrlRef: { current: string }
  goToChapter: number[]
  refresh: () => Promise<void>
  snapshot: () => { index?: number; book?: OpenBook } | null
}

function mountTocHook(): Harness {
  const initial = makeBook()
  let currentBook = initial
  const currentChapterUrlRef = { current: oldChapters[0].url }
  const flowTailRef = { current: [] as unknown[] }
  const flowHeadRef = { current: [] as unknown[] }
  const chapterBaseContentRef = { current: '' }
  const goToChapter: number[] = []
  let refresh: (() => Promise<void>) | null = null
  const noop = () => undefined

  function Fixture() {
    const maintenance = useReaderTocMaintenance({
      currentBook: initial,
      setCurrentBook: update => {
        currentBook = typeof update === 'function' ? update(currentBook) : update
      },
      chapterIndex: 0,
      goToChapter: index => { goToChapter.push(index) },
      setFlowKey: noop,
      setFlowTail: noop as never,
      setFlowHead: noop as never,
      setShelfTocRule: noop,
      forgetCachedContent: noop,
      clearPreload: noop,
      syncCacheStatus: noop,
      chapter: oldChapters[0],
      flowTailRef: flowTailRef as never,
      flowHeadRef: flowHeadRef as never,
      currentChapterUrlRef,
      chapterBaseContentRef,
      setContent: noop as never,
      setMediaUrl: noop as never,
      setLoadedChapterUrl: noop as never,
      setLoading: noop as never,
      setMessage: noop as never,
      setCachedChapterUrls: noop as never,
      setChapterWordCounts: noop as never,
    })
    refresh = maintenance.handleRefreshToc
    return null
  }

  renderToStaticMarkup(React.createElement(Fixture))
  if (!refresh) throw new Error('hook 应返回 handleRefreshToc')
  return {
    getBook: () => currentBook,
    setBook: next => { currentBook = next },
    currentChapterUrlRef,
    goToChapter,
    refresh,
    snapshot: () => {
      const raw = globalThis.sessionStorage.getItem('legado-open-book-v1')
      return raw ? JSON.parse(raw) as { index?: number; book?: OpenBook } : null
    },
  }
}

test('目录刷新在途时翻章：回包按用户当前章定位，不拉回发起时那一章', async () => {
  const refresh = installDeferredRefresh()
  const storage = installSessionStorage()
  try {
    const harness = mountTocHook()
    const inFlight = harness.refresh()
    assert.ok(refresh.isInFlight(), '刷新请求应已发出并处于挂起状态')

    // 请求在途：读者翻到第二章（ReaderScreen 渲染时同步更新这个 ref，闭包里的 chapterIndex 仍是 0）。
    harness.currentChapterUrlRef.current = oldChapters[1].url

    refresh.resolve({ chapters: refreshedChapters, tocUrl: 'https://toc-live.example/toc-new' })
    await inFlight

    assert.deepEqual(harness.goToChapter, [2], '应落到新目录里「第二章」的位置（新下标 2），而不是发起时第一章的新下标 1')
    assert.equal(harness.getBook().chapters.length, refreshedChapters.length, '目录本身应换成刷新回来的新目录')
    assert.equal(harness.snapshot()?.index, 2, '会话快照里的 index 也应是读者当前章的新下标')
  } finally {
    refresh.restore()
    storage.restore()
  }
})

test('目录刷新在途时已保存新进度：回包不把进度回退到发起时的快照', async () => {
  const refresh = installDeferredRefresh()
  const storage = installSessionStorage()
  try {
    const harness = mountTocHook()
    const inFlight = harness.refresh()

    // 请求在途：读者翻到第二章并保存成功，onSaved 把最新进度排进 currentBook。
    const newest: ReadingProgress = {
      ...progress, chapterUrl: oldChapters[1].url, chapterIndex: 1, updatedAt: 2, positionEpoch: 2,
    }
    harness.setBook({ ...makeBook(), progress: newest })
    harness.currentChapterUrlRef.current = oldChapters[1].url

    refresh.resolve({ chapters: refreshedChapters, tocUrl: 'https://toc-live.example/toc-new' })
    await inFlight

    const after = harness.getBook()
    assert.deepEqual(after.progress, newest, '回包合并不得把在途期间已保存的新进度覆盖回旧值')
    assert.equal(after.chapters.length, refreshedChapters.length, '目录本身仍应换成刷新回来的新目录')
    assert.equal(after.details.tocUrl, 'https://toc-live.example/toc-new', '新目录地址也应写入')
    assert.deepEqual(harness.goToChapter, [2], '应按读者当前章落到新目录的对应下标')
  } finally {
    refresh.restore()
    storage.restore()
  }
})
