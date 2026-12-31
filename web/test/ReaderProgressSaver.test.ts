import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProgressSaver, type ProgressSnapshot } from '../src/features/reader/content/progressSaver'

const snap = (chapterIndex: number, scrollPosition = 0): ProgressSnapshot => ({
  chapterUrl: `https://book/${chapterIndex}`,
  chapterIndex,
  scrollPosition,
})

test('schedule 只节流不立即保存，1200ms 后落最新一份', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saved: ProgressSnapshot[] = []
  const saver = createProgressSaver(async snapshot => { saved.push(snapshot) })
  saver.schedule(() => snap(1))
  saver.schedule(() => snap(2, 0.5))
  assert.equal(saved.length, 0)
  t.mock.timers.tick(1199)
  assert.equal(saved.length, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(saved.map(item => item.chapterIndex), [2])
  assert.equal(saved[0].scrollPosition, 0.5)
})

test('schedule 的读快照函数在真正冲洗时才执行（不会提前取旧值）', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let current = snap(1)
  const saved: ProgressSnapshot[] = []
  const saver = createProgressSaver(async snapshot => { saved.push(snapshot) })
  saver.schedule(() => current)
  current = snap(3, 0.25)
  t.mock.timers.tick(1200)
  assert.deepEqual(saved.map(item => item.chapterIndex), [3])
})

test('persist 立即保存并取消挂起的定时器，不会落两次', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saved: number[] = []
  const saver = createProgressSaver(async snapshot => { saved.push(snapshot.chapterIndex) })
  saver.schedule(() => snap(1))
  saver.persist(snap(2))
  t.mock.timers.tick(2000)
  assert.deepEqual(saved, [2])
})

test('快照返回 null 时不发请求，状态保持干净', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saved: unknown[] = []
  const saver = createProgressSaver(async snapshot => { saved.push(snapshot) })
  saver.schedule(() => null)
  t.mock.timers.tick(1200)
  assert.deepEqual(saved, [])
  assert.deepEqual(saver.getState(), { saving: false, failed: false })
})

test('保存失败置 failed；下一次成功的冲洗把状态清干净', async t => {
  let fail = true
  const saved: number[] = []
  const saver = createProgressSaver(async snapshot => {
    if (fail) throw new Error('offline')
    saved.push(snapshot.chapterIndex)
  })
  saver.persist(snap(1))
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(saver.getState(), { saving: false, failed: true })
  fail = false
  saver.persist(snap(2))
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(saved, [2])
  assert.deepEqual(saver.getState(), { saving: false, failed: false })
})

test('保存中再 schedule：新快照排队，等上一笔结束再落盘', async t => {
  const gates: Array<() => void> = []
  const saved: number[] = []
  const saver = createProgressSaver(snapshot => new Promise<void>(resolve => {
    saved.push(snapshot.chapterIndex)
    gates.push(resolve)
  }))
  saver.persist(snap(1))
  saver.schedule(() => snap(2))
  assert.deepEqual(saved, [1])
  gates.shift()!()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(saved, [1, 2])
  gates.shift()!()
  await Promise.resolve()
  assert.deepEqual(saver.getState(), { saving: false, failed: false })
})
