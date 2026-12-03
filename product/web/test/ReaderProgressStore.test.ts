import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getProgress, overallProgress, reportProgress, subscribeProgress } from '../src/features/reader/content/readerProgress'

/**
 * 底栏进度的外部 store（`content/readerProgress.ts`）此前没有判据。
 *
 * 它有两件事容易改坏、且改坏了只在阅读器里"看起来没反应"：
 * ① 变化太小不通知 —— 每帧都通知会让底栏每帧重渲染；
 * ② 章序与章内比例合成全书进度 —— 分母、夹取都在这一个函数里。
 */
test('订阅后只收到真实变化，取消订阅就不再收到', () => {
  let hits = 0
  const off = subscribeProgress(() => { hits += 1 })
  reportProgress({ chapterIndex: 3, total: 10, fraction: 0.5 })
  assert.equal(hits, 1)
  reportProgress({ chapterIndex: 3, total: 10, fraction: 0.5005 })
  assert.equal(hits, 1, '比例变化小于 0.002 不该通知')
  reportProgress({ chapterIndex: 3, total: 10, fraction: 0.52 })
  assert.equal(hits, 2)
  off()
  reportProgress({ chapterIndex: 4, total: 10, fraction: 0.1 })
  assert.equal(hits, 2, '退订之后不该再回调')
})

test('读出来的快照就是最近一次上报的值', () => {
  reportProgress({ chapterIndex: 2, total: 8, fraction: 0.25 })
  assert.deepEqual(getProgress(), { chapterIndex: 2, total: 8, fraction: 0.25 })
})

test('章序或总章数变了即使比例没动也要通知（否则换了章界面不更新）', () => {
  let hits = 0
  const off = subscribeProgress(() => { hits += 1 })
  reportProgress({ chapterIndex: 5, total: 9, fraction: 0 })
  assert.equal(hits, 1)
  reportProgress({ chapterIndex: 6, total: 9, fraction: 0 })
  assert.equal(hits, 2)
  reportProgress({ chapterIndex: 6, total: 12, fraction: 0 })
  assert.equal(hits, 3)
  off()
})

test('全书进度 =（章序 + 章内比例）/ 总章数，并夹在 0..1', () => {
  assert.equal(overallProgress({ chapterIndex: 0, total: 4, fraction: 0 }), 0)
  assert.equal(overallProgress({ chapterIndex: 0, total: 4, fraction: 0.5 }), 0.125)
  assert.equal(overallProgress({ chapterIndex: 3, total: 4, fraction: 1 }), 1)
  assert.equal(overallProgress({ chapterIndex: 9, total: 4, fraction: 2 }), 1, '越界要夹住')
  assert.equal(overallProgress({ chapterIndex: 0, total: 0, fraction: 0 }), 0, '总章数为 0 时按 1 兜底')
})
