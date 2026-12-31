import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldSuppressProgressWrite, type ProgressWriteContext } from '../src/features/reader/content/progressWriteGuard'
import { createProgressSaver, type ProgressSnapshot } from '../src/features/reader/content/progressSaver'

/**
 * 护栏与存档器的接缝（ReaderScreen 实际用法）：
 * 取样 → 护栏判定 → 放行才 `persist`。这里把这条链原样搭起来，
 * 钉住「三种不可信状态一个字节都不落库」以及「放行后 charOffset<0 仍被清掉」。
 */

const snapshot: ProgressSnapshot = {
  chapterUrl: 'https://example.com/c/1',
  chapterIndex: 3,
  scrollPosition: 0.25,
  position: { charOffset: 120, paragraphAnchor: 'p2', positionChecksum: 'abcd1234' },
}

function harness(context: () => ProgressWriteContext) {
  const saved: ProgressSnapshot[] = []
  const saver = createProgressSaver(async (snap) => { saved.push(snap) })
  // 调用方契约：不可信状态直接 return，连 schedule 都不挂
  const attempt = (snap: ProgressSnapshot = snapshot) => {
    if (shouldSuppressProgressWrite(context()).suppress) return false
    saver.persist(snap)
    return true
  }
  return { saved, saver, attempt }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

test('loading 状态：一次都不落库', async () => {
  const { saved, attempt } = harness(() => ({ restored: true, loading: true, chapterLoaded: true }))
  attempt(); attempt()
  await tick()
  assert.equal(saved.length, 0)
})

test('切章过渡（chapterLoaded=false）：不落库', async () => {
  const { saved, attempt } = harness(() => ({ restored: true, loading: false, chapterLoaded: false }))
  attempt()
  await tick()
  assert.equal(saved.length, 0)
})

test('首屏恢复未落版（restored=false）：不落库', async () => {
  const { saved, attempt } = harness(() => ({ restored: false, loading: false, chapterLoaded: true }))
  attempt()
  await tick()
  assert.equal(saved.length, 0)
})

test('三种状态都可信：恰好落一条，位置原样', async () => {
  const { saved, attempt } = harness(() => ({ restored: true, loading: false, chapterLoaded: true }))
  assert.equal(attempt(), true)
  await tick()
  assert.equal(saved.length, 1)
  assert.deepEqual(saved[0].position, snapshot.position)
})

test('放行后 charOffset=-1 仍被存档器清掉位置（两道防线都在）', async () => {
  // 第一道（readProgressSnapshot）没挡住时，存档器这里必须挡住
  const bad: ProgressSnapshot = { ...snapshot, position: { charOffset: -1, paragraphAnchor: 'p0', positionChecksum: '' } }
  const { saved, attempt } = harness(() => ({ restored: true, loading: false, chapterLoaded: true }))
  attempt(bad)
  await tick()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].position, undefined)
  assert.equal(saved[0].chapterIndex, 3)
})
