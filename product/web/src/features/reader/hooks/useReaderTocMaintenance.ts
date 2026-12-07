import type { MutableRefObject } from 'react'
import { api, type Chapter } from '../../../lib/api'
import type { OpenBook } from '../../../lib/openBook'
import { toast } from '../../../components/Toast'

/** 续接窗（`flowHead` / `flowTail`）里的一项：章节 + 已取到的正文。 */
type FlowEntry = { chapter: Chapter; content: string }

/**
 * 目录维护：本地书重切目录规则、站源书刷新目录。
 *
 * 从 `ReaderScreen.tsx` 整段搬来（纯搬运，逻辑未改）。搬的理由只有一条：这两件事都属于
 * 「**目录变了之后要一次性换掉的东西**」——章节表、续接窗、预载缓存、会话缓存、缓存状态，
 * 任何一项漏换都会让读者读到错章，所以它们必须待在同一处、改的时候一起改。
 */
export type ReaderTocMaintenanceDeps = {
  currentBook: OpenBook
  setCurrentBook: (book: OpenBook) => void
  chapterIndex: number
  setChapterIndex: (index: number) => void
  setFlowKey: (key: string) => void
  setFlowTail: (tail: FlowEntry[]) => void
  setFlowHead: (head: FlowEntry[]) => void
  setShelfTocRule: (rule: string) => void
  preloadedContentRef: MutableRefObject<Map<string, string>>
  clearPreload: () => void
  syncCacheStatus: () => void
}

export function useReaderTocMaintenance({
  currentBook,
  setCurrentBook,
  chapterIndex,
  setChapterIndex,
  setFlowKey,
  setFlowTail,
  setFlowHead,
  setShelfTocRule,
  preloadedContentRef,
  clearPreload,
  syncCacheStatus,
}: ReaderTocMaintenanceDeps) {
  /**
   * 换一条目录规则重切这本本地书（用户 2026-10-02：「txt目录规则，这个可以放到阅读设置里」）。
   * 原始文件在导入时就整本留在服务端 `local_books/` 里，所以不必让用户重新上传。
   * 重切后目录、预载缓存、正文缓存要一起换 —— 章节编号整体错位之后留着旧正文等于让读者读到错章。
   */
  const reparseLocalBook = async (ruleKey: string): Promise<string | null> => {
    if (currentBook.details.sourceId !== 'loc_book') return '只有导入到本机的书可以换目录规则'
    try {
      const result = await api.reparseLocalBook(currentBook.details.sourceId, currentBook.bookUrl, ruleKey)
      const chapters = await api.chapters(currentBook.details.sourceId, currentBook.bookUrl)
      const next = { ...currentBook, chapters }
      setCurrentBook(next)
      setChapterIndex(0)
      setShelfTocRule(result.tocRuleUsed)
      preloadedContentRef.current.clear()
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
    try {
      const { chapters, tocUrl } = await api.refreshToc(sourceId, bookUrl)
      if (!chapters.length) {
        toast.error('没取到目录，可能书源暂时不可用')
        return
      }
      let nextIndex = currentUrl ? chapters.findIndex(item => item.url === currentUrl) : -1
      if (nextIndex < 0) nextIndex = Math.min(chapterIndex, chapters.length - 1)
      // 卷分组头没有正文地址，不能当作当前章打开
      while (nextIndex < chapters.length - 1 && chapters[nextIndex].isVolume) nextIndex += 1
      const next = { ...currentBook, chapters, details: { ...currentBook.details, tocUrl } }
      setCurrentBook(next)
      setChapterIndex(nextIndex)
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

  return { reparseLocalBook, handleRefreshToc }
}
