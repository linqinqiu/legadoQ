/**
 * 朗读定位只认当前章自己的 DOM。
 *
 * 分页会在当前章前面续接上一章（head），滚动会在后面续接下一章（tail）。
 * 这些章节的段号都从 0 开始，不能拿来解释当前章的 ttsData。
 */
export function findTtsChapter(
  root: ParentNode,
  pageMode: string,
  chapterIndex: number,
): HTMLElement | null {
  const selector = pageMode === 'paginate'
    ? `.reader-paginated-column-body .reader-page-chapter[data-chapter-index="${chapterIndex}"]`
    : `.reading-content .reader-flow-chapter[data-chapter-index="${chapterIndex}"]`
  return root.querySelector<HTMLElement>(selector)
}
