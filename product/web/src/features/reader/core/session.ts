import type { ChapterRef, ReadingTarget, ReaderSession, SessionAction } from './types'
import { emptyPosition } from './types'
import { clampIndex, normalizeTarget } from './position'

export function createSession(bookUrl: string, sourceId: string, layout: ReaderSession['layout'] = 'scroll'): ReaderSession {
  return {
    bookUrl,
    sourceId,
    chapters: [],
    currentIndex: 0,
    pending: null,
    layout,
    status: 'idle',
    error: null,
  }
}

/** 目录刷新时按 URL 找回当前章：找不到才退回原下标（夹到新目录范围内）。 */
function reindexAfterRefresh(state: ReaderSession, chapters: ChapterRef[]): number {
  if (chapters.length === 0) return 0
  const currentUrl = state.chapters[state.currentIndex]?.url
  if (currentUrl) {
    const found = chapters.findIndex(chapter => chapter.url === currentUrl)
    if (found >= 0) return found
  }
  return clampIndex(state.currentIndex, chapters.length)
}

export function reduceSession(state: ReaderSession, action: SessionAction): ReaderSession {
  switch (action.type) {
    case 'open':
      return {
        ...state,
        bookUrl: action.bookUrl,
        sourceId: action.sourceId,
        chapters: [],
        currentIndex: 0,
        pending: action.target ?? null,
        status: 'loading',
        error: null,
      }
    case 'chapters': {
      const chapters = action.chapters.slice()
      const currentIndex = reindexAfterRefresh(state, chapters)
      return { ...state, chapters, currentIndex }
    }
    case 'start':
      return {
        ...state,
        pending: action.target ?? state.pending,
        status: 'loading',
        error: null,
      }
    case 'loaded':
      return { ...state, pending: null, status: 'ready', error: null }
    case 'failed':
      return { ...state, status: 'error', error: action.error }
    case 'jump': {
      const target = normalizeTarget(state.chapters, action.target)
      if (!target) return state
      return { ...state, currentIndex: target.chapterIndex, pending: target, status: 'loading', error: null }
    }
    case 'turn': {
      // 跨章翻页也要跳过卷分组头：卷头没有正文地址，停在那里等于空章。
      const nextIndex = nextReadableIndex(state.chapters, state.currentIndex, action.delta)
      if (nextIndex === null) return state
      // 目标章的落点交给外壳：有该章上次位置就恢复，否则章首/章尾。
      return { ...state, currentIndex: nextIndex, pending: null, status: 'loading', error: null }
    }
    case 'layout':
      return { ...state, layout: action.layout }
    default:
      return state
  }
}

/**
 * 从 `from` 朝 `to` 的方向找最近的**可读**章（跳过卷分组头）。
 *
 * 返回值可能越界（-1 或 chapters.length），由调用方决定是提示「已是第一章/最后一章」
 * 还是夹回边界 —— 与 `ReaderScreen.changeChapter` 的历史行为一致，别在这里静默夹取，
 * 否则「点最后一卷的末章」会变成「停在原地」而不是「已是最后一章」。
 */
export function readableIndexTowards(chapters: ChapterRef[], from: number, to: number): number {
  if (chapters.length === 0) return 0
  const direction = to >= from ? 1 : -1
  let index = to
  while (index >= 0 && index < chapters.length && chapters[index]?.isVolume) index += direction
  return index
}

/** 从当前章按 `delta` 翻一章；越界或只剩卷头时返回 null。 */
export function nextReadableIndex(chapters: ChapterRef[], from: number, delta: -1 | 1): number | null {
  if (chapters.length === 0) return null
  let index = from + delta
  while (index >= 0 && index < chapters.length && chapters[index]?.isVolume) index += delta
  return index >= 0 && index < chapters.length ? index : null
}

export function currentChapter(state: ReaderSession): ChapterRef | null {
  return state.chapters[state.currentIndex] ?? null
}

export function canTurn(state: ReaderSession, delta: -1 | 1): boolean {
  const next = state.currentIndex + delta
  return next >= 0 && next < state.chapters.length
}

/** 外壳打开章节时用它决定从哪读：恢复目标优先，其次章首。 */
export function targetForOpen(state: ReaderSession): ReadingTarget {
  if (state.pending && state.pending.chapterIndex === state.currentIndex) return state.pending
  return { chapterIndex: state.currentIndex, position: emptyPosition() }
}
