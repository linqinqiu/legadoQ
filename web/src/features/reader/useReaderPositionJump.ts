import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { BookNote, BookSearchHit, Chapter } from '../../lib/api'
import { offsetToParagraph, textOffsetRect, type LogicalPosition } from './content/logicalPosition'
import { placeJump } from './content/jumpTarget'
import type { ScrollLanding } from './core/viewportAnchor'
import type { PositionIdentity } from './content/contentIdentity'
import { mangaJumpIndex, type MangaPage } from './content/mangaPages'
import {
  createJumpReturnPosition,
  resolveJumpReturnChapter,
  type JumpPosition,
  type JumpReturnPosition,
} from './jumpReturn'

/**
 * 笔记跳转带身份校验（R13）；搜索命中的偏移由服务端按当前正文算出，直接信任。
 * `pending` 里的目标跨章后才挂进 DOM，届时再按新章的正文身份落点。
 */
type NoteTarget = LogicalPosition & { chapterIndex: number; resolveIdentity?: boolean }

type SearchFlash = { chapterIndex: number; offset: number; term: string }

interface PositionJumpParams {
  bookUrl: string
  chapters: Chapter[]
  chapterIndex: number
  chapter: Chapter | null
  content: string
  loading: boolean
  setNotesPanel: (open: boolean) => void
  setActiveDrawer: (value: null) => void
  setBookSearchOpen: (open: boolean) => void
  setSearchFlash: (value: SearchFlash | null) => void
  changeChapter: (index: number, mode: 'first' | 'last' | 'auto') => void
  pendingNoteJumpRef: RefObject<NoteTarget | null>
  pageMode: string
  scrollToLogicalPosition: (position: NoteTarget) => ScrollLanding
  stride: number
  pageCount: number
  chunked: boolean
  renderLimit: number
  revealParagraph: (index: number) => void
  bodyRef: RefObject<HTMLDivElement | null>
  logicalMetaRef: RefObject<{ starts: number[]; checksum?: string; identity?: PositionIdentity | null } | null>
  setPageIndex: (index: number) => void
  readViewportPosition: () => JumpPosition | null
  isMangaMode: boolean
  mangaPageList: MangaPage[]
  setMangaIndex: (index: number) => void
}

/**
 * 阅读器「跳转到笔记 / 搜索命中」的导航原语，从 ReaderScreen 抽出来独立成 hook。
 *
 * 落点算法（滚动滚视口、分页换页码、跨章等正文挂进 DOM 再滚）原样保留，
 * 只是不再闭包 ReaderScreen 的几十个状态，便于单独阅读与测试。
 */
export function useReaderPositionJump(params: PositionJumpParams) {
  const {
    bookUrl, chapters, chapterIndex, chapter, content, loading,
    setNotesPanel, setActiveDrawer, setBookSearchOpen, setSearchFlash,
    changeChapter, pendingNoteJumpRef, pageMode,
    scrollToLogicalPosition, stride, pageCount, chunked, renderLimit,
    revealParagraph, bodyRef, logicalMetaRef, setPageIndex, readViewportPosition,
    isMangaMode, mangaPageList, setMangaIndex,
  } = params
  const [jumpReturn, setJumpReturn] = useState<JumpReturnPosition | null>(null)
  const pendingReturnRef = useRef(false)

  useEffect(() => {
    pendingReturnRef.current = false
    setJumpReturn(null)
  }, [bookUrl])

  /** 笔记跳转的身份校验：指纹对得上才用精确偏移，否则退回段号段首（R13）。 */
  const resolveIdentityTarget = useCallback((position: NoteTarget): NoteTarget => {
    const meta = logicalMetaRef.current
    const placement = placeJump({
      charOffset: position.charOffset,
      paragraphAnchor: position.paragraphAnchor,
      positionChecksum: position.positionChecksum,
      currentIdentity: meta?.identity ?? null,
      currentChecksum: meta?.checksum ?? null,
      starts: meta?.starts ?? [],
    })
    if (placement.degraded === 'none') return position
    return { ...position, charOffset: placement.charOffset }
  }, [logicalMetaRef])

  const jumpToNotePosition = useCallback((rawPosition: NoteTarget): boolean => {
    const position = rawPosition.resolveIdentity ? resolveIdentityTarget(rawPosition) : rawPosition
    if (isMangaMode) {
      const meta = logicalMetaRef.current
      const index = mangaJumpIndex({
        currentChapterUrl: chapter?.url,
        targetChapterUrl: chapters[position.chapterIndex]?.url,
        starts: meta?.starts ?? [],
        pages: mangaPageList,
        charOffset: position.charOffset,
      })
      if (index === null) return false
      setMangaIndex(index)
      return true
    }
    if (pageMode !== 'paginate') {
      /*
        分块章节里目标段可能还没挂出来：先补块，把落点交给 pending 的 effect，
        等这一轮渲染完再滚（直接滚会找不到那一段，然后悄悄退化成章首）。
      */
      if (chunked && logicalMetaRef.current?.starts.length) {
        const { index } = offsetToParagraph(logicalMetaRef.current.starts, position.charOffset)
        if (index >= renderLimit) {
          pendingNoteJumpRef.current = position
          revealParagraph(index)
          return false
        }
      }
      return scrollToLogicalPosition(position) !== 'none'
    }
    const meta = logicalMetaRef.current
    const body = bodyRef.current
    if (!meta?.starts.length || !body || stride <= 0) return false
    const section = body.querySelector<HTMLElement>(`.reader-page-chapter[data-chapter-index="${position.chapterIndex}"]`)
    const els = section ? Array.from(section.querySelectorAll<HTMLElement>('[data-paragraph-index]')) : []
    if (!els.length) return false
    const { index, within } = offsetToParagraph(meta.starts, position.charOffset)
    const target = els.find(el => Number(el.dataset.paragraphIndex ?? 0) === index) ?? els[0]
    const rect = textOffsetRect(target, within) ?? target.getBoundingClientRect()
    const offset = rect.left - body.getBoundingClientRect().left
    setPageIndex(Math.min(pageCount - 1, Math.max(0, Math.round(offset / stride))))
    return true
  }, [isMangaMode, chapter, chapters, mangaPageList, setMangaIndex, pageMode, scrollToLogicalPosition, resolveIdentityTarget, stride, pageCount, chunked, renderLimit, revealParagraph, pendingNoteJumpRef, bodyRef, logicalMetaRef, setPageIndex])

  const rememberCurrentPosition = useCallback((target: { chapterIndex: number; charOffset: number }) => {
    const source = readViewportPosition()
    const chapterUrl = source ? chapters[source.chapterIndex]?.url : undefined
    pendingReturnRef.current = false
    setJumpReturn(createJumpReturnPosition(source, target, chapterUrl))
  }, [chapters, readViewportPosition])

  /** 从「笔记」面板跳到那一条所在的章，并滚到它的位置（跨章异步，落点挂 ref 等 DOM）。 */
  const jumpToNote = (note: BookNote) => {
    const index = chapters.findIndex(item => item.url === note.chapterUrl)
    const targetChapterIndex = index >= 0 ? index : note.chapterIndex
    const target: NoteTarget = {
      chapterIndex: targetChapterIndex,
      charOffset: note.startOffset,
      paragraphAnchor: note.paragraphAnchor ?? '',
      positionChecksum: note.positionChecksum ?? '',
      // 笔记是按「写笔记那一刻的排版」存的偏移；当前正文身份未必是同一个（R13）。
      resolveIdentity: true,
    }
    if (index >= 0) rememberCurrentPosition(target)
    setNotesPanel(false)
    setActiveDrawer(null)
    if (index >= 0 && index !== chapterIndex) {
      pendingNoteJumpRef.current = target
      changeChapter(index, 'first')
      return
    }
    jumpToNotePosition(target)
  }

  /** 跳到搜索命中处：切章、滚到那一段、把关键词临时高亮几秒。 */
  const jumpToSearchHit = (hit: BookSearchHit, term: string) => {
    const index = chapters.findIndex(item => item.url === hit.chapterUrl)
    const targetChapterIndex = index >= 0 ? index : hit.chapterIndex
    const target: NoteTarget = {
      chapterIndex: targetChapterIndex,
      charOffset: hit.offset,
      paragraphAnchor: '',
      positionChecksum: '',
    }
    if (index >= 0) rememberCurrentPosition(target)
    setBookSearchOpen(false)
    setSearchFlash({ chapterIndex: targetChapterIndex, offset: hit.offset, term })
    if (index >= 0 && index !== chapterIndex) {
      pendingNoteJumpRef.current = target
      changeChapter(index, 'first')
      return
    }
    jumpToNotePosition(target)
  }

  const jumpToReturnPosition = () => {
    if (!jumpReturn) return
    const index = resolveJumpReturnChapter(jumpReturn, chapters)
    if (index === null) {
      pendingReturnRef.current = false
      setJumpReturn(null)
      return
    }
    const target: NoteTarget = { ...jumpReturn, chapterIndex: index }
    setNotesPanel(false)
    setActiveDrawer(null)
    setBookSearchOpen(false)
    if (index === chapterIndex) {
      pendingReturnRef.current = true
      if (jumpToNotePosition(target)) {
        pendingReturnRef.current = false
        setJumpReturn(null)
      }
      return
    }
    pendingReturnRef.current = true
    pendingNoteJumpRef.current = target
    changeChapter(index, 'first')
  }

  const dismissJumpReturn = () => {
    pendingReturnRef.current = false
    setJumpReturn(null)
  }

  /** 跨章跳转的落点：正文挂进 DOM 之后才能滚，所以挂在 ref 上等这一条 effect。 */
  useEffect(() => {
    const pending = pendingNoteJumpRef.current
    if (!pending || loading || !content || !chapter) return
    if (chapters[pending.chapterIndex]?.url !== chapter.url) return
    if (jumpToNotePosition(pending)) {
      pendingNoteJumpRef.current = null
      if (pendingReturnRef.current) {
        pendingReturnRef.current = false
        setJumpReturn(null)
      }
    }
  }, [chapters, content, loading, chapter, jumpToNotePosition, pendingNoteJumpRef])

  return {
    jumpToNote,
    jumpToSearchHit,
    jumpReturn,
    rememberCurrentPosition,
    jumpToReturnPosition,
    dismissJumpReturn,
  }
}
