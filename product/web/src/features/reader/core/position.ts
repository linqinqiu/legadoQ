import type { ChapterRef, ReadingTarget } from './types'

export function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index) || length <= 0) return 0
  return Math.min(Math.max(0, Math.floor(index)), length - 1)
}

/** 把任意来路的目标夹进当前目录；目录为空时返回 null（没有可读的章）。 */
export function normalizeTarget(chapters: readonly ChapterRef[], target: ReadingTarget): ReadingTarget | null {
  if (chapters.length === 0) return null
  const chapterIndex = clampIndex(target.chapterIndex, chapters.length)
  const position = target.position ?? { charOffset: 0, paragraphAnchor: 'p0', positionChecksum: '' }
  return {
    chapterIndex,
    position: {
      charOffset: Math.max(0, Math.floor(Number.isFinite(position.charOffset) ? position.charOffset : 0)),
      paragraphAnchor: typeof position.paragraphAnchor === 'string' && position.paragraphAnchor ? position.paragraphAnchor : 'p0',
      positionChecksum: typeof position.positionChecksum === 'string' ? position.positionChecksum : '',
    },
  }
}

export function sameTarget(a: ReadingTarget | null, b: ReadingTarget | null): boolean {
  if (!a || !b) return a === b
  return (
    a.chapterIndex === b.chapterIndex &&
    a.position.charOffset === b.position.charOffset &&
    a.position.paragraphAnchor === b.position.paragraphAnchor &&
    a.position.positionChecksum === b.position.positionChecksum
  )
}

/** 相对进度（0..1），只用于进度条，不参与落盘。 */
export function overallProgress(chapters: readonly ChapterRef[], target: ReadingTarget | null, chapterProgress = 0): number {
  if (chapters.length === 0) return 0
  const index = clampIndex(target?.chapterIndex ?? 0, chapters.length)
  const within = Math.min(1, Math.max(0, chapterProgress))
  return (index + within) / chapters.length
}
