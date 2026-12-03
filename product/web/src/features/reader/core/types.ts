/**
 * 阅读器核心：会话与位置的**纯模型**。
 *
 * 这里不碰 DOM、不碰 React、不发请求 —— 桌面外壳、移动外壳与过渡期的旧
 * `ReaderScreen` 都只把这里当作唯一的状态来源。
 *
 * 设计约束（见 `docs/research/研究-阅读器重构方向与分期-2026-12-03.md`）：
 * - 位置只存「章 + 逻辑位置」，不存页码/滚动比例（那些是布局派生）。
 * - 换章、翻页、跳转都走同一个 reducer，外壳不得自己改 `currentIndex`。
 * - 目录刷新时按 URL 认章：找不到才退回邻近下标，绝不按序号硬对。
 */
import type { LogicalPosition } from '../content/logicalPosition'

/** 一个可阅读的章节。`url` 是规则里认章的身份，`index` 只是当前目录里的顺序。 */
export type ChapterRef = {
  index: number
  url: string
  title: string
  /**
   * 卷分组头（只用来在目录里分段，没有正文地址）。
   * 换章/跨章翻页都必须跳过它 —— 否则会「打开」一个只有标题的空章。
   */
  isVolume?: boolean
}

export type LayoutMode = 'scroll' | 'paginate'

export type SessionStatus = 'idle' | 'loading' | 'ready' | 'error'

/** 恢复/跳转目标：章下标 + 章内逻辑位置。 */
export type ReadingTarget = {
  chapterIndex: number
  position: LogicalPosition
}

export type ReaderSession = {
  bookUrl: string
  sourceId: string
  chapters: ChapterRef[]
  currentIndex: number
  /** 打开后要恢复到的位置；`null` 表示从头读。 */
  pending: ReadingTarget | null
  layout: LayoutMode
  status: SessionStatus
  error: string | null
}

export type SessionAction =
  | { type: 'open'; bookUrl: string; sourceId: string; target?: ReadingTarget | null }
  | { type: 'chapters'; chapters: ChapterRef[] }
  | { type: 'start'; target?: ReadingTarget | null }
  | { type: 'loaded' }
  | { type: 'failed'; error: string }
  | { type: 'jump'; target: ReadingTarget }
  | { type: 'turn'; delta: -1 | 1 }
  | { type: 'layout'; layout: LayoutMode }

export function emptyPosition(): LogicalPosition {
  return { charOffset: 0, paragraphAnchor: 'p0', positionChecksum: '' }
}
