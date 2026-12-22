import { bookshelf } from './api'
import { describeSwitchImpact } from './switchImpact'

/**
 * 不经过换源弹层的快捷换源（书架「书源失效 → 一键换备选」、阅读器加载失败后的自动恢复）
 * 也要先摆出代价：这些路径原来点一下就把本源的笔记 / 进度删了。
 *
 * 统计失败时不放行成「静默认了」：宁可多一次原生确认，也不让用户在不知情下丢数据。
 */
export async function confirmSwitchImpact(
  sourceId: string,
  bookUrl: string,
  sourceName: string,
): Promise<boolean> {
  let items: string[] = []
  try {
    items = describeSwitchImpact(await bookshelf.switchImpact(sourceId, bookUrl))
  } catch {
    return confirm(
      `没能读到「${sourceName}」上的数据统计。\n换源仍会删除这本书在该书源的笔记、书签与阅读进度，且不可恢复。继续？`,
    )
  }
  if (items.length === 0) return true
  return confirm(
    `换源会把这本书在「${sourceName}」上的 ${items.join('、')} 删除，且不可恢复。\n新书源需要重新拉取目录与正文。继续？`,
  )
}
