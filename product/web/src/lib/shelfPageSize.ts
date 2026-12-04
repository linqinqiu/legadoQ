/**
 * 书架每页显示条数。
 *
 * 放在纯函数里而不是写死在 `ShelfPage`：书架页与书源页共用「一次渲染多少」的口径，
 * 但它必须可配置 —— 大屏用户可以一屏看 120 本，笔记本用户更想 30 本一屏。
 * 只认预设值：存储里出现任意数字时回落默认，避免旧版本写进去的脏值把首屏撑爆。
 */

export const SHELF_PAGE_SIZE_PRESETS = [30, 60, 120] as const

export type ShelfPageSize = (typeof SHELF_PAGE_SIZE_PRESETS)[number]

export const DEFAULT_SHELF_PAGE_SIZE: ShelfPageSize = 120

export const SHELF_PAGE_SIZE_KEY = 'legado-shelf-page-size'

/** 任意输入 → 预设值之一；不认识的一律回到默认。 */
export function normalizeShelfPageSize(value: unknown): ShelfPageSize {
  const size = typeof value === 'number' ? value : Number(value)
  return (SHELF_PAGE_SIZE_PRESETS as readonly number[]).includes(size)
    ? (size as ShelfPageSize)
    : DEFAULT_SHELF_PAGE_SIZE
}

export function readShelfPageSize(storage: Pick<Storage, 'getItem'> = localStorage): ShelfPageSize {
  try {
    const raw = storage.getItem(SHELF_PAGE_SIZE_KEY)
    return raw === null ? DEFAULT_SHELF_PAGE_SIZE : normalizeShelfPageSize(Number(raw))
  } catch {
    return DEFAULT_SHELF_PAGE_SIZE
  }
}

export function writeShelfPageSize(size: ShelfPageSize, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(SHELF_PAGE_SIZE_KEY, String(normalizeShelfPageSize(size)))
  } catch {
    // 隐私模式/配额满：这次选择不记住，界面照常生效。
  }
}
