import { useEffect, useState } from 'react'
import { type ReadingLogEntry, readingLog } from '../../lib/api'
import { zh } from '../../i18n/zh'
import { useEscapeClose } from '../../lib/useEscapeClose'
import { formatDuration, localDay, summarizeReading, type ReadingStats } from './content/readingStats'

/**
 * 阅读统计（R3 审计：后端 `reading-log` 一直只写不显示，这是上游有、本仓缺的唯一视图类功能）。
 *
 * 只读、只聚合：数据来自 `/api/reading-log?days=30`，没有记录就显示 0，不估算、不补零。
 */
export function ReaderStatsDialog({ onClose }: { onClose: () => void }) {
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [stats, setStats] = useState<ReadingStats | null>(null)
  const [clearing, setClearing] = useState(false)
  const [notice, setNotice] = useState('')
  useEscapeClose(onClose)

  /** 清除统计：整表清空，只删阅读时长，不碰进度与书架。要二次确认，避免误点。 */
  async function clearStats() {
    if (!window.confirm('清除全部阅读统计？只删阅读时长记录，不影响书架与阅读进度。')) return
    setClearing(true)
    setNotice('')
    try {
      await readingLog.clear()
      setStats(summarizeReading([], localDay()))
      setNotice('已清除')
    } catch {
      setNotice('清除失败，稍后再试')
    } finally {
      setClearing(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    readingLog.list(30)
      .then((entries: ReadingLogEntry[]) => {
        if (cancelled) return
        setStats(summarizeReading(entries, localDay()))
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setFailed(true)
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="dialog-shell reader-stats" role="dialog" aria-modal="true" aria-label="阅读统计" onClick={event => event.stopPropagation()}>
        <header className="reader-stats-head">
          <h3>阅读统计</h3>
          <span className="reader-stats-range">最近 30 天</span>
          <button type="button" className="reader-stats-clear" disabled={loading || clearing} onClick={() => void clearStats()}>
            {clearing ? '清除中…' : '清除统计'}
          </button>
          <button type="button" className="overlay-close" aria-label={zh.common.close} onClick={onClose}>×</button>
        </header>
        {notice && <p className="reader-stats-empty" role="status">{notice}</p>}
        {loading ? (
          <p className="reader-stats-empty">正在统计…</p>
        ) : failed ? (
          <p className="reader-stats-empty">读不到阅读记录（只影响这个面板，不影响阅读）。</p>
        ) : stats && stats.totalSeconds === 0 ? (
          <p className="reader-stats-empty">最近 30 天还没有阅读记录。</p>
        ) : stats ? (
          <>
            <div className="reader-stats-grid">
              <div className="reader-stats-cell"><b>{formatDuration(stats.todaySeconds)}</b><span>今天</span></div>
              <div className="reader-stats-cell"><b>{formatDuration(stats.totalSeconds)}</b><span>30 天累计</span></div>
              <div className="reader-stats-cell"><b>{stats.activeDays} 天</b><span>有阅读</span></div>
              <div className="reader-stats-cell"><b>{stats.streakDays} 天</b><span>连续阅读</span></div>
            </div>
            {stats.topBooks.length > 0 && (
              <section className="reader-stats-books">
                <h4>读得最多</h4>
                <ol>
                  {stats.topBooks.map(book => (
                    <li key={book.name}><span>{book.name}</span><em>{formatDuration(book.seconds)}</em></li>
                  ))}
                </ol>
              </section>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}
