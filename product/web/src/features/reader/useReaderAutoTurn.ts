import { useEffect } from 'react'
import { autoTurnIntervalMs, autoTurnStep } from './content/autoTurn'

type Options = {
  seconds: number
  pageMode: 'paginate' | 'scroll'
  isMangaMode: boolean
  drawerOpen: boolean
  editing: boolean
  loading: boolean
  ttsActive: boolean
  chapterIndex: number
  changeChapter: (index: number, mode: 'first') => void
  goNextPage: () => void
}

/**
 * 自动翻页的定时器壳（契约在 `content/autoTurn.ts`）：每 `seconds` 秒问一次
 * 「这一刻该翻页/换章/滚一屏，还是静默跳过」，不做任何位置计算。
 */
export function useReaderAutoTurn({
  seconds,
  pageMode,
  isMangaMode,
  drawerOpen,
  editing,
  loading,
  ttsActive,
  chapterIndex,
  changeChapter,
  goNextPage,
}: Options) {
  useEffect(() => {
    const intervalMs = autoTurnIntervalMs(seconds)
    if (intervalMs === null) return
    const id = window.setInterval(() => {
      const next = autoTurnStep({
        seconds,
        pageMode,
        isMangaMode,
        hidden: document.visibilityState === 'hidden',
        drawerOpen,
        editing,
        loading,
        ttsActive,
        selecting: (window.getSelection()?.toString().length ?? 0) > 0,
        remainingScroll: Math.max(0, document.documentElement.scrollHeight - window.scrollY - window.innerHeight),
        viewportHeight: window.innerHeight,
      })
      if (next.kind === 'nextPage') goNextPage()
      else if (next.kind === 'nextChapter') changeChapter(chapterIndex + 1, 'first')
      else if (next.kind === 'scrollBy') window.scrollBy({ top: next.delta, behavior: 'smooth' })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [chapterIndex, changeChapter, drawerOpen, editing, goNextPage, isMangaMode, loading, pageMode, seconds, ttsActive])
}
