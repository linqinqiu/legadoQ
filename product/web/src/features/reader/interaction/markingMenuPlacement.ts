/**
 * 标记快捷条的位置：以选区中心为基准水平居中、优先摆在选区上方；贴边时收进视口。
 *
 * 之前直接把选区坐标当 `left/top` 用：在正文最右侧选字，快捷条一半在屏幕外；
 * 在最后一行选字，它落在视口下方够不着。这里的夹取是纯几何，便于单测。
 */
export type MenuBox = { x: number; y: number; width: number; height: number }
export type ViewportSize = { width: number; height: number }
export type MenuPlacement = { left: number; top: number }

export function placeMarkingMenu(box: MenuBox, viewport: ViewportSize, margin = 8): MenuPlacement {
  const maxLeft = Math.max(margin, viewport.width - box.width - margin)
  const maxTop = Math.max(margin, viewport.height - box.height - margin)
  // box.x 是选区中心（MarkingMenu 的契约），不是左上角。
  const left = Math.min(Math.max(margin, box.x - box.width / 2), maxLeft)
  // 优先在选区上方留 margin；放不下就翻到选区下方，再夹进视口。
  const above = box.y - box.height - margin
  const top = above >= margin ? above : Math.min(box.y + box.height + margin, maxTop)
  return { left, top }
}
