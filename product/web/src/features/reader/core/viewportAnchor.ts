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
/**
 * 恢复落点的「是不是真到了」判定。
 *
 * `scrollToLogicalPosition` 只要滚了就算成功，可目标段被隐藏盒（`display:none` 的祖先、
 * `content-visibility` 折叠、零高占位）挡住、或滚到文档尽头被夹住时，视口其实停在别处 ——
 * 这正是审计里的「假成功」。落点与「视口第一段」是同一套几何口径，所以放在同一模块。
 *
 * - `exact`：目标盒在视口顶部容差带内，可以认为恢复到位；
 * - `anchor`：节点存在但没落进视口（高度 0 或被夹住），调用点应回落下一级；
 * - `none`：调用点根本没找到节点，同样回落，但原因不同（见调用点日志）。
 */
export type ScrollLanding = 'exact' | 'anchor' | 'none'

/** 与 `useReaderModeRestore` 判「到位」用的是同一对阈值：上方 16px、下方 48px。 */
export function gradeScrollLanding(
  box: { top: number; height: number } | null,
  viewportHeight: number,
): ScrollLanding {
  if (!box) return 'none'
  if (!(box.height > 0)) return 'anchor'
  const limit = Math.min(48, Math.max(0, viewportHeight - 1))
  return box.top >= -16 && box.top <= limit ? 'exact' : 'anchor'
}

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
