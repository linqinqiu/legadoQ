/**
 * 续读落点解析（G1-02 审计 S1 / AUD-01）。
 *
 * 只解决「打开书时该从哪一章继续」这一个问题，不改持久化契约、不动 Schema/DTO。
 *
 * 背景：`reading_progress` 同时记了 `chapterIndex` 与 `chapterUrl`。目录重排（插章、删章、
 * 换源取目录）之后序号会漂移，而 URL 才是章节的稳定身份——运行期刷新目录本来就用
 * `chapters.findIndex(c => c.url === currentUrl)`，冷启动却只信序号，两边口径不一致。
 * 这里把口径统一成：**URL 命中优先，序号只在 URL 缺失或未命中时兜底**，
 * 兜底顺序与旧行为一致（progress.chapterIndex → 书架条目 chapterIndex → 0），不会让
 * 「没有 URL 的老进度」变得更差。
 */

export type ResumeReason = 'url' | 'index' | 'item' | 'first'

export interface ResumeChapterLike {
  url: string
}

export interface ResumeProgressLike {
  chapterUrl?: string | null
  chapterIndex?: number | null
}

export interface ResumeResolution {
  /** 章节数组下标，保证落在 `[0, chapters.length - 1]`。 */
  index: number
  reason: ResumeReason
}

const isIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function resolveResumeIndex(
  chapters: readonly ResumeChapterLike[],
  progress?: ResumeProgressLike | null,
  itemIndex?: number | null,
): ResumeResolution {
  const count = chapters.length
  if (count === 0) return { index: 0, reason: 'first' }
  const clamp = (index: number) => Math.min(index, count - 1)

  const url = progress?.chapterUrl?.trim()
  if (url) {
    const hit = chapters.findIndex(chapter => chapter.url === url)
    if (hit >= 0) return { index: hit, reason: 'url' }
  }

  if (isIndex(progress?.chapterIndex)) return { index: clamp(progress.chapterIndex), reason: 'index' }
  if (isIndex(itemIndex)) return { index: clamp(itemIndex), reason: 'item' }
  return { index: 0, reason: 'first' }
}
