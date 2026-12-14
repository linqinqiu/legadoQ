/**
 * 划词浮层的关闭判据（R6，2026-12-14）。
 *
 * 浮层贴的是**视口坐标**（`NoteDraft.x/y` 量自 `Range.getBoundingClientRect()`），
 * 正文一滚动/翻页/换章/改窗口，同一组坐标就落到别的字上了；不关掉，用户按下去的
 * 「划线 / 笔记」会挂到另一段文字上。这里只回答"这一次视口变化要不要关"，
 * 订阅哪些事件由 `ReaderScreen` 接线（`scroll` / `resize` / `chapterIndex` / `pageIndex`）。
 */
export type MarkingMenuDismissReason =
  | 'scroll'
  | 'page-turn'
  | 'chapter-change'
  | 'resize'
  /** 点正文别处，选区已经收掉：浮层还挂着就会指回旧字。 */
  | 'selection-collapsed'
  /** 目录/设置抽屉打开：浮层会盖在抽屉上（`canOpenMarkingMenu` 因此才挡着不让开）。 */
  | 'drawer-open'

export interface MarkingMenuDismissInput {
  /** 浮层当前是否开着（没有草稿就没有浮层）。 */
  open: boolean
  /** 浮层这份选区归属的章号（打开时记下的，不是"现在"的）。 */
  draftChapterIndex: number
  /** 现在所在的章号。 */
  currentChapterIndex: number
  reason: MarkingMenuDismissReason
}

/**
 * 返回 true = 必须关掉浮层并清掉选区。
 *
 * - 滚动 / 翻页 / 改窗口：坐标一定不再对应原来那几个字，**无条件关**。
 * - 选区收掉（点正文别处）：锚点文字没了，**无条件关**。
 * - 换章：只有草稿真不属于新章时才关。同一章重渲染（字号、主题、简繁转换）也可能带来
 *   chapter 对象变化，但 `draftChapterIndex` 相等，此时保留选区让人接着操作。
 */
export function planMarkingMenuDismiss(input: MarkingMenuDismissInput): boolean {
  if (!input.open) return false
  switch (input.reason) {
    case 'scroll':
    case 'page-turn':
    case 'resize':
    case 'selection-collapsed':
    case 'drawer-open':
      return true
    case 'chapter-change':
      return input.draftChapterIndex !== input.currentChapterIndex
  }
}
