import type { ReactNode } from 'react'
import type { BookNote } from '../../../lib/api'
import { renderNoteHighlights } from '../NoteHighlights'

/** 刚跳过来的搜索命中：只画在锚点章的那一段上。 */
export type SearchFlash = { chapterIndex: number; offset: number; term: string }

export type ParagraphRenderInput = {
  rawLine: string
  pIndex: number
  /** 这段正文属于哪一章（续接进来的下一章与当前章不同）。 */
  ownerIndex: number
  chapterIndex: number
  /** 本章段起点偏移；续接进来的下一章没有这份数据，硬算会标错。 */
  paragraphStarts: readonly number[]
  searchFlash: SearchFlash | null
  ttsActive: boolean
  activeParagraphIndex: number
  /** 朗读正在念的那一句的原文（没有则 null）。 */
  currentChunkText: string | null
  notes: readonly BookNote[]
  openNote: (note: BookNote, x: number, y: number) => void
}

/**
 * 一段正文怎么画：笔记高亮 > 搜索命中 > 朗读句 > 原样。
 *
 * 优先级是**固定的**，不是随手排的：一段里「笔记高亮」与「朗读到哪句」叠着画不出来，
 * 笔记优先（用户自己划的比机器的朗读位置重要）；搜索命中只在锚点章那一段上画。
 *
 * 从 `ReaderScreen` 搬出来，是因为它曾经是外壳里最长的纯渲染函数之一，
 * 而它需要的东西（notes / tts / searchFlash）全是外部传进来的值 —— 没有 hook、没有副作用。
 */
export function renderParagraphContent(input: ParagraphRenderInput): ReactNode {
  const { rawLine, pIndex, ownerIndex, chapterIndex, paragraphStarts, searchFlash,
    ttsActive, activeParagraphIndex, currentChunkText, notes, openNote } = input

  const highlighted = renderNoteHighlights(rawLine, ownerIndex, notes as BookNote[], openNote)
  if (highlighted) return highlighted

  /*
    刚跳过来的搜索命中：只画在锚点章的那一段上。段起点来自本章 `paragraphStarts`，
    续接进来的下一章没有这份偏移，硬算会标错位置。
    偏移对不上（正文被源站改过）时退回本段里找关键词，找不到就安静地不高亮 —— 位置照旧滚到了。
  */
  if (searchFlash && ownerIndex === chapterIndex && searchFlash.chapterIndex === chapterIndex) {
    const start = paragraphStarts[pIndex] ?? 0
    const local = searchFlash.offset - start
    const at = local >= 0 && rawLine.startsWith(searchFlash.term, local) ? local : rawLine.indexOf(searchFlash.term)
    if (at >= 0) {
      const end = at + searchFlash.term.length
      return (
        <>
          {rawLine.slice(0, at)}
          <mark className="reader-search-hit">{rawLine.slice(at, end)}</mark>
          {rawLine.slice(end)}
        </>
      )
    }
  }

  if (!ttsActive || activeParagraphIndex !== pIndex || !currentChunkText) {
    return rawLine
  }
  const sIdx = rawLine.indexOf(currentChunkText)
  if (sIdx >= 0) {
    return (
      <>
        {rawLine.slice(0, sIdx)}
        <span className="tts-active-sentence">{currentChunkText}</span>
        {rawLine.slice(sIdx + currentChunkText.length)}
      </>
    )
  }
  return rawLine
}
