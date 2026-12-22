/**
 * R3-02 判据：正文在飞复用的取消语义必须按引用计数，而不是「先到先得」。
 *
 * 2026-12-13 之前 `book.content` 把第一个调用方的 signal 接到共享请求上：
 * 主加载（阅读器换章）一 abort，同意复用同一请求的目录维护/体检也一起失败。
 * 现在 `SingleFlight` 让每个等待者只取消自己，最后一个人离开才真正 abort。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { book } from '../src/lib/api.ts'
import { SingleFlight } from '../src/lib/api/singleFlight.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

const isAbort = (error: unknown) => (error as { name?: string })?.name === 'AbortError'

test('R3-02 单飞：一个等待者中止只影响自己，不连累同伴；最后一个走了底层才 abort', async () => {
  const flight = new SingleFlight()
  const release = deferred<string>()
  const aborts: boolean[] = []
  let runs = 0
  const join = (signal: AbortSignal) => flight.join('k', async flightSignal => {
    runs += 1
    flightSignal.addEventListener('abort', () => aborts.push(true))
    return release.promise
  }, signal)

  const first = new AbortController()
  const second = new AbortController()
  const [one, two] = [join(first.signal), join(second.signal)]
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(runs, 1, '同一 key 只允许发起一次')

  first.abort()
  await assert.rejects(one, isAbort)
  assert.deepEqual(aborts, [], '还有等待者时，共享请求不许被中止')

  release.resolve('正文')
  assert.equal(await two, '正文')

  // 上一个请求完成后，新的等待者必须重新发起（不能吃已经结束的那次）
  const fourth = new AbortController()
  const four = join(fourth.signal)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(runs, 2, '上一个请求完成后，新的等待者要重新发起')
  assert.equal(await four, '正文')
})

test('R3-02 单飞：最后一个等待者取消时，底层请求收到 abort', async () => {
  const flight = new SingleFlight()
  const aborted = deferred<boolean>()
  const ctrl = new AbortController()
  const result = flight.join('only', (flightSignal) => new Promise<string>((_resolve, reject) => {
    flightSignal.addEventListener('abort', () => {
      aborted.resolve(true)
      reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }))
    })
  }), ctrl.signal)
  ctrl.abort()
  await assert.rejects(result, isAbort)
  assert.equal(await aborted.promise, true)
})

test('R3-02 book.content：共享请求下，一个调用方取消不连累另一个，回源仍只一次', async () => {
  const originalFetch = globalThis.fetch
  let fetches = 0
  const pending = deferred<string>()
  globalThis.fetch = async (): Promise<Response> => {
    fetches += 1
    return new Promise<Response>(resolve => {
      void pending.promise.then(content => resolve(new Response(JSON.stringify({ title: '章', content }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })))
    })
  }
  try {
    const first = new AbortController()
    const second = new AbortController()
    const one = book.content('src-r3-02', 'https://book.test/ch/r302', 'https://book.test/r302', first.signal)
    const two = book.content('src-r3-02', 'https://book.test/ch/r302', 'https://book.test/r302', second.signal)
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(fetches, 1, '同一章同一书只回源一次')

    first.abort()
    await assert.rejects(one, isAbort)
    pending.resolve('共享正文')
    assert.equal((await two).content, '共享正文', '主加载取消不能连累仍在等待的调用方')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('R3-03 book.refreshToc：连点两次「刷新目录」只回源一次，取消互不连累', async () => {
  const originalFetch = globalThis.fetch
  let fetches = 0
  const pending = deferred<{ chapters: unknown[]; tocUrl: string }>()
  globalThis.fetch = async (): Promise<Response> => {
    fetches += 1
    const payload = await pending.promise
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    const first = new AbortController()
    const one = book.refreshToc('src-r3-03', 'https://book.test/toc302', first.signal)
    const two = book.refreshToc('src-r3-03', 'https://book.test/toc302')
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(fetches, 1, '同一本书连点两次「刷新目录」只允许回源一次')

    first.abort()
    await assert.rejects(one, isAbort)
    pending.resolve({ chapters: [], tocUrl: 'https://book.test/toc302' })
    assert.equal((await two).tocUrl, 'https://book.test/toc302', '先点的人取消，后点的仍要拿到结果')
  } finally {
    globalThis.fetch = originalFetch
  }
})
