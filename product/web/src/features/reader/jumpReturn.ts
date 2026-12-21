import type { LogicalPosition } from './content/logicalPosition'

export type JumpPosition = LogicalPosition & {
  chapterIndex: number
  resolveIdentity?: boolean
}

export type JumpReturnPosition = JumpPosition & {
  chapterUrl?: string
}

type JumpTarget = Pick<JumpPosition, 'chapterIndex' | 'charOffset'>

export function createJumpReturnPosition(
  source: JumpPosition | null | undefined,
  target: JumpTarget | null | undefined,
  chapterUrl?: string,
): JumpReturnPosition | null {
  if (!source || !Number.isInteger(source.chapterIndex) || source.chapterIndex < 0) return null
  if (!Number.isFinite(source.charOffset) || source.charOffset < 0) return null
  if (
    target
    && source.chapterIndex === target.chapterIndex
    && Math.abs(source.charOffset - target.charOffset) < 1
  ) return null
  return {
    ...source,
    resolveIdentity: true,
    ...(chapterUrl ? { chapterUrl } : {}),
  }
}

export function resolveJumpReturnChapter(
  position: JumpReturnPosition,
  chapters: readonly { url: string }[],
): number | null {
  if (position.chapterUrl) {
    const index = chapters.findIndex(chapter => chapter.url === position.chapterUrl)
    return index >= 0 ? index : null
  }
  return Number.isInteger(position.chapterIndex)
    && position.chapterIndex >= 0
    && position.chapterIndex < chapters.length
    ? position.chapterIndex
    : null
}
