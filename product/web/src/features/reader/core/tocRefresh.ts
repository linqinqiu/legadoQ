/**
 * 「刷新目录」的取消语义（纯类，无 React / 无 DOM）。
 *
 * 读者连点刷新、或在等回包时换书/关阅读器，前一次请求必须**真中止**，
 * 而不是回包到了再丢结果 —— 后一种会让连接池和图片代理白白占着。
 * 这里只管「一次刷新一个在飞请求」：
 * - 新的 `refresh()` 先 `abort()` 上一次；
 * - `abort()` 之后迟到的回包返回 `null`，调用方不会拿到结果；
 * - 每次 `refresh` 自己带上「这次刷的是哪本书」的 run 闭包，runner 本身不绑身份。
 *
 * 判据见 `product/web/test/TocRefresh.test.ts`。
 */

export class TocRefreshRunner<T> {
  private controller: AbortController | null = null

  /** 取消当前在飞请求；没有在飞请求时是空操作。 */
  abort(): void {
    this.controller?.abort()
    this.controller = null
  }

  /**
   * 发起一次刷新。上一次在飞请求会被中止；被中止的这次返回 `null`。
   * 非中止错误照常上抛，由调用方转成提示文案。
   */
  async refresh(run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    this.abort()
    const controller = new AbortController()
    this.controller = controller
    try {
      const value = await run(controller.signal)
      // 底层可能不理会 signal（mock / 旧浏览器），迟到结果同样不能外泄。
      return controller.signal.aborted ? null : value
    } catch (error) {
      if (controller.signal.aborted) return null
      throw error
    } finally {
      if (this.controller === controller) this.controller = null
    }
  }
}
