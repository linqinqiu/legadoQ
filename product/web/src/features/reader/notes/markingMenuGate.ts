/**
 * 划词快捷条的开关判定（2026-12-05 从 `ReaderScreen.onMouseUp` 内联条件收出来）。
 *
 * 单独成纯函数是为了让「为什么这里不弹」有一个可测的答案：抽屉打开时正文右侧
 * 被目录/设置盖住，选中文字弹出来的菜单会浮在抽屉上层，看着像自己蹦出来的。
 */
export interface MarkingMenuGateState {
  /** 当前抽屉；`null` 表示都关着。 */
  activeDrawer: string | null
  /** 正文还在加载时没有段落可标，选中也只会得到零散文字。 */
  loading: boolean
}

export function canOpenMarkingMenu(state: MarkingMenuGateState): boolean {
  return state.activeDrawer === null && !state.loading
}
