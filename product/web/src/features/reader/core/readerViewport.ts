/**
 * 阅读器滚动视口。
 *
 * 旧界面让整个窗口滚动；v5 把阅读器固定在应用外壳里，正文由 `.reader-main`
 * 自己滚动。阅读进度、续章、键盘翻页、自动滚屏和位置恢复必须对同一个视口说话，
 * 不能一部分读 window、一部分读元素。
 */

export type ReaderScrollMetrics = {
  /** 当前滚动位置，单位为滚动容器自己的内容坐标。 */
  top: number
  /** 滚动内容总高度。 */
  height: number
  /** 可见视口高度。 */
  viewport: number
  /** 还能向下滚动的距离。 */
  remaining: number
  /** `height - viewport`，永不为负。 */
  max: number
  /** 元素滚动容器；null 表示退回窗口滚动。 */
  root: HTMLElement | null
  /** 容器的视口顶部；内容坐标换算时需要减去它。 */
  rootTop: number
}

function isElementScrollRoot(element: HTMLElement): boolean {
  /*
   * `data-reader-scroll-root` 只标意图，不能单独当事实：v3 窄屏里同一个
   * `.reader-main` 是普通正文节点，实际仍是窗口滚动。若只凭属性判定，
   * 就会把 window.scrollY 和元素的 scrollTop 当成两个不同坐标系。
   * 以计算后的 overflow 为准；没有 CSS 或尚未应用样式时自动回退窗口。
   */
  const overflowY = window.getComputedStyle(element).overflowY
  return overflowY === 'auto' || overflowY === 'scroll'
}

function readerRoot(preferred?: HTMLElement | null): HTMLElement | null {
  if (preferred) return preferred
  return document.querySelector<HTMLElement>('.reader-main[data-reader-scroll-root]')
    ?? document.querySelector<HTMLElement>('.reader-main')
}

export function readReaderScrollMetrics(preferred?: HTMLElement | null): ReaderScrollMetrics {
  const root = readerRoot(preferred)
  if (root && isElementScrollRoot(root)) {
    const max = Math.max(0, root.scrollHeight - root.clientHeight)
    return {
      top: root.scrollTop,
      height: root.scrollHeight,
      viewport: root.clientHeight,
      remaining: Math.max(0, max - root.scrollTop),
      max,
      root,
      rootTop: root.getBoundingClientRect().top,
    }
  }

  const height = document.documentElement.scrollHeight
  const viewport = window.innerHeight
  const top = window.scrollY
  const max = Math.max(0, height - viewport)
  return {
    top,
    height,
    viewport,
    remaining: Math.max(0, max - top),
    max,
    root: null,
    rootTop: 0,
  }
}

/** 元素在滚动内容里的顶部；不把外壳顶栏的偏移混进内容坐标。 */
export function readerContentTop(element: Element, preferred?: HTMLElement | null): number {
  const metrics = readReaderScrollMetrics(preferred)
  return metrics.top + element.getBoundingClientRect().top - metrics.rootTop
}

/** 元素相对当前阅读视口顶部的偏移，窗口滚动与内部滚动同口径。 */
export function readerViewportOffset(element: Element, preferred?: HTMLElement | null): number {
  const metrics = readReaderScrollMetrics(preferred)
  return element.getBoundingClientRect().top - metrics.rootTop
}

/** 客户端纵向坐标 → 阅读器内容坐标。文本 Range 的 DOMRect 也可以直接传入。 */
export function readerContentCoordinate(clientTop: number, preferred?: HTMLElement | null): number {
  const metrics = readReaderScrollMetrics(preferred)
  return metrics.top + clientTop - metrics.rootTop
}

/** 客户端纵向坐标 → 当前阅读视口坐标。 */
export function readerViewportCoordinate(clientTop: number, preferred?: HTMLElement | null): number {
  const metrics = readReaderScrollMetrics(preferred)
  return clientTop - metrics.rootTop
}

export function scrollReaderTo(top: number, behavior: ScrollBehavior = 'auto', preferred?: HTMLElement | null): void {
  const metrics = readReaderScrollMetrics(preferred)
  const next = Math.max(0, Math.min(metrics.max, top))
  if (metrics.root) metrics.root.scrollTo({ top: next, behavior })
  else window.scrollTo({ top: next, behavior })
}

export function scrollReaderBy(delta: number, behavior: ScrollBehavior = 'auto', preferred?: HTMLElement | null): void {
  const metrics = readReaderScrollMetrics(preferred)
  if (metrics.root) metrics.root.scrollBy({ top: delta, behavior })
  else window.scrollBy({ top: delta, behavior })
}

/** 订阅当前阅读视口的滚动；切换布局后组件重挂时会重新拿容器。 */
export function onReaderScroll(
  listener: EventListener,
  preferred?: HTMLElement | null,
): () => void {
  const root = readerRoot(preferred)
  /*
   * 旧窄屏 v3 仍由窗口滚动；此时 `.reader-main` 只是正文节点，不是滚动根。
   * 订阅前必须使用与 readReaderScrollMetrics 相同的判定，否则事件挂在不会滚动的元素上：
   * 画面确实动了，进度却没有保存。
   */
  const target: EventTarget = root && isElementScrollRoot(root) ? root : window
  target.addEventListener('scroll', listener, { passive: true })
  return () => target.removeEventListener('scroll', listener)
}
