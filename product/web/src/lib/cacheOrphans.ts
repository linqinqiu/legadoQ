/**
 * 「旧缓存」摘要：缓存里还留着、但已不在当前目录的章节。
 *
 * 判定在服务端做（目录缺失/为空时 `tocKnown=false`、列表为空）。前端只负责说人话：
 * **目录未知就什么都不说** —— 把「这次没拿到目录」说成「没有旧缓存」会误导用户去清理。
 */

export type CacheOrphan = {
  chapterUrl: string
  title?: string | null
  chapterIndex?: number
  wordCount?: number
}

/** 展开时最多列几条，剩下的用「还有 N 章」兜住，避免长书一次把弹窗撑爆。 */
export const ORPHAN_PREVIEW_LIMIT = 8

export function orphanSummary(tocKnown: boolean | undefined, orphans: CacheOrphan[] | undefined): string | null {
  if (!tocKnown) return null
  const count = orphans?.length ?? 0
  if (count === 0) return null
  const words = (orphans ?? []).reduce((sum, orphan) => sum + (orphan.wordCount ?? 0), 0)
  return words > 0
    ? `另有 ${count} 章旧缓存已不在当前目录（约 ${words} 字）`
    : `另有 ${count} 章旧缓存已不在当前目录`
}

export function orphanPreview(orphans: CacheOrphan[] | undefined, limit = ORPHAN_PREVIEW_LIMIT): CacheOrphan[] {
  return (orphans ?? []).slice(0, Math.max(0, limit))
}
