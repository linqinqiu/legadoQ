import { useEffect } from 'react'
import { readingLog } from '../../lib/api'
import {
  READING_LOG_TICK_MS,
  createReadingLogClock,
  flushReadingLogClock,
  tickReadingLogClock,
} from './content/readingLog'

export interface ReadingLogOptions {
  sourceId: string
  bookUrl: string
  bookName: string
  chapterIndex: number
  /** 当前章节地址：服务端据此把章序归一到目录现查值（旧客户端/缺省时走原路径）。 */
  chapterUrl?: string
}

/**
 * 阅读记录（PROPOSAL-019 D）：在阅读页停留计时，每攒够 30 秒上报一段。
 *
 * 只在页面**可见**时计时（切到别的标签页 / 锁屏不算在读）；换章时把没满 30 秒的零头也报上去 ——
 * 否则「每章只读二十秒」的读者一条记录都不会有。上报失败只吞掉：它是统计，丢了不影响读书。
 * 依赖里带 `chapterIndex` 是故意的：换章就是一次收尾。
 *
 * 从 `ReaderScreen.tsx` 搬出来，行为与依赖未改。
 */
export function useReadingLog({ sourceId, bookUrl, bookName, chapterIndex, chapterUrl }: ReadingLogOptions) {
  useEffect(() => {
    const index = chapterIndex
    let clock = createReadingLogClock(Date.now(), document.visibilityState !== 'hidden')
    const report = (seconds: number) => {
      if (seconds <= 0) return
      void readingLog.add({
        sourceId,
        bookUrl,
        bookName,
        chapterIndex: index,
        chapterUrl,
        seconds,
      }).catch(() => undefined)
    }
    const advance = (visible = clock.visible) => {
      const next = tickReadingLogClock(clock, Date.now(), visible)
      clock = next.clock
      if (next.report !== null) report(next.report)
    }
    const timer = window.setInterval(advance, READING_LOG_TICK_MS)
    // 可见性切换：先按旧状态结算到此刻，再从新状态开始计时。
    const onVisibility = () => {
      advance()
      clock = { ...clock, visible: document.visibilityState !== 'hidden', last: Date.now() }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      advance()
      report(flushReadingLogClock(clock))
    }
  }, [bookName, bookUrl, chapterIndex, sourceId])
}
