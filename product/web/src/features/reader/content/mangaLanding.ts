import { mangaIndexAtOffset, type MangaPage } from './mangaPages'

/**
 * 漫画模式「换章/刷新后落在第几张」的判定，从 `ReaderScreen` 的落地 effect 抽出（拆分前置判据）。
 *
 * 优先级（与原 effect 逐条等价）：
 * 1. 非漫画模式 → 归零并清掉"已恢复章"记号；
 * 2. 同一章已恢复过（正文重取）或还没有图 → 不动；
 * 3. 跨章翻页指定了 `last` / `first` → 末张 / 首张；
 * 4. 存档指向本章且有 `charOffset` → 按偏移换算到第几张；
 * 5. 否则首张。
 */
export type MangaLandingInput = {
  isMangaMode: boolean
  chapterUrl: string
  chapterIndex: number | undefined
  restoredUrl: string
  target: 'first' | 'last' | null
  pages: MangaPage[]
  paragraphStarts: number[]
  saved: { chapterIndex: number; charOffset?: number | null } | null | undefined
}

export type MangaLanding =
  | { kind: 'reset' }
  | { kind: 'keep' }
  | { kind: 'land'; index: number; restoredUrl: string }

export function planMangaLanding(input: MangaLandingInput): MangaLanding {
  if (!input.isMangaMode) return { kind: 'reset' }
  if (input.restoredUrl === input.chapterUrl || !input.pages.length) return { kind: 'keep' }
  const land = (index: number): MangaLanding => ({ kind: 'land', index, restoredUrl: input.chapterUrl })
  if (input.target === 'last') return land(input.pages.length - 1)
  if (input.target === 'first') return land(0)
  const saved = input.saved
  if (saved && saved.chapterIndex === input.chapterIndex && saved.charOffset != null) {
    return land(mangaIndexAtOffset(input.paragraphStarts, input.pages, saved.charOffset))
  }
  return land(0)
}
