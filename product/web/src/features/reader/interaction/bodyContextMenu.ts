/**
 * 右键（长按）菜单里放哪些项：由「选没选中正文」「选区能不能换算成草稿」决定。
 *
 * 原来这段是 `ReaderScreen.onBodyContextMenu` 里一串 if 推 `items`，文案和顺序都埋在 JSX 邻域，
 * 单测只能靠读源码文本。抽成"动作清单"以后，回调仍留在界面层，这里只钉「有哪几项、什么顺序」。
 */
export type ContextMenuAction = 'copy' | 'copy-cite' | 'highlight' | 'note' | 'reviews' | 'toc'

export type ContextMenuInput = {
  /** 当前浏览器选区去掉首尾空白后的文本；空串 = 没选正文。 */
  selectedText: string
  /** 选区是否能换算成一条笔记草稿（段落定位、偏移都算得出来）。 */
  hasDraft: boolean
}

/** 无选区时只有章节目录；有选区时文案项在前，能落草稿才追加三个会写数据的动作。 */
export function planContextMenu(input: ContextMenuInput): ContextMenuAction[] {
  const actions: ContextMenuAction[] = []
  if (input.selectedText) {
    actions.push('copy', 'copy-cite')
    if (input.hasDraft) actions.push('highlight', 'note', 'reviews')
  }
  actions.push('toc')
  return actions
}
