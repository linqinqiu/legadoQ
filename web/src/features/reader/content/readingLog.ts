/**
 * 阅读停留计时的纯账本（`useReadingLog` 的定时器部分）。
 *
 * 规则：只有页面可见的时间算「在读」；每攒满 30 秒上报一次（四舍五入取整）；
 * 换章/卸载时把零头冲掉。抽成纯函数是为了给这些边界补判据——hook 里只剩
 * `setInterval` 与 `visibilitychange` 的接线。
 */
export const READING_LOG_INTERVAL_S = 30
export const READING_LOG_TICK_MS = 2000

export type ReadingLogClock = {
  /** 还没上报的秒数（可能带小数）。 */
  pending: number
  /** 上一次采样时刻（毫秒）。 */
  last: number
  visible: boolean
}

export function createReadingLogClock(now: number, visible: boolean): ReadingLogClock {
  return { pending: 0, last: now, visible }
}

/**
 * 走一次时钟：先把「上次采样到现在」按当时是否可见记到账上，再看要不要上报。
 * `visible` 是**当前**可见性——可见性变化时应先 `tick` 再改`clock.visible`，
 * 这样切换前的最后一段时间仍按旧状态结算。
 */
export function tickReadingLogClock(
  clock: ReadingLogClock,
  now: number,
  visible = clock.visible,
): { report: number | null; clock: ReadingLogClock } {
  const elapsed = Math.max(0, (now - clock.last) / 1000)
  const pending = clock.pending + (clock.visible ? elapsed : 0)
  if (pending >= READING_LOG_INTERVAL_S) {
    return { report: Math.round(pending), clock: { pending: 0, last: now, visible } }
  }
  return { report: null, clock: { pending, last: now, visible } }
}

/** 收尾：把没满 30 秒的零头取整返回；不足半秒返回 0（不上报）。 */
export function flushReadingLogClock(clock: ReadingLogClock): number {
  return clock.pending >= 0.5 ? Math.round(clock.pending) : 0
}
