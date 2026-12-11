import { sha256_128 } from '../shared/sha256'

/**
 * 段落指纹的**滑动重新锚定**（R14 / 协议 v2 §8 的「真正的难点」）。
 *
 * 恢复位置时服务端只存了「第几段 + 该段指纹」。章内被插入或删除段落之后，
 * 段号会整体漂移（实测 Δ段 ±1 是常态）。本函数用指纹在当前段落文本里找回来：
 *
 * 1. 先算**存储段号**那一处：命中即 `exact`（没漂移，最好情况）；
 * 2. 不命中就在 `±window` 内由近及远扫，命中记 `moved` 与距离；
 * 3. 都不命中 → `miss`，仍返回夹取后的存储段号（调用方退回「段首」旧路径）。
 *
 * 只做对位、不产生字符偏移：段内偏移仍由调用方用当前 `paragraphStarts` 解析。
 * 这样指纹层与排版层解耦，换字号/分栏不会影响本判据。
 */

export type ReanchorInput = {
  /** 当前章段落文本（按渲染顺序）。 */
  paragraphs: readonly string[]
  /** 进度里存的段号 `p{N}` 解析出的 N。 */
  anchorIndex: number
  /** 该段保存时的指纹（`sha256_128` 的 32 hex）。缺省/空 = 没有指纹，直接返回原段号。 */
  fingerprint?: string | null
  /** 指纹所属段号（方案 B 的第二列）。缺省 = 与 `anchorIndex` 相同。 */
  storedIndex?: number | null
  /** 滑动半径，缺省 3。超过 3 的漂移不值得再猜。 */
  window?: number
}

export type ReanchorResult = {
  /** 建议落点段号（一定在 `0..paragraphs.length-1` 内）；空章为 0。 */
  index: number
  /** `exact`（原段命中）/ `moved`（窗口内找到）/ `miss`（没找到，退回原段号）。 */
  hit: 'exact' | 'moved' | 'miss'
  /** 与原段号的距离（`miss` 为 0）。 */
  distance: number
}

const DEFAULT_WINDOW = 3

function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0
  if (!Number.isFinite(index)) return 0
  const rounded = Math.trunc(index)
  if (rounded < 0) return 0
  if (rounded >= count) return count - 1
  return rounded
}

export function reanchorByFingerprint(input: ReanchorInput): ReanchorResult {
  const { paragraphs, anchorIndex } = input
  const count = paragraphs.length
  const fallback = clampIndex(anchorIndex, count)
  const fingerprint = input.fingerprint?.trim().toLowerCase()
  if (!fingerprint || count === 0) return { index: fallback, hit: 'miss', distance: 0 }

  const stored = clampIndex(input.storedIndex ?? anchorIndex, count)
  const window = Math.max(0, Math.trunc(input.window ?? DEFAULT_WINDOW))
  const fingerprintAt = (i: number): boolean => i >= 0 && i < count && sha256_128(paragraphs[i] ?? '') === fingerprint

  if (fingerprintAt(stored)) return { index: stored, hit: 'exact', distance: 0 }

  // 由近及远；同距离时先看前面的段（章内插入比删除更常见，前者会让段号变大）。
  for (let d = 1; d <= window; d += 1) {
    if (fingerprintAt(stored - d)) return { index: stored - d, hit: 'moved', distance: d }
    if (fingerprintAt(stored + d)) return { index: stored + d, hit: 'moved', distance: d }
  }

  return { index: fallback, hit: 'miss', distance: 0 }
}

/**
 * 恢复编排用的薄封装：只在「调用方确实给了当前章段落文本 + 存档指纹」时才纠正段号，
 * 否则原样返回（含 `null`；`miss` 一律保持原判据）。`planRestore` 等编排层直接调这里，
 * 免得每个调用点各写一遍「有没有给够料」的判断。
 */
export function resolveAnchorFromFingerprint(
  anchorIndex: number | null,
  input: {
    savedFingerprint?: string | null
    fingerprintIndex?: number | null
    paragraphTexts?: readonly string[] | null
    window?: number
  },
): number | null {
  const { savedFingerprint, fingerprintIndex = null, paragraphTexts, window } = input
  if (anchorIndex === null || !savedFingerprint || !paragraphTexts) return anchorIndex
  const { index, hit } = reanchorByFingerprint({
    paragraphs: paragraphTexts,
    anchorIndex,
    fingerprint: savedFingerprint,
    storedIndex: fingerprintIndex ?? anchorIndex,
    window,
  })
  return hit === 'miss' ? anchorIndex : index
}
