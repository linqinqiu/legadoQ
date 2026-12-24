import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { type Chapter, tocRules, book } from '../../../lib/api'
import type { OpenBook } from '../../../lib/openBook'
import { toast } from '../../../components/Toast'
import { warmContentImages } from '../content/contentImages'
import { resolveRefreshedIndex } from '../core/refreshedTocIndex'
import { TocRefreshRunner } from '../core/tocRefresh'
import { isSameBookIdentity } from '../content/staleBookWriteGuard'

/** 续接窗（`flowHead` / `flowTail`）里的一项：章节 + 已取到的正文。 */
type FlowEntry = { chapter: Chapter; content: string }

/**
 * 目录与正文维护：目录变了之后要一次性换掉的一整套东西。
 *
 * 从 `ReaderScreen.tsx` 整段搬来（纯搬运，逻辑未改）。四件事都属于同一类：
 * 章节表 / 续接窗 / 预载缓存 / 会话缓存 / 缓存状态 **任何一项漏换，读者就会读到错章或旧正文**，
 * 所以它们必须待在同一处、改的时候一起改。
 */
export type ReaderTocMaintenanceDeps = {
  currentBook: OpenBook
  /** 传 useState 的 setter：回包要和「此刻已排队的最新状态」合并，不能整份覆盖。 */
  setCurrentBook: Dispatch<SetStateAction<OpenBook>>
  chapterIndex: number
  /** A3-2：换章唯一入口（自愈时把越界下标夹回来）。不再直接把 setState 传进来。 */
  goToChapter: (index: number) => void
  setFlowKey: (key: string) => void
  setFlowTail: (tail: FlowEntry[]) => void
  setFlowHead: (head: FlowEntry[]) => void
  setShelfTocRule: (rule: string) => void
  /** 忘掉某一章的预取缓存（按当前书籍身份，不误删别本书同 URL 的缓存）。 */
  forgetCachedContent: (url: string) => void
  clearPreload: () => void
  syncCacheStatus: () => void
  /** 当前章（`currentBook.chapters[chapterIndex]`）。 */
  chapter: Chapter | undefined
  flowTailRef: MutableRefObject<FlowEntry[]>
  flowHeadRef: MutableRefObject<FlowEntry[]>
  /** 「这一章还是不是当前章」的判断必须用 ref：闭包里的 chapter 是发起请求那一刻的。 */
  currentChapterUrlRef: MutableRefObject<string>
  /** AI 覆盖前的本章原始正文，撤销时用。 */
  chapterBaseContentRef: MutableRefObject<string>
  setContent: (content: string) => void
  setMediaUrl: (url: string | null) => void
  setLoadedChapterUrl: (url: string) => void
  setLoading: (loading: boolean) => void
  setMessage: (message: string) => void
  setCachedChapterUrls: (updater: (prev: Set<string>) => Set<string>) => void
  setChapterWordCounts: (updater: (prev: ReadonlyMap<string, number>) => ReadonlyMap<string, number>) => void
}

export function useReaderTocMaintenance({
  currentBook,
  setCurrentBook,
  chapterIndex,
  goToChapter,
  setFlowKey,
  setFlowTail,
  setFlowHead,
  setShelfTocRule,
  forgetCachedContent,
  clearPreload,
  syncCacheStatus,
  chapter,
  flowTailRef,
  flowHeadRef,
  currentChapterUrlRef,
  chapterBaseContentRef,
  setContent,
  setMediaUrl,
  setLoadedChapterUrl,
  setLoading,
  setMessage,
  setCachedChapterUrls,
  setChapterWordCounts,
}: ReaderTocMaintenanceDeps) {
  /** 异步目录/正文维护回写前核对当前书籍；同一 chapterUrl 可能属于不同书。 */
  const currentBookIdentityRef = useRef({ sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl })
  currentBookIdentityRef.current = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }
  /** 异步维护回包要落在**此刻**的书籍快照上，不能用发起请求时闭包里的 `currentBook`。 */
  const currentBookRef = useRef(currentBook)
  currentBookRef.current = currentBook
  /** 「刷新目录」一次只有一个在飞请求；连点/关阅读器时前一次真中止（R3 取消语义）。 */
  const tocRefresh = useRef<TocRefreshRunner<{ chapters: Chapter[]; tocUrl: string }> | null>(null)
  // 书换了也要中止：同一本阅读器实例可能直接换成另一本（换源/从详情页开新书），
  // 上一次「刷新目录」的回包不能写进新书。`\u0000` 只用于比较，不会出现在 URL 里。
  const bookIdentityToken = `${currentBook.details.sourceId}\u0000${currentBook.bookUrl}`
  useEffect(() => () => tocRefresh.current?.abort(), [bookIdentityToken])

  /**
   * 换一条目录规则重切这本本地书（用户 2026-10-02：「txt目录规则，这个可以放到阅读设置里」）。
   * 原始文件在导入时就整本留在服务端 `local_books/` 里，所以不必让用户重新上传。
   * 重切后目录、预载缓存、正文缓存要一起换 —— 章节编号整体错位之后留着旧正文等于让读者读到错章。
   */
  const reparseLocalBook = async (ruleKey: string): Promise<string | null> => {
    if (currentBook.details.sourceId !== 'loc_book') return '只有导入到本机的书可以换目录规则'
    const requestedIdentity = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }
    try {
      const result = await tocRules.reparse(currentBook.details.sourceId, currentBook.bookUrl, ruleKey)
      const chapters = await book.chapters(currentBook.details.sourceId, currentBook.bookUrl)
      // 重切是两步 await：期间换书/换源的话，结果属于旧书，不许写进新书。
      if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return '书籍已切换，本次重切结果未应用'
      if (!chapters.length) return '按所选规则没有切出章节，请换一条规则再试'
      const next = { ...currentBook, chapters }
      setCurrentBook(next)
      goToChapter(0)
      setShelfTocRule(result.tocRuleUsed)
      clearPreload()
      sessionStorage.setItem('legado-open-book-v1', JSON.stringify({ book: next, index: 0 }))
      void syncCacheStatus()
      toast.success(`已按「${result.ruleLabel}」重切出 ${result.totalChapters} 章`)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : '重切目录失败'
    }
  }

  /**
   * 用户点「刷新目录」：清服务端目录缓存，按最新详情里的目录地址重取章节表。
   * 站点改版后章节 URL 可能整批变化，这里尽量按 URL 找回正在读那一章；找不到才退回同序号，
   * 不把读者丢回第一章。预载正文与续接窗口一起清，免得旧章正文挂到新目录的同序号章节上。
   * 本地书没有书源可回，调用方不传这个回调。
   */
  const handleRefreshToc = async () => {
    const sourceId = currentBook.details.sourceId
    const bookUrl = currentBook.bookUrl
    const currentUrl = currentBook.chapters[chapterIndex]?.url
    tocRefresh.current ??= new TocRefreshRunner()
    try {
      const result = await tocRefresh.current.refresh(signal => book.refreshToc(sourceId, bookUrl, signal))
      // 被新的一次刷新 / 换书 / 关阅读器中止：接手的一方会给出结果或提示，这里不能抢着弹错。
      if (!result) return
      // 兜底：底层不理会 signal 也可能把回包送回来——书已换就不许写进新书。
      if (currentBookIdentityRef.current.sourceId !== sourceId
        || currentBookIdentityRef.current.bookUrl !== bookUrl) return
      const { chapters, tocUrl } = result
      if (!chapters.length) {
        toast.error('没取到目录，可能书源暂时不可用')
        return
      }
      // 请求在途时读者可能继续翻章、保存进度；回包必须落在**此刻**所在的那一章和最新书快照上。
      // 用发起时闭包里的 currentUrl / chapterIndex / currentBook 会把读者拉回旧章，并写回旧进度。
      const liveBook = currentBookRef.current
      const liveUrl = currentChapterUrlRef.current || currentUrl
      const liveIndex = liveBook.chapters.findIndex(item => item.url === liveUrl)
      const nextIndex = resolveRefreshedIndex(chapters, liveUrl, liveIndex >= 0 ? liveIndex : chapterIndex)
      const next = { ...liveBook, chapters, details: { ...liveBook.details, tocUrl } }
      // 函数式更新：请求在途时 onSaved 可能已把新进度排进更新队列，整份 next 覆盖会把进度回退。
      setCurrentBook(prev => ({ ...prev, chapters, details: { ...prev.details, tocUrl } }))
      goToChapter(nextIndex)
      setFlowKey(chapters[nextIndex]?.url ?? `toc-${nextIndex}`)
      setFlowTail([])
      setFlowHead([])
      clearPreload()
      sessionStorage.setItem('legado-open-book-v1', JSON.stringify({ book: next, index: nextIndex }))
      void syncCacheStatus()
      toast.success(`目录已刷新，共 ${chapters.length} 章`)
    } catch (error) {
      toast.error(`刷新目录失败：${error instanceof Error ? error.message : '未知错误'}`)
    }
  }

  /**
   * 手动刷新正文之后，屏幕上挂着的三处正文都要跟着换：当前章、下方续接段、向前接的段。
   * 服务端缓存此时已经是新正文，这里重取命中缓存、不会二次回源；失败只影响界面这一份，
   * 缓存里已是新内容，翻页回来仍能看到。
   */
  const handleChaptersRefreshed = useCallback((chapterUrls: string[]) => {
    if (chapterUrls.length === 0) return
    const refreshed = new Set(chapterUrls)
    chapterUrls.forEach(url => forgetCachedContent(url))
    setCachedChapterUrls(prev => {
      const next = new Set(prev)
      chapterUrls.forEach(url => next.add(url))
      return next
    })
    const sourceId = currentBook.details.sourceId
    const bookUrl = currentBook.bookUrl
    const isCurrentBook = () => currentBookIdentityRef.current.sourceId === sourceId
      && currentBookIdentityRef.current.bookUrl === bookUrl
    const updateFlow = async (items: FlowEntry[]) => {
      if (!items.some(item => refreshed.has(item.chapter.url))) return items
      return Promise.all(items.map(async item => {
        if (!refreshed.has(item.chapter.url)) return item
        const result = await book.content(sourceId, item.chapter.url, bookUrl).catch(() => null)
        return result ? { chapter: item.chapter, content: result.content } : item
      }))
    }
    const tailBefore = flowTailRef.current
    void updateFlow(tailBefore).then(next => {
      if (next !== tailBefore && isCurrentBook()) setFlowTail(next)
    })
    const headBefore = flowHeadRef.current
    void updateFlow(headBefore).then(next => {
      if (next !== headBefore && isCurrentBook()) setFlowHead(next)
    })
    const currentUrl = currentChapterUrlRef.current
    if (currentUrl && refreshed.has(currentUrl)) {
      void book.content(sourceId, currentUrl, bookUrl)
        .then(result => {
          if (!isCurrentBook() || currentChapterUrlRef.current !== currentUrl) return
          setContent(result.content)
          chapterBaseContentRef.current = result.content
          setMediaUrl(result.mediaUrl ?? null)
          setChapterWordCounts(prev => {
            const next = new Map(prev)
            next.set(currentUrl, result.content.length)
            return next
          })
          warmContentImages(result.content, currentUrl, sourceId)
        })
        .catch(error => {
          if (isCurrentBook() && currentChapterUrlRef.current === currentUrl) {
            toast.error(`本章缓存已更新，但界面重载失败：${error instanceof Error ? error.message : '未知错误'}`)
          }
        })
    }
    void syncCacheStatus()
  }, [currentBook.bookUrl, currentBook.details.sourceId, syncCacheStatus, forgetCachedContent, setCachedChapterUrls, flowTailRef, flowHeadRef, setFlowTail, setFlowHead, currentChapterUrlRef, setContent, chapterBaseContentRef, setMediaUrl, setChapterWordCounts])

  /**
   * 净化规则改完后重取当前章：用户可能已经翻到别的章节，这里无条件写入会用旧章正文覆盖新章，
   * 结果 `loadedChapterUrl` 与当前章不符 → 章节标题下永远空白。所以每次回写都先对一次 URL。
   */
  const handleReplaceRulesChanged = useCallback(() => {
    if (!chapter) return
    const requestedUrl = chapter.url
    const requestedIdentity = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }
    setLoadedChapterUrl('')
    setContent('')
    setLoading(true)
    book.content(currentBook.details.sourceId, chapter.url, currentBook.bookUrl)
      .then(res => {
        // 章 URL 相同不代表书相同：换书后同一 URL 可能是别本书的章（换源时 URL 常原样保留）。
        if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return
        if (currentChapterUrlRef.current !== requestedUrl) return
        setContent(res.content)
        setLoadedChapterUrl(requestedUrl)
      })
      .catch(err => {
        if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return
        if (currentChapterUrlRef.current !== requestedUrl) return
        setMessage(err.message || '加载章节内容失败')
      })
      .finally(() => {
        if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return
        if (currentChapterUrlRef.current === requestedUrl) setLoading(false)
      })
  }, [chapter, currentBook.bookUrl, currentBook.details.sourceId, currentBookIdentityRef, setContent, setLoadedChapterUrl, setLoading, setMessage, currentChapterUrlRef])

  return { reparseLocalBook, handleRefreshToc, handleChaptersRefreshed, handleReplaceRulesChanged }
}
