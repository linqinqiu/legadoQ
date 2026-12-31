/**
 * 自动翻页（P1 补齐，对齐上游 Legado 的「自动翻页」）。
 *
 * 契约：
 * - `autoPageTurnSeconds = 0` 关闭；`>0` 时按 `autoTurnMode` 推进：
 *   `page` 每 N 秒翻一次（分页翻一页，滚动滚一屏）；`continuous` 按秒速连续推进
 *   （分页按页宽平滑滑过，滚动按像素连续滚动）。
 * - 出现下面任一情况时**静默跳过**（不排队、不补翻），条件解除后按原节奏继续：
 *   页面不可见、工具栏/弹层打开、点击区编辑、正文加载中、TTS 正在朗读、存在文字选区。
 * - 不改变任何阅读位置语义：两种模式最终都调用与手动翻页完全相同的入口。
 */

export type AutoTurnMode = 'page' | 'continuous'

export type AutoTurnState = {
  /** 页面是否不可见（切标签、锁屏）。 */
  hidden: boolean
  /** 抽屉/设置/弹层是否打开。 */
  drawerOpen: boolean
  /** 点击区编辑中。 */
  editing: boolean
  /** 正文加载中。 */
  loading: boolean
  /** TTS 正在朗读：由 TTS 自己推进高亮，自动翻页会让两套推进打架。 */
  ttsActive: boolean
  /** 页面上存在文字选区：读者正在划词/做笔记。 */
  selecting: boolean
}

export function autoTurnBlocked(state: AutoTurnState): boolean {
  return state.hidden || state.drawerOpen || state.editing || state.loading || state.ttsActive || state.selecting
}

/** 毫秒间隔；关闭时返回 null。上限一年，防手改 localStorage 写出荒谬值。 */
export function autoTurnIntervalMs(seconds: number): number | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return Math.min(Math.max(1, Math.round(seconds)), 3600) * 1000
}

/**
 * 一次自动翻页该做什么。抽成纯函数是为了给「滚动模式下按剩余距离决定翻章还是滚一屏」
 * 这类分支补判据；hook 只负责定时器与 DOM 读取。
 */
export type AutoTurnStep =
  | { kind: 'idle' }
  | { kind: 'nextPage' }
  | { kind: 'nextChapter' }
  | { kind: 'scrollBy'; delta: number }

export type AutoTurnContext = AutoTurnState & {
  /** `autoPageTurnSeconds`，0 表示关闭。 */
  seconds: number
  pageMode: 'paginate' | 'scroll'
  isMangaMode: boolean
  /** 文档底部还剩多少像素（scrollHeight - scrollY - innerHeight，已夹到 >= 0）。 */
  remainingScroll: number
  viewportHeight: number
}

export function autoTurnStep(context: AutoTurnContext): AutoTurnStep {
  if (autoTurnIntervalMs(context.seconds) === null) return { kind: 'idle' }
  if (autoTurnBlocked(context)) return { kind: 'idle' }
  if (context.pageMode === 'paginate' || context.isMangaMode) return { kind: 'nextPage' }
  // 到底了才换章：留 8px 容差，避免 smooth 滚动的末帧误差把「还差一屏」误判成「已到底」。
  if (context.remainingScroll <= 8) return { kind: 'nextChapter' }
  return { kind: 'scrollBy', delta: Math.max(160, Math.round(context.viewportHeight * 0.85)) }
}

/**
 * 连续档是否可用：漫画按屏翻（一屏一张图，连续推进没有意义），
 * 系统开了「减少动态效果」时退回整页定时（尊重可访问性偏好，不做平滑位移）。
 */
export function continuousTurnEnabled(mode: AutoTurnMode, isMangaMode: boolean, reducedMotion: boolean): boolean {
  return mode === 'continuous' && !isMangaMode && !reducedMotion
}

const clampProgress = (value: number) => Math.min(1, Math.max(0, value))

/**
 * 连续档分页：这一帧把「当前页 → 下一页」的进度推进多少。
 * `elapsedMs / (秒数 × 1000)`，夹到 0..1；参数不合法时原样返回进度（宁可不动）。
 */
export function continuousProgressStep(progress: number, elapsedMs: number, seconds: number): number {
  if (!Number.isFinite(progress)) return 0
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return clampProgress(progress)
  if (!Number.isFinite(seconds) || seconds <= 0) return clampProgress(progress)
  return clampProgress(progress + elapsedMs / (seconds * 1000))
}

/**
 * 连续档滚动：这一帧该滚多少像素（可带小数，调用方攒够整像素再滚）。
 * 秒速定义与上游 AutoPager 一致：`视口高度 / 秒数`，即 N 秒滚完一屏。
 */
export function continuousScrollDelta(viewportHeight: number, elapsedMs: number, seconds: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return viewportHeight / (seconds * 1000) * elapsedMs
}
