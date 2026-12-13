/**
 * 同一 key 的「在飞请求」只发一次，多个等待者共享结果（single-flight）。
 *
 * 和 `ChapterContentCache` 的取消语义对齐（R3）：**按引用计数中止** ——
 * 某个等待者 signal 中止只让它自己收到 AbortError，共享的那次网络请求
 * 要等最后一个等待者也离开才真正 abort。
 *
 * 2026-12-13 之前 `api.content` 用 Map + 第一个调用方的 signal：主加载（阅读器）
 * 一换章，同一个共享请求连同目录维护/体检等仍在等它的调用方一起被掐掉 ——
 * 结果就是「别人取消了，我也跟着失败了」。现在把这一步收敛到这类里，
 * 谁取消只影响谁（R3-02 判据，`web/test/SingleFlight.test.ts`）。
 */

type Entry = {
  controller: AbortController
  waiters: number
  promise: Promise<unknown>
}

function abortError(): Error {
  const error = new Error('请求已取消')
  error.name = 'AbortError'
  return error
}

export class SingleFlight {
  private readonly entries = new Map<string, Entry>()

  /**
   * 加入 key 对应的在飞请求；没有就由 `run` 发起一次。
   *
   * @param signal 本等待者自己的取消信号：中止只拒绝本等待者返回的 Promise，
   *   不影响其他等待者；等最后一个等待者也中止/完成，底层请求才 abort 或自然结束。
   */
  join<T>(key: string, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    let entry = this.entries.get(key)
    if (!entry) {
      const controller = new AbortController()
      // 底层 promise 在「所有等待者都已离开且被 abort」时会 reject(AbortError)；
      // 这里先挂一个空 catch，避免那一刻没有消费者而变成 unhandled rejection。
      const promise = run(controller.signal)
      promise.catch(() => undefined)
      const created: Entry = { controller, waiters: 0, promise }
      void promise
        .catch(() => undefined)
        .finally(() => {
          if (this.entries.get(key) === created) this.entries.delete(key)
        })
      this.entries.set(key, created)
      entry = created
    }
    const current = entry

    // 进入即登记一个等待者；released 防止 abort 监听与完成路径重复扣减。
    current.waiters += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      current.waiters -= 1
      // 最后一个等待者也走了：才真正中止底层请求（引用计数归零）。
      if (current.waiters === 0) current.controller.abort()
    }

    return new Promise<T>((resolve, reject) => {
      if (signal) {
        if (signal.aborted) {
          release()
          reject(abortError())
          return
        }
        signal.addEventListener('abort', () => {
          release()
          reject(abortError())
        }, { once: true })
      }
      current.promise.then(
        value => {
          release()
          resolve(value as T)
        },
        error => {
          release()
          reject(error)
        },
      )
    })
  }
}
