/**
 * 「本章第一页 / 最后一页是哪一页」（Home / End 在分页模式下的落点，2026-12-05 抽出）。
 *
 * 页表由分页测量边量边记（`pageStartsRef`），同一章可能横跨多页、也可能因为窗口
 * 只挂了单章而只剩一页；这里不假设连续，直接扫一遍取最小/最大页号。
 */
export interface PageStartLike {
  chapterIndex: number
}

export function chapterEdgePage(
  starts: Iterable<readonly [number, PageStartLike]>,
  chapterIndex: number,
  edge: 'start' | 'end',
): number | null {
  let target: number | null = null
  for (const [page, meta] of starts) {
    if (meta.chapterIndex !== chapterIndex) continue
    if (target === null || (edge === 'end' ? page > target : page < target)) target = page
  }
  return target
}
