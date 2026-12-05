/**
 * 听书「睡眠定时」的纯换算：秒数从选项来、标签给播放条显示。
 *
 * 之前这两件事分别写在 `ReaderTtsManager`（定时器初值）与 `TtsPlayerBar`（标签文案）里，
 * 同一组选项两处各解一次；抽出来以后 option 的合法值只在 `SleepTimerOption` 一处定义。
 */
export type SleepTimerOption = 'off' | '15' | '30' | '45' | '60' | 'chapter'

/** 定时的总秒数；`off` 与「本章止」没有固定时长，都是 null。 */
export function sleepTimerSeconds(option: SleepTimerOption): number | null {
  if (option === 'off' || option === 'chapter') return null
  const minutes = Number.parseInt(option, 10)
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : null
}

/**
 * 播放条上的定时标签：`off` 不显示；「本章止」照原样；已开始倒计时时四舍五入到分钟。
 * 倒计时归零（或未开始）就回到选项本身的 `15m` 之类。
 */
export function sleepTimerLabel(option: SleepTimerOption, remainingSeconds: number | null): string | null {
  if (option === 'off') return null
  if (option === 'chapter') return '本章止'
  if (remainingSeconds !== null && remainingSeconds > 0) {
    return `${Math.ceil(remainingSeconds / 60)}m`
  }
  return `${option}m`
}
