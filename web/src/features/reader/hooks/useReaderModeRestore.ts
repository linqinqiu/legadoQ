import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { offsetToParagraph, paragraphAnchor, type ChapterPositionMeta, type LogicalPosition } from '../content/logicalPosition'
import type { ScrollLanding } from '../core/viewportAnchor'
import { onReaderScroll, readReaderScrollMetrics, readerViewportOffset } from '../core/readerViewport'

type FramePosition = LogicalPosition & { chapterIndex: number }
type PageStart = { chapterIndex: number; chapterUrl?: string; charOffset: number }

type Options = {
  pageMode: 'scroll' | 'paginate'
  pageIndex: number
  loading: boolean
  content: string
  /** 只用作 effect 依赖（续接章挂上后重试），不参与计算。 */
  flowTail: unknown
  pageStartsRef: { current: Map<number, PageStart> }
  pendingModePositionRef: { current: FramePosition | null }
  /** 分页测量的首屏恢复位（`usePaginationMeasurement` 读它会落到对应页）。 */
  initialLogicalPositionRef: { current: FramePosition | null }
  logicalMetaRef: { current: { starts: number[]; checksum: string } }
  chapterMetaRef: { current: Map<string, ChapterPositionMeta> }
  readerMainRef: RefObject<HTMLElement | null>
  readViewportPosition: () => FramePosition | null
  scrollToLogicalPosition: (position: FramePosition) => ScrollLanding
  setTailTarget: (updater: (target: number) => number) => void
}

/**
 * 切模式（滚动 ↔ 分页）的落点还原。
 *
 * 三件事，顺序不能换：
 * 1. 分页模式每翻一页记下「屏首第一段」（`pageStartsRef` 是测量时记的，更可靠）；
 * 2. 离开分页时把这一页的落点存进 `pendingModePositionRef`；
 * 3. 切到滚动后连帧重试到目标段真的停在视口顶部，并按需续接章节。
 *
 * 反方向（滚动 → 分页，2026-12-08 补）此前没人接：`usePaginationMeasurement` 读
 * `initialLogicalPositionRef` 决定首屏落在哪一页，而滚动模式从不给它赋值，于是切过去只能
 * 「原地不动」（沿用上一次分页的页码，实测差 9 段）。现在滚动模式滚停 150ms 后把屏首段落进
 * `scrollSettledRef`，切到分页时用 `useLayoutEffect` 抢在测量之前塞进
 * `initialLogicalPositionRef` —— 顺序很关键：它是 layout effect，被动 effect 里的测量后跑。
 *
 * 判据：reader-progress-check 第 10 条（切模式首段漂移）。
 */
export function useReaderModeRestore({
  pageMode,
  pageIndex,
  loading,
  content,
  flowTail,
  pageStartsRef,
  pendingModePositionRef,
  initialLogicalPositionRef,
  logicalMetaRef,
  chapterMetaRef,
  readerMainRef,
  readViewportPosition,
  scrollToLogicalPosition,
  setTailTarget,
}: Options) {
  // 采样值：翻页动画期间量到的可能是上一页，所以只当兜底。
  const lastViewportPositionRef = useRef<FramePosition | null>(null)
  const prevPageModeRef = useRef(pageMode)
  /** 滚动模式下「停稳之后」的屏首段落：切到分页时的唯一依据。 */
  const scrollSettledRef = useRef<FramePosition | null>(null)

  // 分页模式每翻一页都记下「屏首第一段」；切到滚动模式时用它当落点，
  // 而不是复用进度存档那套锚点算法（那套会在页首跨章时把位置算到 current 的 p0）。
  useEffect(() => {
    if (pageMode !== 'paginate') return
    // 等 translateX 落到新页再量：effect 里马上量常常还是上一页的布局。
    let cancelled = false
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return
      const position = readViewportPosition()
      if (position) lastViewportPositionRef.current = position
    })
    return () => { cancelled = true; window.cancelAnimationFrame(frame) }
  }, [readViewportPosition, pageIndex, loading, pageMode])

  // 滚动模式：滚停 150ms 后量一次屏首段落。每帧都量太贵（要扫全部段落的矩形），
  // 而切模式发生在用户停止滚动之后，所以「停稳值」就够准了。
  useEffect(() => {
    if (pageMode !== 'scroll') return
    let timer: number | null = null
    let frame: number | null = null
    const sample = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        if (timer !== null) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          timer = null
          const position = readViewportPosition()
          if (position) scrollSettledRef.current = position
        }, 150)
      })
    }
    sample()
    const unsubscribe = onReaderScroll(sample, readerMainRef.current)
    return () => {
      unsubscribe()
      if (frame !== null) window.cancelAnimationFrame(frame)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [pageMode, readerMainRef, readViewportPosition])

  // 滚动 → 分页：必须用 layout effect，抢在 `usePaginationMeasurement` 的测量之前。
  useLayoutEffect(() => {
    const previous = prevPageModeRef.current
    prevPageModeRef.current = pageMode
    if (previous === pageMode) return
    if (previous === 'scroll' && pageMode === 'paginate') {
      const settled = scrollSettledRef.current
      if (!settled) return
      initialLogicalPositionRef.current = settled
      pendingModePositionRef.current = settled
      return
    }
    if (previous === 'paginate') {
      // 优先查测量时记下的「本页首段」；后者是采样值，翻页动画期间可能是上一页。
      const starts = pageStartsRef.current
      const pageStart = starts.get(pageIndex)
      const fallback = lastViewportPositionRef.current
      const pageMeta = (pageStart?.chapterUrl
        ? chapterMetaRef.current.get(pageStart.chapterUrl)
        : undefined) ?? logicalMetaRef.current
      pendingModePositionRef.current = pageStart
        ? {
          chapterIndex: pageStart.chapterIndex,
          charOffset: pageStart.charOffset,
          paragraphAnchor: paragraphAnchor(offsetToParagraph(pageMeta.starts, pageStart.charOffset).index),
          positionChecksum: pageMeta.checksum,
        }
        : fallback
    }
  }, [pageMode, pageIndex, pageStartsRef, pendingModePositionRef, initialLogicalPositionRef, logicalMetaRef, chapterMetaRef])

  // 切到滚动后，正文挂好再滚到刚才记下的那一段；滚到了才清 pending，避免下一帧再弹回去。
  useEffect(() => {
    if (pageMode === 'paginate' || loading) return
    const pending = pendingModePositionRef.current
    if (!pending) return
    // 滚动模式的正文刚挂上时高度还没稳定，第一帧 scrollTo 会被夹到底部，随后内容变高就把
    // 视口留在了目标前面几段。连几帧重试，直到屏首段真的到达目标（或超过 10 帧放弃）。
    // 按段落标识滚动是幂等的；正文高度还在长，连几帧重打一次直到稳定。
    // 滚到段落标识是幂等的；但正文的续接章是异步挂上的，挂上来之前 scrollTo 会被夹在
    // 「当前文档底部」。所以一直重试到目标段真的停在视口顶部（或 90 帧 ≈1.5s 放弃）。
    const anchorMatch = /^p(\d+)$/.exec(pending.paragraphAnchor ?? '')
    let tries = 0
    let frame = 0
    let settleFrames = 0
    const attempt = () => {
      tries += 1
      scrollToLogicalPosition(pending)
      const el = anchorMatch
        ? document.querySelector<HTMLElement>(
          `.reading-content [data-chapter-index="${pending.chapterIndex}"] [data-paragraph-index="${anchorMatch[1]}"]`,
        )
        : null
      const top = el ? readerViewportOffset(el) : null
      // 目标段在视口下方且已经滚到文档底：不是定位错，是文档还不够高。再挂一章。
      if (top !== null && top > 48) {
        const metrics = readReaderScrollMetrics(readerMainRef.current)
        if (metrics.top >= metrics.max - 2) setTailTarget(target => Math.min(target + 1, 6))
      }
      if (top !== null && top <= 48 && top >= -16) {
        // 到位后别立刻撒手：后面还会有一两次重排（续接章挂上、锚点内容的 suspense 落地），
        // 它们可能把滚动位置又拉回去。按住十几帧，确保最终稳定在目标段。
        settleFrames += 1
        if (settleFrames >= 20) {
          pendingModePositionRef.current = null
          return
        }
      } else {
        settleFrames = 0
      }
      if (tries >= 90) {
        // 续接章可能还没挂上（异步取正文）；不清 pending，等 flowTail/content 变化后本 effect 会再试。
        return
      }
      frame = window.requestAnimationFrame(attempt)
    }
    frame = window.requestAnimationFrame(attempt)
    return () => window.cancelAnimationFrame(frame)
  }, [pageMode, loading, content, flowTail, readerMainRef, scrollToLogicalPosition, pendingModePositionRef, setTailTarget])
}
