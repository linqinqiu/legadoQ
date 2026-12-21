/**
 * 浮动笔记面板的纯净几何（B4 候选）。
 *
 * 为什么单独成模块：面板要能拖动、要能在窗口缩放后自己回到可视区，这两件事都是
 * 坐标运算。放在组件里就只能靠肉眼点，落成纯函数后可以直接跑判据（`NotesFloatPlacement.test.ts`）。
 *
 * 口径与划词条一致：**只夹取，不猜意图** —— 用户拖到哪儿就尽量留在哪儿，越界才拉回。
 */

export interface FloatRect {
  /** 左上角 x（视口坐标，px） */
  x: number
  /** 左上角 y */
  y: number
  width: number
  height: number
}

export interface Viewport {
  width: number
  height: number
}

/** 面板与视口边缘的最小间距，和划词条保持同一手感。 */
export const NOTES_FLOAT_MARGIN = 12

/** 面板宽度上限：再宽就压过正文栏了（原型浮动卡约 300–340）。 */
export const NOTES_FLOAT_MAX_WIDTH = 340
export const NOTES_FLOAT_MIN_WIDTH = 260

/**
 * 把矩形夹回视口内。宽高不缩，只挪位置；矩形比视口还大时贴左上（保证至少能用）。
 */
export function clampNotesFloat(rect: FloatRect, viewport: Viewport, margin = NOTES_FLOAT_MARGIN): FloatRect {
  const maxX = Math.max(margin, viewport.width - rect.width - margin)
  const maxY = Math.max(margin, viewport.height - rect.height - margin)
  return {
    ...rect,
    x: Math.min(Math.max(rect.x, margin), maxX),
    y: Math.min(Math.max(rect.y, margin), maxY),
  }
}

/**
 * 默认落点：右下角，离阅读区右下各一个 margin。
 * 高度按内容估（用传入的 height），视口放不下时夹取会处理。
 */
export function defaultNotesFloat(viewport: Viewport, height: number): FloatRect {
  const width = Math.min(NOTES_FLOAT_MAX_WIDTH, Math.max(NOTES_FLOAT_MIN_WIDTH, viewport.width * 0.26))
  return clampNotesFloat(
    { x: viewport.width - width - NOTES_FLOAT_MARGIN, y: viewport.height - height - NOTES_FLOAT_MARGIN, width, height },
    viewport,
  )
}

/**
 * 宽度是否够浮（桌面/平板横屏）。窄屏与分页模式下仍退回抽屉 —— 浮层在窄屏会挡住正文。
 */
export function shouldFloatNotes(uiMode: 'v3' | 'v4' | 'v5', viewport: Viewport, pageMode: 'paginate' | 'scroll'): boolean {
  return uiMode !== 'v3' && viewport.width >= 960 && pageMode === 'scroll'
}
