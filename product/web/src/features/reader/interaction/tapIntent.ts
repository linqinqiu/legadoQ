/**
 * 点击动作 → 行为意图 的纯函数。
 *
 * 原先这段「哪个动作在什么模式下该干什么」写在 `ReaderScreen.runTapAction` 的 useCallback 里，
 * 5 个分支各自依赖翻页方式、漫画模式、滚动边界与 3 个导航闭包；把它提出来之后，
 * 判据可以只喂状态、不启动浏览器。
 */
import type { TapAction } from './tapZones'

export type TapIntent =
  | 'page-prev' | 'page-next'
  | 'chapter-prev' | 'chapter-next'
  | 'scroll-prev' | 'scroll-next'
  | 'toggle-toolbars' | 'drawer-toc' | 'drawer-settings' | 'none'

export interface TapState {
  /** 分页或漫画：两者都是「一屏一翻」，点两侧应翻页而不是滚动。 */
  paginate: boolean
  /** 滚动模式：已经贴顶。 */
  atTop: boolean
  /** 滚动模式：已经贴底。 */
  atBottom: boolean
}

/** 纯映射：同一格动作在不同状态下落到哪个行为。 */
export function tapIntent(action: TapAction, state: TapState): TapIntent {
  switch (action) {
    case 'previous':
      if (state.paginate) return 'page-prev'
      return state.atTop ? 'chapter-prev' : 'scroll-prev'
    case 'next':
      if (state.paginate) return 'page-next'
      return state.atBottom ? 'chapter-next' : 'scroll-next'
    case 'toggle':
      return 'toggle-toolbars'
    case 'toc':
      return 'drawer-toc'
    case 'settings':
      return 'drawer-settings'
    case 'none':
      return 'none'
  }
}
