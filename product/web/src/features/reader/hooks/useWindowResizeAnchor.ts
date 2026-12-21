import { useEffect, useRef, type RefObject } from 'react'
import type { LogicalPosition } from '../content/logicalPosition'
import type { ReaderSettings } from '../settingsPanel/readerSettings'
import type { ScrollLanding } from '../core/viewportAnchor'
import { onReaderScroll } from '../core/readerViewport'

type FramePosition = LogicalPosition & { chapterIndex: number }

type Options = {
  pageMode: ReaderSettings['pageMode']
  loading: boolean
  isMangaMode: boolean
  /** 换一章要重新采一次：段起点表是按章给的。 */
  content: string
  readerMainRef: RefObject<HTMLElement | null>
  readViewportPosition: () => FramePosition | null
  scrollToLogicalPosition: (position: FramePosition) => ScrollLanding
}

/** 滚动停下多久算「停稳了」，采一次锚点。 */
const SAMPLE_IDLE_MS = 120
/** 窗口连续 resize 停下多久再还原，避免拖拽过程中每帧都抢滚动。 */
const RESTORE_IDLE_MS = 180

/**
 * 窗口**宽度**变化后的滚动模式落点还原。
 *
 * 旧行为：拖窗口 / 转屏后浏览器只是保住 `window.scrollY`，而正文按新宽度重排了 ——
 * 同一个像素高度现在落在别的段落上，实测 1100 → 760 漂 4 段（`reader-progress-check` 第 15 条）。
 * 分页模式的同一根因在 `usePaginationMeasurement` 里治（按页首段落重落页），这里只管滚动。
 *
 * 难点是「改之前」的锚点：`resize` 事件回调时 DOM 已经按新宽度排好，此刻再量只能量到
 * 漂走之后的位置。所以必须**提前**持有它 —— 滚动停稳后采一次，拖窗口时用的是上一次停稳的位置。
 * 只采停稳那一刻，不在滚动中逐帧读：`readViewportPosition` 要扫全部段落矩形，逐帧读会拖慢滚动。
 *
 * 只认**宽度**变化：手机地址栏收起/展开只改高度、不重排正文，跟着还原反而会把读者往回拽。
 * 高度变化下的分页重排（桌面拖窗口下沿）目前也不锚定，属于本刀未做的部分。
 */
export function useWindowResizeAnchor({
  pageMode,
  loading,
  isMangaMode,
  content,
  readerMainRef,
  readViewportPosition,
  scrollToLogicalPosition,
}: Options) {
  const anchorRef = useRef<FramePosition | null>(null)
  /** 上一次「停稳」时的窗口宽度；`null` 表示还没采过。 */
  const sampledWidthRef = useRef<number | null>(null)

  // 采锚点：滚动停稳 120ms 后读一次；换章 / 载入完成后也立刻读一次。
  useEffect(() => {
    if (pageMode !== 'scroll' || isMangaMode) {
      anchorRef.current = null
      sampledWidthRef.current = null
      return
    }
    let timer = 0
    const sample = () => {
      timer = 0
      const position = loading ? null : readViewportPosition()
      if (position) {
        anchorRef.current = position
        sampledWidthRef.current = window.innerWidth
      }
    }
    const onScroll = () => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(sample, SAMPLE_IDLE_MS)
    }
    const unsubscribe = onReaderScroll(onScroll, readerMainRef.current)
    // 入场也采一次（滚动监听不会立刻触发）。载入中不采：那时正文还是上一章或空的。
    sample()
    return () => {
      unsubscribe()
      if (timer) window.clearTimeout(timer)
    }
  }, [pageMode, isMangaMode, loading, content, readerMainRef, readViewportPosition])

  // 还原：宽度真的变了才动，连续 resize 停稳 180ms 后滚回锚点段。
  useEffect(() => {
    if (pageMode !== 'scroll' || isMangaMode) return
    let timer = 0
    let frame = 0
    const restore = () => {
      timer = 0
      const anchor = anchorRef.current
      const sampledWidth = sampledWidthRef.current
      if (!anchor || sampledWidth === null || Math.abs(window.innerWidth - sampledWidth) < 8) return
      // 宽度的「改之前」已经消费掉：下一次 resize 要重新以停稳后的位置为锚。
      sampledWidthRef.current = window.innerWidth
      // 连三帧兜住字体/配图异步落位，与 useTypographyAnchor 同一手法。
      let tries = 0
      const attempt = () => {
        tries += 1
        scrollToLogicalPosition(anchor)
        if (tries < 3) frame = window.requestAnimationFrame(attempt)
      }
      attempt()
    }
    const onResize = () => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(restore, RESTORE_IDLE_MS)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (timer) window.clearTimeout(timer)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [pageMode, isMangaMode, scrollToLogicalPosition])
}
