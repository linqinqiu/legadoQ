import type { SourceSummary } from '../../lib/api/types'
import { moveRelativeTo } from '../../lib/dragSortMath'

export type SourceOrderPlan = {
  items: SourceSummary[]
  persistIds: string[]
}

/**
 * 筛选/分页后的拖动只移动被拖的那一个，不把可见区当成完整清单重新编号。
 * 服务端按「有序段在前，空位按名称在后」排序，所以只需要持久化到最后一个必须钉位的项目：
 * 已有位置的项目和刚拖动的项目必须在有序段里，后面的空位仍按名称自然排在末尾。
 */
export function planFilteredSourceMove(
  allItems: SourceSummary[],
  orderedVisible: SourceSummary[],
  moved: SourceSummary,
): SourceOrderPlan {
  const movedIndex = orderedVisible.findIndex(item => item.id === moved.id)
  if (movedIndex < 0 || orderedVisible.length < 2) {
    return { items: allItems, persistIds: [] }
  }
  const target = movedIndex > 0 ? orderedVisible[movedIndex - 1] : orderedVisible[1]
  const after = movedIndex > 0
  const finalOrder = moveRelativeTo(allItems, moved.id, target.id, after, item => item.id)
  if (finalOrder === allItems) {
    return { items: allItems, persistIds: [] }
  }

  let pinnedPrefixLength = 0
  finalOrder.forEach((item, index) => {
    if (item.sortOrder != null || item.id === moved.id) pinnedPrefixLength = index + 1
  })
  if (pinnedPrefixLength === 0) {
    return { items: allItems, persistIds: [] }
  }

  const items = finalOrder.map((item, index) => ({
    ...item,
    sortOrder: index < pinnedPrefixLength ? index + 1 : null,
  }))
  return {
    items,
    persistIds: items.slice(0, pinnedPrefixLength).map(item => item.id),
  }
}
