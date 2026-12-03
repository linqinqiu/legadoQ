/**
 * 自动翻页（P1 补齐，对齐上游 Legado 的「自动翻页」）。
 *
 * 契约：
 * - `autoPageTurnSeconds = 0` 关闭；`>0` 时每 N 秒翻一次（分段页翻页模式翻一页，连续滚动模式滚一屏）。
 * - 出现下面任一情况时**静默暂停**，恢复后从下一段完整间隔重新计时（由 effect 重建定时器实现）：
 *   页面不可见、工具栏/弹层打开、点击区编辑、正文加载中、TTS 正在朗读、存在文字选区。
 * - 不改变任何阅读位置语义：它只是周期性调用与手动翻页完全相同的入口。
 */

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
