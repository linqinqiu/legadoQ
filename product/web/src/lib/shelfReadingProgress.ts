export type ShelfReadingStatus = 'unread' | 'reading' | 'completed'

export interface ShelfReadingSummary {
  status: ShelfReadingStatus
  chapterNumber: number | null
  totalChapters: number
  percent: number | null
  heroLabel: string
  badgeLabel: string
  compactLabel: string
  railLabel: string
  actionLabel: string
}

export function describeShelfReading(item: {
  completed?: boolean
  chapterIndex?: number | null
  totalChapters?: number | null
}): ShelfReadingSummary {
  const totalChapters = typeof item.totalChapters === 'number'
    && Number.isFinite(item.totalChapters)
    && item.totalChapters > 0
    ? Math.floor(item.totalChapters)
    : 0

  if (item.completed) {
    return {
      status: 'completed',
      chapterNumber: null,
      totalChapters,
      percent: 100,
      heroLabel: '已读完',
      badgeLabel: '已读完',
      compactLabel: '已读完',
      railLabel: '已读完',
      actionLabel: '重新阅读',
    }
  }

  const hasChapter = typeof item.chapterIndex === 'number'
    && Number.isFinite(item.chapterIndex)
    && item.chapterIndex >= 0
  if (!hasChapter) {
    return {
      status: 'unread',
      chapterNumber: null,
      totalChapters,
      percent: 0,
      heroLabel: '尚未开始阅读',
      badgeLabel: '刚加入书架',
      compactLabel: '刚加入',
      railLabel: '尚未开始',
      actionLabel: '开始阅读',
    }
  }

  const chapterNumber = Math.floor(item.chapterIndex!) + 1
  const percent = totalChapters > 0
    ? Math.min(100, Math.round((chapterNumber / totalChapters) * 100))
    : null
  return {
    status: 'reading',
    chapterNumber,
    totalChapters,
    percent,
    heroLabel: `上次读到第 ${chapterNumber} 章${totalChapters > 0 ? ` / 共 ${totalChapters} 章` : ''}`,
    badgeLabel: `第 ${chapterNumber} 章`,
    compactLabel: `${chapterNumber}${totalChapters > 0 ? ` / ${totalChapters}` : ''} 章${percent === null ? '' : ` · ${percent}%`}`,
    railLabel: `第 ${chapterNumber} 章${percent === null ? '' : ` · ${percent}%`}`,
    actionLabel: '继续阅读',
  }
}
