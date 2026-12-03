/**
 * 图片预览的缩放与拖拽算术（纯函数，灯箱组件只做事件接线）。
 *
 * 约定：`scale=1` 是「整图适配窗口」；放大后以指针位置为不动点缩放；
 * 平移只允许把图片边缘拖到窗口内，不允许拖出大片空白。
 */

export const LIGHTBOX_MIN_SCALE = 1
export const LIGHTBOX_MAX_SCALE = 6

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return LIGHTBOX_MIN_SCALE
  return Math.min(LIGHTBOX_MAX_SCALE, Math.max(LIGHTBOX_MIN_SCALE, scale))
}

export type Pan = { x: number; y: number }

/**
 * 以 `(pointX, pointY)` 为不动点把缩放从 `scale` 变到 `nextScale`，
 * 返回新的平移量。点坐标是相对灯箱中心的像素。
 */
export function zoomAt(pan: Pan, scale: number, nextScale: number, pointX: number, pointY: number): Pan {
  const from = clampScale(scale)
  const to = clampScale(nextScale)
  if (to === from) return pan
  const ratio = to / from
  // 不动点：屏幕坐标 = pan + point*scale。让它在缩放前后一致。
  return {
    x: pointX * (1 - ratio) + pan.x * ratio,
    y: pointY * (1 - ratio) + pan.y * ratio,
  }
}

/** 双指/滚轮：每档 1.15 倍，向上放大、向下缩小。 */
export function wheelScale(scale: number, deltaY: number): number {
  const steps = deltaY < 0 ? 1 : -1
  return clampScale(scale * Math.pow(1.15, steps))
}

/**
 * 把平移夹进图片范围内：`contentWidth/Height` 是图片在 scale=1 时的显示尺寸，
 * `viewWidth/Height` 是灯箱可视区。图片比窗口小的轴不允许拖动。
 */
export function clampPan(pan: Pan, scale: number, contentWidth: number, contentHeight: number, viewWidth: number, viewHeight: number): Pan {
  const s = clampScale(scale)
  const maxX = Math.max(0, (contentWidth * s - viewWidth) / 2)
  const maxY = Math.max(0, (contentHeight * s - viewHeight) / 2)
  return {
    x: Math.min(maxX, Math.max(-maxX, Number.isFinite(pan.x) ? pan.x : 0)),
    y: Math.min(maxY, Math.max(-maxY, Number.isFinite(pan.y) ? pan.y : 0)),
  }
}

/** 双击在 1 倍与 2 倍之间切换；从 >1 回到 1 时平移归零。 */
export function toggleScale(scale: number): { scale: number; resetPan: boolean } {
  const current = clampScale(scale)
  if (current > 1.01) return { scale: LIGHTBOX_MIN_SCALE, resetPan: true }
  return { scale: Math.min(2, LIGHTBOX_MAX_SCALE), resetPan: false }
}
