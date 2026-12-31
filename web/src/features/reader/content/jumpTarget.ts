import { parseIdentity, type PositionIdentity } from './contentIdentity'

/**
 * 跳转落点的来源分流（R13）。
 *
 * 首屏恢复（[`planRestore`]）与跳转落点是两条路：恢复只发生在起始章一次，
 * 跳转随时发生。审计 §3.2 的实测（`附-位置优先级实测`）给出一条不对称结论——
 * **换排版后视口来源用谁都不变，但跳转来源在身份相符时按字符偏移能多保 8 个字**。
 *
 * 所以这里不改变全局优先级（D010：视口仍锚点优先），只对"带字符偏移的跳转"做一次
 * 身份校验：相符→精确偏移；不符→退回段号锚点（段号是语义标识，跨排版稳定）。
 * 段号也解析不出来时夹到正文末段起点，绝不让陈旧偏移把视口甩出正文。
 */

export type JumpPlacement = {
  /** 实际用于定位的字符偏移。 */
  charOffset: number
  /** 交付观测用：`none` 原样采用、`anchor` 降级到段首、`clamp` 夹到末段。 */
  degraded: 'none' | 'anchor' | 'clamp'
}

export type JumpPlacementInput = {
  charOffset: number
  paragraphAnchor?: string | null
  positionChecksum?: string | null
  currentIdentity?: PositionIdentity | null
  currentChecksum?: string | null
  /** 当前正文的段起点表（`paragraphStarts`）。 */
  starts: readonly number[]
}

/** `p12` → 12；非法或越界 → null（与 `restorePosition.anchorIndexFrom` 同口径）。 */
function anchorIndex(anchor: string | null | undefined, count: number): number | null {
  if (!anchor) return null
  const matched = /^p(\d+)$/.exec(anchor.trim())
  if (!matched) return null
  const index = Number(matched[1])
  if (!Number.isSafeInteger(index) || index < 0 || index >= count) return null
  return index
}

/**
 * 位置对象上的指纹是否对得上当前正文。
 *
 * - v2 双指纹：两枚都相等才算相符（字形换算变了偏移量就不成立）；
 * - legacy 8 位校验值：与当前校验值相等才算相符（行为与分流前一致）；
 * - unknown / invalid / 根本没有指纹：一律不信。
 */
function identityMatches(
  raw: string | null | undefined,
  currentIdentity: PositionIdentity | null | undefined,
  currentChecksum: string | null | undefined,
): boolean {
  const parsed = parseIdentity(raw)
  if (parsed.kind === 'v2') {
    return currentIdentity != null &&
      parsed.contentHash === currentIdentity.contentHash &&
      parsed.transformHash === currentIdentity.transformHash
  }
  if (parsed.kind === 'legacy') return currentChecksum != null && parsed.checksum === currentChecksum
  return false
}

export function placeJump(input: JumpPlacementInput): JumpPlacement {
  const { charOffset, paragraphAnchor, positionChecksum, currentIdentity, currentChecksum, starts } = input
  if (identityMatches(positionChecksum, currentIdentity, currentChecksum)) {
    return { charOffset, degraded: 'none' }
  }
  const anchor = anchorIndex(paragraphAnchor, starts.length)
  if (anchor != null) return { charOffset: starts[anchor], degraded: 'anchor' }
  if (starts.length === 0) return { charOffset: Math.max(0, charOffset), degraded: 'clamp' }
  return { charOffset: starts[starts.length - 1], degraded: 'clamp' }
}
