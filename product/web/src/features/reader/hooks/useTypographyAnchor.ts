import { useLayoutEffect, useRef } from 'react'
import type { LogicalPosition } from '../content/logicalPosition'
import type { ReaderSettings } from '../settingsPanel/readerSettings'
import type { ScrollLanding } from '../core/viewportAnchor'

type FramePosition = LogicalPosition & { chapterIndex: number }

type Options = {
  pageMode: ReaderSettings['pageMode']
  /** 锚点章下标：`readViewportPosition` 的段起点表只对这一章成立。 */
  chapterIndex: number
  loading: boolean
  settings: ReaderSettings
  readViewportPosition: () => FramePosition | null
  scrollToLogicalPosition: (position: FramePosition) => ScrollLanding
  /** 分页测量的语义位置入口（与首屏恢复同一条路）。 */
  initialLogicalPositionRef: { current: FramePosition | null }
}

/**
 * 排版参数签名：这些值任一变化都会让正文重新排版，读者位置必须跟着还原。
 *
 * 与 `ReaderScreen` 里分页测量 effect 的依赖是同一份清单（外加 `customFont`）——
 * 少一项就会出现「锚点记下了、却没人重量」的悬空状态。
 */
export function typographySignature(settings: ReaderSettings): string {
  return [
    settings.fontSize,
    settings.lineHeight,
    settings.letterSpacing,
    settings.paragraphSpacing,
    settings.textIndent,
    settings.contentPadding,
    settings.maxWidth,
    settings.columnMode,
    settings.font,
    settings.customFont,
  ].join('|')
}

/**
 * 排版参数变化（字号 / 行距 / 字距 / 段距 / 缩进 / 边距 / 版心 / 分栏 / 字体）后的落点还原。
 *
 * 旧行为：分页「原地不动」= 沿用上一次分页的页码；滚动留着 `window.scrollY` 不动。
 * 实测（2026-12-08，reader-progress-check 判据 12/13）：分页改字号后原首段直接**丢失**
 * （16 → 11），滚动漂 5 段。
 *
 * 做法（顺序是这一刀的全部难点）：
 * 1. **渲染期**读一次视口首段：React 此刻还没提交新排版，DOM 仍是改之前的布局，
 *    量到的才是「改之前读者在哪」。写成 ref，不改任何 state，重渲染安全（幂等读）。
 * 2. **layout effect** 里把它交出去：分页写进 `initialLogicalPositionRef`，由分页测量按
 *    字符位置落页（与首屏恢复同一条路）；滚动直接滚回锚点段顶部。
 *    这个 effect 必须排在分页测量那个 layout effect **之前**声明 —— 测量先跑就没人读它了。
 *
 * 语义对齐上游：MD3 的 `ReaderPageNavigator.locateOrNull` 是「取页首位置 ≤ 目标位置的
 * 最后一页」，即**整页吸附**、不做页内偏移；这里复用既有的 `pendingLogical` 分支，行为一致。
 *
 * 不接的三种情况：切模式（`useReaderModeRestore` 的活）、漫画（没有段落可量）、
 * 窗口尺寸变化（ResizeObserver 触发时 DOM 已经变了，要另配持续采样）。
 */
export function useTypographyAnchor({
  pageMode,
  chapterIndex,
  loading,
  settings,
  readViewportPosition,
  scrollToLogicalPosition,
  initialLogicalPositionRef,
}: Options) {
  const signature = typographySignature(settings)
  const anchorRef = useRef<FramePosition | null>(null)
  const previousSignatureRef = useRef(signature)
  const previousPageModeRef = useRef(pageMode)

  if (previousSignatureRef.current !== signature || previousPageModeRef.current !== pageMode) {
    const modeChanged = previousPageModeRef.current !== pageMode
    previousSignatureRef.current = signature
    previousPageModeRef.current = pageMode
    // 排版参数与模式同时变时让给切模式那一刀，别抢它的落点。
    anchorRef.current = modeChanged || loading ? null : readViewportPosition()
  }

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    anchorRef.current = null
    // 段起点表只对锚点章成立：页首落在挂进来的邻章时不还原，退回「原地不动」。
    if (anchor.chapterIndex !== chapterIndex) return
    if (pageMode === 'paginate') {
      initialLogicalPositionRef.current = anchor
      return
    }
    // 滚动：DOM 已是新排版，把锚点段滚回视口顶部；连三帧兜住字体/配图异步落位。
    let frame = 0
    let tries = 0
    const attempt = () => {
      tries += 1
      scrollToLogicalPosition(anchor)
      if (tries < 3) frame = window.requestAnimationFrame(attempt)
    }
    attempt()
    return () => window.cancelAnimationFrame(frame)
    // 只在签名变化那一拍跑；锚点已经消费掉（ref 置空），重跑是空操作。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])
}
