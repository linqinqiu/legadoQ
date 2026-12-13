/**
 * 刷新目录后「正在读的那一章」落到新表哪个下标（纯函数）。
 *
 * 站点改版后章节 URL 可能整批变化：先按 **URL** 找回（章节身份比序号稳），
 * 找不到才退回同序号；卷分组头没有正文地址，不能当作当前章打开，往后挪到第一个正文章。
 *
 * 判据见 `product/web/test/RefreshedTocIndex.test.ts`。
 */

export type RefreshedChapterLike = { url?: string; isVolume?: boolean }

export function resolveRefreshedIndex(
  chapters: readonly RefreshedChapterLike[],
  currentUrl: string | undefined,
  currentIndex: number,
): number {
  let nextIndex = currentUrl ? chapters.findIndex(item => item.url === currentUrl) : -1
  if (nextIndex < 0) nextIndex = Math.min(currentIndex, chapters.length - 1)
  while (nextIndex < chapters.length - 1 && chapters[nextIndex]?.isVolume) nextIndex += 1
  return nextIndex
}
