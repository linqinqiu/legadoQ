/**
 * R14 段落指纹参考实现（评审用，非产品代码）。
 * 与 `附-R14-段落指纹研究卡-2026-12-11.md`§3 逐条对应；
 * 产品化时搬入 `product/web/src/features/reader/core/`，读路径挂在 `planRestore` 之前。
 *
 * 定位：只做「纠正段号」——指纹唯一命中才用，零/多命中一律返回 none 交给现有优先级链。
 */
export type FingerprintInput = {
  /** 段落序号（来自 paragraph_anchor 的 p{index}） */
  anchorIndex: number
  /** 空串 / null 视为无指纹 */
  fingerprint: string | null
}

export type ResolveResult =
  | { kind: 'fingerprint'; index: number; delta: number }
  | { kind: 'anchor'; index: number }
  | { kind: 'none' }

/** 空白归一：连续空白压成单空格并去首尾——源站缩进/换行差异不改变段落身份。 */
export function normalizeParagraph(text: string): string {
  return text.replace(/[\s\u3000]+/g, ' ').trim()
}

/** FNV-1a 64bit，输出 16 位小写 hex。用 BigInt 实现，避免 32 位截断。 */
export function fnv1a64Hex(text: string): string {
  const FNV_OFFSET = 0xcbf29ce484222325n
  const FNV_PRIME = 0x100000001b3n
  const MASK = 0xffffffffffffffffn
  let hash = FNV_OFFSET
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * FNV_PRIME) & MASK
  }
  return hash.toString(16).padStart(16, '0')
}

/** 段落指纹：去空白后「首 12 字 + 尾 12 字 + 段长」。短段落自动退化为整段。 */
export function paragraphFingerprint(text: string): string {
  const normalized = normalizeParagraph(text)
  if (normalized.length === 0) return ''
  const head = normalized.slice(0, 12)
  const tail = normalized.length > 12 ? normalized.slice(-12) : ''
  return fnv1a64Hex(`${head}\u0001${tail}\u0001${normalized.length}`)
}

/**
 * 恢复判定：在「锚点 ±window」窗口内找指纹命中。
 * 唯一命中 → 纠正；多命中 → 视为不可信（重复空段等）；零命中 → none。
 */
export function resolveByFingerprint(
  saved: FingerprintInput,
  paragraphs: readonly string[],
  window = 3,
): ResolveResult {
  const { anchorIndex, fingerprint } = saved
  if (!fingerprint || paragraphs.length === 0) {
    return Number.isInteger(anchorIndex) && anchorIndex >= 0 && anchorIndex < paragraphs.length
      ? { kind: 'anchor', index: anchorIndex }
      : { kind: 'none' }
  }
  const lo = Math.max(0, anchorIndex - window)
  const hi = Math.min(paragraphs.length - 1, anchorIndex + window)
  const hits: number[] = []
  for (let i = lo; i <= hi; i++) {
    if (paragraphFingerprint(paragraphs[i]) === fingerprint) hits.push(i)
  }
  if (hits.length === 1) {
    return { kind: 'fingerprint', index: hits[0], delta: hits[0] - anchorIndex }
  }
  return { kind: 'none' }
}
