import type { ShelfSort } from './shelfLayout'

/** 书架排序方向。同一套语义给书架与阅读器目录共用（见 reader/core/sortDirections.ts）。 */
export type ShelfSortDirection = 'asc' | 'desc'

export const SHELF_SORT_DIRECTION_KEY = 'legado-shelf-sort-direction-v1'

/**
 * 每种排序方式天然是哪个方向。默认方向不是「随便选一个」，而是把最有用的那侧放前面：
 * 最后阅读/阅读进度越大越靠前（desc），书名/作者按字典序从小到大（asc）。
 */
export function naturalShelfSortDirection(mode: ShelfSort): ShelfSortDirection {
  return mode === 'recent' || mode === 'progress' ? 'desc' : 'asc'
}

/** 当前方向与该排序方式的天然方向相反时，需要把结果整体倒过来。 */
export function shelvesReverseOrder(mode: ShelfSort, direction: ShelfSortDirection): boolean {
  return naturalShelfSortDirection(mode) !== direction
}

/** 点一下方向按钮：反过来。 */
export function toggleShelfSortDirection(mode: ShelfSort, direction: ShelfSortDirection): ShelfSortDirection {
  return direction === 'asc' ? 'desc' : 'asc'
}

export function readShelfSortDirection(storage: Pick<Storage, 'getItem'> = localStorage): ShelfSortDirection | null {
  try {
    const raw = storage.getItem(SHELF_SORT_DIRECTION_KEY)
    return raw === 'asc' || raw === 'desc' ? raw : null
  } catch {
    return null
  }
}

export function writeShelfSortDirection(
  direction: ShelfSortDirection,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  try {
    storage.setItem(SHELF_SORT_DIRECTION_KEY, direction)
  } catch {
    // 隐私模式/配额满：这次选择不记住，界面照常生效。
  }
}
