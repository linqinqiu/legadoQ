/**
 * 抬手那一刻「该干什么」的纯判定：早退、关抽屉、翻页、还是按点击分区执行动作。
 *
 * 这些分支原来全在 `ReaderScreen.onPointerUp` 里，夹着 `activeDrawer`、`pageMode`、
 * 手势起止坐标和点击分区表；抽出来后单测能直接钉住「右键抬手什么都不做」
 * 「选着字抬手不翻页」「抽屉开着抬手只关抽屉」这类回归点，不用起浏览器。
 */
import { isTapGesture, swipeDirection } from './readerInteractions'
import { shouldFinishReaderGesture, type ReaderGestureStart } from './readerGestures'
import { zoneAt, type TapAction, type TapMap } from './tapZones'

export type PointerPoint = { x: number; y: number; target: unknown }
export type PointerUpPlan =
  | { type: 'ignore' }
  | { type: 'close-drawer' }
  | { type: 'turn'; direction: 'prev' | 'next' }
  | { type: 'tap'; action: TapAction }

export type PointerUpInput = {
  start: (PointerPoint & ReaderGestureStart) | null
  end: PointerPoint
  button: number
  interactiveAtEnd: boolean
  interactiveAtStart: boolean
  drawerOpen: boolean
  /** 分页模式或漫画：按屏翻；滚动模式只认点击分区。 */
  paginate: boolean
  tapZones: { paginate: TapMap; scroll: TapMap }
  /** 正文区矩形，点击分区按它算（不是整窗）。 */
  rect: { left: number; top: number; width: number; height: number }
}

export function planPointerUp(input: PointerUpInput): PointerUpPlan {
  if (!shouldFinishReaderGesture(input.start, {
    button: input.button,
    interactive: input.interactiveAtEnd,
    startInteractive: input.interactiveAtStart,
  })) return { type: 'ignore' }

  if (input.drawerOpen) return { type: 'close-drawer' }

  const start = input.start as PointerPoint
  if (input.paginate) {
    const swipe = swipeDirection(start.x, start.y, input.end.x, input.end.y)
    if (swipe === 'left') return { type: 'turn', direction: 'next' }
    if (swipe === 'right') return { type: 'turn', direction: 'prev' }
    if (!isTapGesture(start.x, start.y, input.end.x, input.end.y)) return { type: 'ignore' }
    return { type: 'tap', action: zoneAt(input.tapZones.paginate, input.end.x - input.rect.left, input.end.y - input.rect.top, input.rect.width, input.rect.height) }
  }

  if (!isTapGesture(start.x, start.y, input.end.x, input.end.y)) return { type: 'ignore' }
  return { type: 'tap', action: zoneAt(input.tapZones.scroll, input.end.x - input.rect.left, input.end.y - input.rect.top, input.rect.width, input.rect.height) }
}
