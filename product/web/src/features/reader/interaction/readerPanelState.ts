/**
 * 阅读器 v4 面板状态（B3 的纯函数核心）。
 *
 * 原型把「布局」和「开了哪些面板」当成**两个维度**：宽窗是左右分栏、窄窗是单列，
 * 分栏时目录/设置/笔记可以并排存在，而不是一个互斥枚举（旧实现 `activeDrawer` 就是互斥的）。
 * 这里只放决策，不碰 DOM：拖动改宽、Escape 回退、窄窗退化都在这一层把数算好，
 * 组件层（`ReaderChrome`/`Md3Chrome`）只负责把结果画出来 —— 这样 B3 的判据能单测钉住。
 *
 * 宽度上下限与书源侧栏同一套语义（240/560，见 `lib/sidebarWidth.ts` 的注释：
 * 再窄装不下书名、再宽主区就只剩一条缝），不另起第二组魔法数。
 */

export type ReaderLayout = 'split' | 'single'

export type ReaderPanelId = 'toc' | 'settings'

/** 低于这个宿主宽度就退化成单列：与 `styles.css` 的 `max-width: 960px` 断点一致。 */
export const READER_SPLIT_MIN_HOST = 960

export const READER_PANEL_W_DEFAULT = 320
export const READER_PANEL_W_MIN = 240
export const READER_PANEL_W_MAX = 560

/** 面板与正文之间留的气：宿主再小也要能看见正文一列。 */
const HOST_GUTTER = 16

/** 纯函数：宿主宽度决定布局，`960` 本身算分栏（断点是「小于才退化」）。 */
export function resolveReaderLayout(hostWidth: number): ReaderLayout {
  if (!Number.isFinite(hostWidth)) return 'split'
  return hostWidth < READER_SPLIT_MIN_HOST ? 'single' : 'split'
}

/** 纯函数：夹到 [MIN, MAX] 并取整；非法值（NaN / Infinity / null 转来的 0）回落到默认。 */
export function clampPanelWidth(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return READER_PANEL_W_DEFAULT
  return Math.min(READER_PANEL_W_MAX, Math.max(READER_PANEL_W_MIN, Math.round(value)))
}

/**
 * 纯函数：实际能给的宽度。
 *
 * 先按 240–560 夹，再保证不超过 `host - 16`：宿主本身窄于 256 时允许低于 240，
 * 因为「缩到 host-16」优先于「不小于 240」—— 否则面板会把正文挤没。
 */
export function fitPanelWidth(hostWidth: number, preferred: number): number {
  const clamped = clampPanelWidth(preferred)
  if (!Number.isFinite(hostWidth) || hostWidth <= 0) return clamped
  const ceiling = Math.max(0, Math.floor(hostWidth - HOST_GUTTER))
  return Math.min(clamped, ceiling)
}

/** 纯函数：切换一个面板的开合，保持其余面板与顺序不变（两维状态，不互斥）。 */
/** 某一层是否打开：v4 读栈，v3 只认单值（此时栈为 undefined）。 */
export function isPanelOpen(
  panels: readonly ReaderPanelId[] | undefined,
  activeDrawer: ReaderPanelId | null,
  id: ReaderPanelId,
): boolean {
  return panels ? panels.includes(id) : activeDrawer === id
}

export function togglePanel(
  panels: readonly ReaderPanelId[],
  id: ReaderPanelId,
): ReaderPanelId[] {
  return panels.includes(id) ? panels.filter((panel) => panel !== id) : [...panels, id]
}

/** 纯函数：Escape / 失焦这一刻该做什么。拖拽优先（先收手），其次关最上面那个面板。 */
export type PanelEscapePlan =
  | { type: 'revert-width'; width: number }
  | { type: 'close-panel'; panel: ReaderPanelId }
  | { type: 'none' }

export function planPanelEscape(state: {
  dragging: boolean
  widthAtDragStart: number
  panels: readonly ReaderPanelId[]
}): PanelEscapePlan {
  if (state.dragging) {
    return { type: 'revert-width', width: clampPanelWidth(state.widthAtDragStart) }
  }
  const top = state.panels[state.panels.length - 1]
  if (!top) return { type: 'none' }
  return { type: 'close-panel', panel: top }
}

/** 面板宽度的存储键。与书源侧栏分开存：两个界面的手感互不影响。 */
export const READER_PANEL_W_KEY = 'legado.readerPanelWidth'

/** 读上次拖到的宽度；读不到、脏值、隐私模式都回落默认，并夹一次防止旧值超范围。 */
export function readStoredPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(READER_PANEL_W_KEY)
    if (!raw) return READER_PANEL_W_DEFAULT
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) return READER_PANEL_W_DEFAULT
    return clampPanelWidth(parsed)
  } catch {
    return READER_PANEL_W_DEFAULT
  }
}

/** 记下宽度。写不进去不影响这一次的显示，只是下次进来回到默认。 */
export function storePanelWidth(width: number): void {
  try {
    window.localStorage.setItem(READER_PANEL_W_KEY, String(clampPanelWidth(width)))
  } catch {
    /* 隐私模式 / 配额满：静默放弃持久化 */
  }
  invalidateEffectivePanelWidth()
}

let cachedEffectiveWidth: number | null = null

/**
 * 实际生效的面板宽度：存储值按宿主宽度收一次，并缓存。
 *
 * 阅读器重渲染很频繁（滚动、翻页都会），不该每次渲染都读一次 localStorage；
 * 改宽后调 `storePanelWidth`，它会把缓存清掉，下一次渲染读到新值。
 */
export function readEffectivePanelWidth(): number {
  if (cachedEffectiveWidth === null) {
    cachedEffectiveWidth = typeof window === 'undefined'
      ? READER_PANEL_W_DEFAULT
      : fitPanelWidth(window.innerWidth, readStoredPanelWidth())
  }
  return cachedEffectiveWidth
}

/** 清缓存：宿主变宽（窗口 resize）或拖动结束后，让下一次渲染重新算。 */
export function invalidateEffectivePanelWidth(): void {
  cachedEffectiveWidth = null
}
