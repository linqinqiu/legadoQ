/**
 * 把「选区落点」算成一条笔记草稿 + 一份给 AI 的选区快照。
 *
 * 2026-12-09 从 `useReaderNotes.buildSelectionDraft` 的算术段抽出（A5-2）：
 * 原来 DOM 抓取与偏移计算混在一个函数里，跨段求和、续接章的归属、摘录长度夹取
 * 都没法单独验证。这里只做纯算术，DOM（Range / TreeWalker / getBoundingClientRect）
 * 仍留在 `useReaderNotes`，两边用 `SelectedRange` 交接。
 *
 * 偏移口径沿用「章内字符偏移」：段落起点（`paragraphStarts`）+ 段内偏移，
 * 不用像素/列号 —— 字号、字体、分栏一改位置就跳。
 */
import type { NoteDraft } from '../notes/NoteToolbar'
import type { setSelectionFromDraft } from '../../../lib/selectionStore'

/** DOM 侧量出来的选区落点（段落号 + 段内偏移 + 屏幕坐标）。 */
export interface SelectedRange {
  /** 选区起点所在段落（`data-paragraph-index`），含端。 */
  startParagraph: number
  /** 选区终点所在段落；跨段时大于 `startParagraph`。 */
  endParagraph: number
  /** 选区起点在起点段落里的字符偏移。 */
  startOffsetInParagraph: number
  /** 选区终点在终点段落里的字符偏移。 */
  endOffsetInParagraph: number
  /** 选中原文（已 trim）。 */
  excerpt: string
  /** 选区中心的视口坐标 x。 */
  x: number
  /** 选区顶部的视口坐标 y。 */
  y: number
  /** 起点段落容器上声明的章号；续接上来的下一章也在同一容器里，不能一律按锚点章记。 */
  ownerIndex: number
}

/** 算偏移需要的书与章信息。 */
export interface SelectionContext {
  /** 本章每个段落的章内起点（`paragraphStarts[i]`）。 */
  paragraphStarts: number[]
  /** 回落的章号：`ownerIndex` 不是有限数时用它。 */
  chapterIndex: number
  /** 用来取 `chapterUrl` / `chapterTitle` 的目录。 */
  chapters: ReadonlyArray<{ url: string; title: string }>
  sourceId: string
  bookUrl: string
  bookName: string
  /**
   * 段内偏移是否与 `paragraphStarts` 同属一个坐标空间（缺省 true）。
   *
   * `scriptMode !== 'off'` 时正文是**转写后**的文字，DOM 量出来的段内偏移属于转写空间，
   * 而 `paragraphStarts` 由转写前的段落重建 —— 两者相加会整体跑偏（AUD-07）。
   * 这类情况下只保留段首这一个稳定坐标，段内精度交给 `excerpt` 指纹：
   * 高亮本来就按 `text.indexOf(excerpt)` 画，跳转与重定位也都会用摘录兜底。
   */
  offsetTrusted?: boolean
}

export interface BuiltSelection {
  draft: NoteDraft
  selection: Parameters<typeof setSelectionFromDraft>[0]
}

/**
 * 选区 → 笔记草稿。返回 `null` 的条件与旧内联实现一致：没有摘录、段落号非法。
 */
export function buildSelectionDraft(range: SelectedRange, context: SelectionContext): BuiltSelection | null {
  const excerpt = range.excerpt.trim()
  if (!excerpt) return null
  if (range.startParagraph < 0 || range.endParagraph < range.startParagraph) return null
  const ownerIndex = Number.isFinite(range.ownerIndex) ? range.ownerIndex : context.chapterIndex
  const trusted = context.offsetTrusted !== false
  const paraStart = context.paragraphStarts[range.startParagraph] ?? 0
  // 转写后的正文里，段内偏移与 `paragraphStarts` 不是同一个坐标空间：混用会让整条笔记的偏移跑偏。
  // 只丢段内精度，段首仍是两种空间都成立的位置，段内位置由 `excerpt` 在高亮与重定位处找回。
  const startOffset = trusted ? paraStart + range.startOffsetInParagraph : paraStart
  // 终点不许落在起点之前：跨段边界或摘录被裁剪时，以摘录长度兜底。
  const endOffset = trusted
    ? Math.max((context.paragraphStarts[range.endParagraph] ?? 0) + range.endOffsetInParagraph, startOffset + excerpt.length)
    : startOffset + excerpt.length
  const chapterUrl = context.chapters[ownerIndex]?.url ?? ''
  const chapterTitle = context.chapters[ownerIndex]?.title ?? ''
  return {
    draft: {
      id: null, chapterIndex: ownerIndex, chapterUrl, startOffset, endOffset, excerpt, text: '',
      x: range.x, y: range.y,
    },
    selection: {
      excerpt, chapterIndex: ownerIndex, chapterUrl, startOffset, endOffset,
      sourceId: context.sourceId, bookUrl: context.bookUrl, bookName: context.bookName,
      chapterTitle, x: range.x, y: range.y,
    },
  }
}
