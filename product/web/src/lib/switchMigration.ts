import type { Chapter, SourceSwitchMapping, SourceSwitchNotes } from './api/types'

/**
 * 换源结果 → 人话（P0-1）。
 *
 * 换源以前只回答「换好了没有」，用户看不到笔记/进度到底有没有跟过来。服务端现在会带回
 * 逐章匹配统计与笔记搬迁结果（`SourceSwitchResponse`），这里把两个统计翻成一句提示：
 * 匹配率低要能看出来（否则用户以为进度准了），位置不准的笔记条数也要点名。
 *
 * 只做翻译，不做判断：0 条就不提，全对就说全对。
 */
export function describeSwitchMigration(
  mapping: SourceSwitchMapping | null | undefined,
  notes: SourceSwitchNotes | null | undefined,
): string | null {
  const parts: string[] = []
  const total = mapping?.total ?? 0
  if (mapping && total > 0) {
    const matched = mapping.exact + mapping.high
    const soft = mapping.medium + mapping.low
    let text = `章节匹配 ${matched}/${total}`
    if (soft > 0) text += `，${soft} 章按标题近似`
    parts.push(text)
  }
  const migrated = notes?.migrated ?? 0
  if (migrated > 0) {
    let text = `迁移 ${migrated} 条笔记/书签`
    const stale = notes?.stale ?? 0
    if (stale > 0) text += `（${stale} 条位置待校准）`
    parts.push(text)
  }
  if (parts.length === 0) return null
  return parts.join('；')
}

/** 弹窗里已经抓到的新目录 → 请求里的 `newChapters` 提示（服务端据此匹配，不依赖目录缓存）。 */
export function toTocHints(chapters: Chapter[] | null | undefined) {
  if (!chapters?.length) return undefined
  const hints = chapters
    .filter(chapter => chapter && chapter.url && chapter.title)
    .map(chapter => ({
      index: chapter.index,
      title: chapter.title,
      url: chapter.url,
    }))
  return hints.length > 0 ? hints : undefined
}

/** 换源完成后的统一提示：没有统计时退回「已换源」，有统计就带上迁移信息。 */
export function switchSuccessMessage(bookName: string, detail: string | null): string {
  return detail ? `《${bookName}》换源完成：${detail}` : `《${bookName}》已换源`
}
