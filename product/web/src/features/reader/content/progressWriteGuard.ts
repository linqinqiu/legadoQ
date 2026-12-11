/**
 * 写存档前的取样判定（G1-02 · S4）。
 *
 * 取样点每 1.2s 或显式 `persist` 时跑一次。三种状态下量出来的位置不可信，必须压掉：
 * - `loading`：这一段时间 DOM 里还是上一章/骨架，`pageIndex` 也已被重置成 0；
 *   2026-12-04 探针证据：离开第 3 页后重开，loading 里连存了几次（page=0、charOffset 672/1349），
 *   把第 3 页的准确位置覆盖掉，回来落在第 2 页。
 * - `chapterLoaded` 为假：切章过渡中，屏幕上仍是旧章正文而 `currentRef` 已经指向新章。
 * - `restored` 为假（AUD-06）：初次加载的落点恢复还没完成，此时的滚动事件来自程序化滚动
 *   （`scrollTo` / 连帧重试）和布局抖动，用户并没有主动移动，记下来只会污染存档。
 *
 * 纯判定，不碰写入时机：调用方拿 `reason` 记一条日志后自己 return。
 */
export type ProgressWriteContext = {
  /** 初次加载的落点恢复是否已落版（`restoredRef`）。 */
  restored: boolean
  /** 正文是否在加载中。 */
  loading: boolean
  /** 已加载的正文是否就是当前章（`loadedChapterUrl === chapter.url`）。 */
  chapterLoaded: boolean
}

export type ProgressWriteReason = 'loading' | 'chapter-not-loaded' | 'restoring'

export type ProgressWriteDecision = {
  suppress: boolean
  reason?: ProgressWriteReason
}

export function shouldSuppressProgressWrite(ctx: ProgressWriteContext): ProgressWriteDecision {
  // 顺序即优先级：加载中连章都是旧的，先按 loading 判，日志里才不会冤枉「切章」。
  if (ctx.loading) return { suppress: true, reason: 'loading' }
  if (!ctx.chapterLoaded) return { suppress: true, reason: 'chapter-not-loaded' }
  if (!ctx.restored) return { suppress: true, reason: 'restoring' }
  return { suppress: false }
}
