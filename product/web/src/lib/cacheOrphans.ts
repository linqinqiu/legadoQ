/**
 * 「旧缓存」摘要：缓存里还留着、但已不在当前目录的章节。
 *
 * 判定在服务端做（目录缺失/为空时 `tocKnown=false`、列表为空）。前端只负责说人话：
 * **目录未知就什么都不说** —— 把「这次没拿到目录」说成「没有旧缓存」会误导用户去清理。
 */

export type CacheOrphan = {
  chapterUrl: string
  title?: string | null
  chapterIndex?: number
  wordCount?: number
}

/** 展开时最多列几条，剩下的用「还有 N 章」兜住，避免长书一次把弹窗撑爆。 */
export const ORPHAN_PREVIEW_LIMIT = 8

export function orphanSummary(tocKnown: boolean | undefined, orphans: CacheOrphan[] | undefined): string | null {
  if (!tocKnown) return null
  const count = orphans?.length ?? 0
  if (count === 0) return null
  const words = (orphans ?? []).reduce((sum, orphan) => sum + (orphan.wordCount ?? 0), 0)
  return words > 0
    ? `另有 ${count} 章旧缓存已不在当前目录（约 ${words} 字）`
    : `另有 ${count} 章旧缓存已不在当前目录`
}

export function orphanPreview(orphans: CacheOrphan[] | undefined, limit = ORPHAN_PREVIEW_LIMIT): CacheOrphan[] {
  return (orphans ?? []).slice(0, Math.max(0, limit))
}

export type CacheOrphanText = {
  chapterUrl: string
  title: string
  chapterIndex?: number
  content?: string
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

/**
 * 把导出的旧缓存章拼成一份纯文本。
 *
 * 目的不是还原排版，而是**清理缓存前留个底**：所以每章必须带原地址 —— 服务端就是按
 * URL 认章存的，地址是把正文对回旧章节的唯一凭据。正文缺失的章明确写「（正文为空）」，
 * 不做静默跳过。
 */
export function orphanExportText(bookName: string, chapters: CacheOrphanText[], now: Date = new Date()): string {
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`
  const lines: string[] = [`书名：${bookName}`, `导出于：${stamp}`, `共 ${chapters.length} 章旧缓存`, '']
  chapters.forEach((chapter, index) => {
    lines.push(`===== 第 ${index + 1} 章：${chapter.title} =====`)
    lines.push(`原地址：${chapter.chapterUrl}`)
    lines.push('')
    lines.push(chapter.content && chapter.content.trim() ? chapter.content : '（正文为空）')
    lines.push('')
  })
  return lines.join('\n')
}

/** 下载文件名：去掉路径分隔符与 Windows 非法字符，避免部分系统把文件写到意外位置。 */
export function orphanExportFileName(bookName: string, now: Date = new Date()): string {
  const safe = (bookName || '未知书籍').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)
  return `${safe}-旧缓存-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.txt`
}
