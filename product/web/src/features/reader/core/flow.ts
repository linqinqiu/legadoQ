/**
 * 窗口算术：阅读器在 DOM 里同时挂着「锚点前的章（head）+ 锚点章 + 锚点后的章（tail）」，
 * 分页量出来的 `pageSpans`、页脚显示的章名、跳章时 `lead` 的下标全按这个顺序。
 *
 * 这段"三段拼接"以前散在 `ReaderScreen` 里，`head`/`tail` 只要接反一次，量出来的页跨度、
 * 页脚章名和跳章落点都会一起错（2026-12-04 排查续读偏差时正好踩到窗口会缩成单章）。
 * 拼窗口本身不该懂 React，也不该懂 DOM，所以留在这里由判据钉住。
 */

/** 窗口的三段：锚点之前（已读完）、锚点、锚点之后（刚续接）。字段允许空槽，拼接时丢掉。 */
export interface FlowWindow<T> {
  readonly head: readonly (T | null | undefined)[]
  readonly current: T | null | undefined
  readonly tail: readonly (T | null | undefined)[]
}

/**
 * 把三段拼成挂在 DOM 里的章节序列：head → current → tail。
 *
 * 顺序就是 DOM 顺序，`pageSpans` 按 DOM 量、`sectionAtPage` 按 DOM 下标取章，三者必须同一个顺序；
 * 空槽（章节列表里没有对应位置、`chapter` 尚未确定）直接丢，不占位。
 */
export function buildWindow<T>(window: FlowWindow<T>): T[] {
  const out: T[] = []
  for (const item of window.head) if (item) out.push(item)
  if (window.current) out.push(window.current)
  for (const item of window.tail) if (item) out.push(item)
  return out
}

/**
 * 目标章在窗口里的下标（引用相等；章节对象是同一个 `Chapter`，不要按 url 猜）。
 *
 * 找不到返回 -1：调用方要按"窗口里没有这一章"处理，而不是当成第 0 章。
 */
export function windowIndexOf<T>(chapters: readonly T[], target: T | null | undefined): number {
  if (!target) return -1
  return chapters.indexOf(target)
}
