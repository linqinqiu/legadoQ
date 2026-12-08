import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  autoTurnBlocked,
  autoTurnIntervalMs,
  autoTurnStep,
  continuousProgressStep,
  continuousScrollDelta,
  continuousTurnEnabled,
  type AutoTurnMode,
  type AutoTurnState,
} from './content/autoTurn'

type Options = {
  seconds: number
  mode: AutoTurnMode
  pageMode: 'paginate' | 'scroll'
  isMangaMode: boolean
  drawerOpen: boolean
  editing: boolean
  loading: boolean
  ttsActive: boolean
  chapterIndex: number
  pageIndex: number
  stride: number
  /** 已经在最后一章最后一页 / 最后一屏：连续档停住，不反复撞边界提示。 */
  atEnd: boolean
  /** 分页主轨道：连续档直接写 `--reader-auto-offset`，不经过 React 重渲染。 */
  trackRef: RefObject<HTMLElement | null>
  /** 底部 1px 进度线：连续档写 `--reader-auto-progress`（0..1）。 */
  progressRef: RefObject<HTMLElement | null>
  changeChapter: (index: number, mode: 'first') => void
  goNextPage: (options?: { instant?: boolean }) => void
}

/** 系统「减少动态效果」：连续位移要尊重它，退回整页定时。 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ))
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    onChange()
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

/**
 * 自动翻页的定时器壳（契约在 `content/autoTurn.ts`）。
 *
 * 两档共用同一套暂停条件与同一个翻页入口：
 * - `page`：每 N 秒问一次「翻页 / 换章 / 滚一屏 / 静默跳过」，行为与旧版逐字一致。
 * - `continuous`：每帧按 `elapsed / (秒数×1000)` 推进。分页把位移写进轨道的
 *   `--reader-auto-offset`（React 不参与，避免 60fps 重渲染整棵阅读器），滚满一页后
 *   调 `goNextPage({ instant: true })` 提交；滚动模式按像素连续滚。
 *
 * 连续档在暂停时**冻结当前进度**（暂停条件走 ref，不重建 effect），恢复后接着走；
 * 手动翻页 / 换章 / 改窗口宽度时 effect 重建，进度从 0 开始，不会把上一页的零头带到新页。
 */
export function useReaderAutoTurn({
  seconds,
  mode,
  pageMode,
  isMangaMode,
  drawerOpen,
  editing,
  loading,
  ttsActive,
  chapterIndex,
  pageIndex,
  stride,
  atEnd,
  trackRef,
  progressRef,
  changeChapter,
  goNextPage,
}: Options): { continuous: boolean } {
  const reducedMotion = usePrefersReducedMotion()
  // 关着（0 秒）时连续档也不能生效：否则轨道会一直挂着 is-auto-continuous，手动翻页变硬切。
  const continuous = autoTurnIntervalMs(seconds) !== null && continuousTurnEnabled(mode, isMangaMode, reducedMotion)

  /**
   * 暂停条件放进 ref：连续档每帧读一次，但不进 effect 依赖 ——
   * 否则打开菜单/开始划词会把 effect 重建、进度归零，表现成「暂停后从头再滑」。
   */
  const stateRef = useRef<Omit<AutoTurnState, 'hidden' | 'selecting'>>({ drawerOpen, editing, loading, ttsActive })
  stateRef.current = { drawerOpen, editing, loading, ttsActive }

  /**
   * 两个入口也走 ref：它们的 useCallback 依赖会随进度保存、朗读状态变化而换新身份，
   * 直接进连续档的 effect 依赖会让 rAF 循环每次都被重建、进度反复归零。
   */
  const goNextPageRef = useRef(goNextPage)
  goNextPageRef.current = goNextPage
  const changeChapterRef = useRef(changeChapter)
  changeChapterRef.current = changeChapter

  const currentState = (): AutoTurnState => ({
    ...stateRef.current,
    hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
    selecting: typeof window !== 'undefined' ? (window.getSelection()?.toString().length ?? 0) > 0 : false,
  })

  // 整页档：旧实现；连续档可用时不跑，避免两套推进同时生效。
  useEffect(() => {
    if (continuous) return
    const intervalMs = autoTurnIntervalMs(seconds)
    if (intervalMs === null) return
    const id = window.setInterval(() => {
      const next = autoTurnStep({
        ...currentState(),
        seconds,
        pageMode,
        isMangaMode,
        remainingScroll: Math.max(0, document.documentElement.scrollHeight - window.scrollY - window.innerHeight),
        viewportHeight: window.innerHeight,
      })
      if (next.kind === 'nextPage') goNextPage()
      else if (next.kind === 'nextChapter') changeChapter(chapterIndex + 1, 'first')
      else if (next.kind === 'scrollBy') window.scrollBy({ top: next.delta, behavior: 'smooth' })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [continuous, seconds, pageMode, isMangaMode, chapterIndex, changeChapter, goNextPage])

  // 连续档：rAF 逐帧推进；暂停时只冻结，不累计暂停时长。
  useEffect(() => {
    if (!continuous || autoTurnIntervalMs(seconds) === null) return
    let raf = 0
    let stopped = false
    let last = 0
    let pageProgress = 0
    let scrollRemainder = 0
    let offsetPx = 0
    /** 滚动模式换章是异步的：置位后不再重复触发，等 chapterIndex 变化重建 effect。 */
    let chapterSwitchPending = false

    const paint = () => {
      trackRef.current?.style.setProperty('--reader-auto-offset', `${offsetPx}px`)
      progressRef.current?.style.setProperty('--reader-auto-progress', String(pageProgress))
    }

    const frame = (now: number) => {
      if (stopped) return
      if (last === 0) last = now
      // 切标签页回来时 elapsed 会很大；夹到 250ms，避免一帧把整页/整屏直接跳过去。
      const elapsed = Math.min(250, now - last)
      last = now
      if (!atEnd && !autoTurnBlocked(currentState())) {
        if (pageMode === 'paginate') {
          pageProgress = continuousProgressStep(pageProgress, elapsed, seconds)
          offsetPx = pageProgress * stride
          if (pageProgress >= 1) {
            pageProgress = 0
            offsetPx = 0
            paint()
            goNextPageRef.current({ instant: true })
          } else {
            paint()
          }
        } else if (!chapterSwitchPending) {
          scrollRemainder += continuousScrollDelta(window.innerHeight, elapsed, seconds)
          const whole = Math.trunc(scrollRemainder)
          if (whole > 0) {
            scrollRemainder -= whole
            const remaining = document.documentElement.scrollHeight - window.scrollY - window.innerHeight
            if (remaining <= 1) {
              scrollRemainder = 0
              chapterSwitchPending = true
              changeChapterRef.current(chapterIndex + 1, 'first')
            } else {
              window.scrollBy(0, whole)
            }
          }
        }
      }
      raf = window.requestAnimationFrame(frame)
    }

    raf = window.requestAnimationFrame(frame)
    return () => {
      stopped = true
      window.cancelAnimationFrame(raf)
      trackRef.current?.style.setProperty('--reader-auto-offset', '0px')
      progressRef.current?.style.setProperty('--reader-auto-progress', '0')
    }
  }, [continuous, seconds, pageMode, chapterIndex, pageIndex, stride, atEnd, trackRef, progressRef])

  return { continuous }
}
