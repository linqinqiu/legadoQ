/**
 * 朗读到「本章末尾」时的下一步决策（从 useReaderTts 里抽出的纯函数）。
 *
 * 三种结局：读下一块 / 自动进下一章 / 停（睡眠定时到 或 全书读完）。
 * 以前这段 if 埋在 hook 里，`ttsAutoNextChapter` 与 `sleepTimer === 'chapter'` 的优先级
 * 没有任何判据；抽出来后至少能钉住"定时优先于自动续章"。
 */
export type TtsAdvance =
  | { kind: 'play'; index: number }
  | { kind: 'auto-next-chapter' }
  | { kind: 'stop'; reason: 'sleep-timer' | 'chapter-end' }

export type TtsAdvanceOptions = {
  /** 睡眠定时档位；'chapter' 表示读完本章就停。 */
  sleepTimer: string | null
  /** 设置里的"读完本章自动播下一章"。 */
  autoNextChapter: boolean
  chapterIndex: number
  chapterCount: number
}

export function ttsAdvance(index: number, chunkCount: number, options: TtsAdvanceOptions): TtsAdvance {
  if (chunkCount <= 0) return { kind: 'stop', reason: 'chapter-end' }
  const clamped = index < 0 ? 0 : index
  if (clamped < chunkCount) return { kind: 'play', index: clamped }
  if (options.sleepTimer === 'chapter') return { kind: 'stop', reason: 'sleep-timer' }
  if (options.autoNextChapter && options.chapterIndex < options.chapterCount - 1) return { kind: 'auto-next-chapter' }
  return { kind: 'stop', reason: 'chapter-end' }
}
