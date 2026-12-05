/**
 * 「视口第一段」的纯几何判定。
 *
 * 分页一屏可能横跨窗口里的多章（head/current/tail），而 `readLogicalPosition` 只认锚点章自己的
 * section，页首落在上一章时会被算成 current 的 p0。翻页模式切换、位置存档要的都是「用户此刻
 * 看到的第一段」，与 React 状态无关，所以把这段判定抽出来单测。
 */
export interface ReaderRect {
  top: number
  bottom: number
  left: number
  right: number
}

export interface ParagraphBox {
  chapterIndex: number
  paragraphIndex: number
  rect: ReaderRect
}

export type ReaderPageMode = 'paginate' | 'scroll'

const intersects = (rect: ReaderRect, viewport: ReaderRect): boolean =>
  rect.bottom > viewport.top && rect.top < viewport.bottom
  && rect.right > viewport.left && rect.left < viewport.right

/**
 * 找第一个「在这一屏开始」且与视口相交的段。
 *
 * 分页模式下要求段的左边界在视口左边界内（`left >= viewport.left - 1`）：跨栏段落有一部分接在
 * 上一页末尾，按相交算会把页首算早一段。滚动模式按纵向起点判定。
 */
export function findViewportAnchor(
  boxes: readonly ParagraphBox[],
  viewport: ReaderRect,
  mode: ReaderPageMode,
): ParagraphBox | null {
  for (const box of boxes) {
    if (!intersects(box.rect, viewport)) continue
    const startsHere = mode === 'paginate'
      ? box.rect.left >= viewport.left - 1
      : box.rect.top >= viewport.top - 1
    if (startsHere) return box
  }
  return null
}
