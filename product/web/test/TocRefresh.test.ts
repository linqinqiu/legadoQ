import test from 'node:test'
import assert from 'node:assert/strict'
import { TocRefreshRunner } from '../src/features/reader/core/tocRefresh'

/** R3 取消语义：刷新目录要么真中止，要么等它回来——不能只是「丢结果」。 */

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('连点刷新：新的 refresh 立刻中止上一发，上一发返回 null', async () => {
  const signals: AbortSignal[] = []
  const first = deferred<string>()
  const second = deferred<string>()
  const runner = new TocRefreshRunner<string>()

  const a = runner.refresh(signal => { signals.push(signal); return first.promise })
  const b = runner.refresh(signal => { signals.push(signal); return second.promise })

  assert.equal(signals.length, 2)
  assert.equal(signals[0]!.aborted, true, '连点后第一发必须被 abort')
  assert.equal(signals[1]!.aborted, false)

  first.reject(new DOMException('aborted', 'AbortError'))
  assert.equal(await a, null, '被中止的那一发不能把结果交给调用方')

  second.resolve('第 2 次目录')
  assert.equal(await b, '第 2 次目录')
})

test('abort() 之后迟到的回包被丢弃（返回 null）', async () => {
  const pending = deferred<string>()
  const runner = new TocRefreshRunner<string>()
  const p = runner.refresh(() => pending.promise)
  runner.abort()
  pending.resolve('迟到的目录')
  assert.equal(await p, null)
})

test('非中止错误照常上抛，由调用方提示', async () => {
  const runner = new TocRefreshRunner<string>()
  await assert.rejects(() => runner.refresh(async () => { throw new Error('目录接口 500') }), /500/)
})

test('上一发完成后再次刷新不会误伤自己', async () => {
  const signals: AbortSignal[] = []
  const runner = new TocRefreshRunner<string>()
  const run = async (signal: AbortSignal) => { signals.push(signal); return 'ok' }
  assert.equal(await runner.refresh(run), 'ok')
  assert.equal(await runner.refresh(run), 'ok')
  assert.equal(signals[0]!.aborted, false, '已完成的那一发不该在下一次 abort 里被标中止')
})
