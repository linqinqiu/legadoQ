import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldSuppressProgressWrite } from '../src/features/reader/content/progressWriteGuard'
import { describeOverwrite } from '../src/lib/api/domains/reader'

/**
 * G1-02 · S4：写存档前的取样判定 + 409 覆盖观测。
 * 前者决定「这一次取样要不要压掉」，后者只记录冲突形态，不改判据。
 */

test('加载中一律压掉，优先于其它理由', () => {
  assert.deepEqual(
    shouldSuppressProgressWrite({ restored: false, loading: true, chapterLoaded: false }),
    { suppress: true, reason: 'loading' },
  )
  assert.deepEqual(
    shouldSuppressProgressWrite({ restored: true, loading: true, chapterLoaded: true }),
    { suppress: true, reason: 'loading' },
  )
})

test('正文不是当前章：切章过渡中不取样', () => {
  assert.deepEqual(
    shouldSuppressProgressWrite({ restored: true, loading: false, chapterLoaded: false }),
    { suppress: true, reason: 'chapter-not-loaded' },
  )
})

test('初次加载恢复未落版（AUD-06）：程序化滚动不算用户位置', () => {
  assert.deepEqual(
    shouldSuppressProgressWrite({ restored: false, loading: false, chapterLoaded: true }),
    { suppress: true, reason: 'restoring' },
  )
})

test('三件事都成立才允许取样', () => {
  assert.deepEqual(
    shouldSuppressProgressWrite({ restored: true, loading: false, chapterLoaded: true }),
    { suppress: false },
  )
})

test('409 观测：同一章往回写是可疑的旧写覆盖新写', () => {
  const sample = describeOverwrite(
    { chapterIndex: 3, scrollPosition: 0.2 },
    { chapterIndex: 3, scrollPosition: 0.6 },
  )
  assert.equal(sample.scope, 'same-chapter')
  assert.equal(sample.direction, 'backward')
  assert.ok(sample.delta < 0)
})

test('409 观测：同一章往前写是正常续读', () => {
  const sample = describeOverwrite(
    { chapterIndex: 3, scrollPosition: 0.7 },
    { chapterIndex: 3, scrollPosition: 0.5 },
  )
  assert.equal(sample.direction, 'forward')
  assert.ok(sample.delta > 0)
})

test('409 观测：位置相同不算覆盖', () => {
  const sample = describeOverwrite(
    { chapterIndex: 1, scrollPosition: 0.5 },
    { chapterIndex: 1, scrollPosition: 0.5 },
  )
  assert.equal(sample.direction, 'same')
})

test('409 观测：换章属于跳章，不算同一位置覆盖', () => {
  const sample = describeOverwrite(
    { chapterIndex: 5, scrollPosition: 0.1 },
    { chapterIndex: 4, scrollPosition: 0.9 },
  )
  assert.equal(sample.scope, 'other-chapter')
  assert.equal(sample.direction, 'other-chapter')
})
