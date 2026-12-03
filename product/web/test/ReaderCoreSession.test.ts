import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSession, reduceSession, currentChapter, canTurn, targetForOpen, readableIndexTowards, nextReadableIndex } from '../src/features/reader/core/session'
import { clampIndex, normalizeTarget, sameTarget, overallProgress } from '../src/features/reader/core/position'
import type { ChapterRef, ReadingTarget } from '../src/features/reader/core/types'

const chapters: ChapterRef[] = [
  { index: 0, url: 'https://a/1', title: '第一章' },
  { index: 1, url: 'https://a/2', title: '第二章' },
  { index: 2, url: 'https://a/3', title: '第三章' },
]

const target = (chapterIndex: number, charOffset = 10): ReadingTarget => ({
  chapterIndex,
  position: { charOffset, paragraphAnchor: `p${chapterIndex}`, positionChecksum: 'c' },
})

test('新会话是 idle，打开后进入 loading 并清空目录', () => {
  const session = createSession('https://a/book', 's1')
  assert.equal(session.status, 'idle')
  const opened = reduceSession(session, { type: 'open', bookUrl: 'https://a/book', sourceId: 's1', target: target(1) })
  assert.equal(opened.status, 'loading')
  assert.deepEqual(opened.chapters, [])
  assert.equal(opened.pending?.chapterIndex, 1)
})

test('chapters 写入目录且不影响 pending', () => {
  const opened = reduceSession(createSession('b', 's'), { type: 'open', bookUrl: 'b', sourceId: 's' })
  const loaded = reduceSession(opened, { type: 'chapters', chapters })
  assert.equal(loaded.chapters.length, 3)
  assert.equal(loaded.currentIndex, 0)
})

test('loaded 进入 ready 并清掉 pending', () => {
  const opened = reduceSession(createSession('b', 's'), { type: 'open', bookUrl: 'b', sourceId: 's', target: target(0) })
  const ready = reduceSession(reduceSession(opened, { type: 'chapters', chapters }), { type: 'loaded' })
  assert.equal(ready.status, 'ready')
  assert.equal(ready.pending, null)
})

test('failed 保留目录与当前章，只记错误', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const failed = reduceSession(ready, { type: 'failed', error: '正文取不到' })
  assert.equal(failed.status, 'error')
  assert.equal(failed.error, '正文取不到')
  assert.equal(failed.chapters.length, 3)
})

test('jump 把目标夹进目录并进入 loading', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const jumped = reduceSession(ready, { type: 'jump', target: target(99) })
  assert.equal(jumped.currentIndex, 2)
  assert.equal(jumped.pending?.chapterIndex, 2)
  assert.equal(jumped.status, 'loading')
})

test('空目录 jump 不改变状态', () => {
  const empty = createSession('b', 's')
  assert.equal(reduceSession(empty, { type: 'jump', target: target(0) }), empty)
})

test('turn 越界不改变状态，合法则换章并等外壳决定落点', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const atEnd = reduceSession(ready, { type: 'jump', target: target(2) })
  assert.equal(reduceSession(atEnd, { type: 'turn', delta: 1 }), atEnd)
  assert.equal(reduceSession(ready, { type: 'turn', delta: -1 }), ready)

  const advanced = reduceSession(ready, { type: 'turn', delta: 1 })
  assert.equal(advanced.currentIndex, 1)
  assert.equal(advanced.pending, null)
  assert.equal(advanced.status, 'loading')
  assert.equal(canTurn(advanced, 1), true)
})

test('目录刷新按 URL 找回当前章（换源/目录变短也不漂）', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const onSecond = reduceSession(ready, { type: 'jump', target: target(1) })
  const refreshed = reduceSession(onSecond, { type: 'chapters', chapters: [chapters[2], chapters[1]] })
  assert.equal(refreshed.currentIndex, 1)
  assert.equal(currentChapter(refreshed)?.url, 'https://a/2')
})

test('目录刷新找不到原章时夹住旧下标', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const onThird = reduceSession(ready, { type: 'jump', target: target(2) })
  const refreshed = reduceSession(onThird, { type: 'chapters', chapters: [chapters[0]] })
  assert.equal(refreshed.currentIndex, 0)
})

test('切布局只换 layout，不动章与位置', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  const onSecond = reduceSession(ready, { type: 'jump', target: target(1) })
  const paginate = reduceSession(onSecond, { type: 'layout', layout: 'paginate' })
  assert.equal(paginate.layout, 'paginate')
  assert.equal(paginate.currentIndex, 1)
  assert.equal(paginate.pending?.chapterIndex, 1)
})

test('targetForOpen：有当前章的 pending 就用它，否则章首', () => {
  const ready = reduceSession(reduceSession(createSession('b', 's'), { type: 'chapters', chapters }), { type: 'loaded' })
  assert.deepEqual(targetForOpen(ready).position.charOffset, 0)
  const jumped = reduceSession(ready, { type: 'jump', target: target(0, 42) })
  assert.equal(targetForOpen(jumped).position.charOffset, 42)
})

test('normalizeTarget 处理空目录、负数、NaN 与缺字段', () => {
  assert.equal(normalizeTarget([], target(0)), null)
  const negative = normalizeTarget(chapters, { chapterIndex: -5, position: { charOffset: -3, paragraphAnchor: '', positionChecksum: '' } })
  assert.equal(negative?.chapterIndex, 0)
  assert.equal(negative?.position.charOffset, 0)
  assert.equal(negative?.position.paragraphAnchor, 'p0')
  const nan = normalizeTarget(chapters, { chapterIndex: NaN, position: { charOffset: NaN, paragraphAnchor: 'p2', positionChecksum: 'x' } })
  assert.equal(nan?.chapterIndex, 0)
  assert.equal(nan?.position.charOffset, 0)
  assert.equal(clampIndex(5, 3), 2)
  assert.equal(clampIndex(-1, 3), 0)
  assert.equal(clampIndex(1, 0), 0)
})

test('sameTarget 与 overallProgress', () => {
  assert.equal(sameTarget(target(1), target(1)), true)
  assert.equal(sameTarget(target(1), target(1, 11)), false)
  assert.equal(sameTarget(null, null), true)
  assert.equal(sameTarget(target(1), null), false)
  assert.equal(overallProgress(chapters, target(0), 0), 0)
  assert.equal(overallProgress(chapters, target(2), 1), 1)
  assert.equal(overallProgress([], null, 0), 0)
})

// 卷分组头（`isVolume`）没有正文地址：换章、跨章翻页都必须跳过它。
const withVolumes: ChapterRef[] = [
  { index: 0, url: 'https://a/1', title: '第一章' },
  { index: 1, url: '', title: '第一卷：上卷', isVolume: true },
  { index: 2, url: 'https://a/2', title: '第二章' },
]

test('readableIndexTowards 向前跳过卷分组头', () => {
  assert.equal(readableIndexTowards(withVolumes, 0, 1), 2)
  assert.equal(readableIndexTowards(withVolumes, 0, 2), 2)
})

test('readableIndexTowards 向后跳过卷分组头', () => {
  assert.equal(readableIndexTowards(withVolumes, 2, 1), 0)
  assert.equal(readableIndexTowards(withVolumes, 2, 0), 0)
})

test('readableIndexTowards 不夹取越界值，交给外壳提示「已是最后一章」', () => {
  assert.equal(readableIndexTowards(withVolumes, 0, 9), 9)
  assert.equal(readableIndexTowards(withVolumes, 0, -1), -1)
})

test('nextReadableIndex 越界返回 null，并在 forward/backward 都跳过卷头', () => {
  assert.equal(nextReadableIndex(withVolumes, 0, 1), 2)
  assert.equal(nextReadableIndex(withVolumes, 2, -1), 0)
  assert.equal(nextReadableIndex(withVolumes, 2, 1), null)
  assert.equal(nextReadableIndex(withVolumes, 0, -1), null)
})

test('reduceSession 的 turn 跨过卷分组头，而不是停在空章上', () => {
  const session = reduceSession(createSession('https://a/book', 's1'), { type: 'loaded' })
  const opened = reduceSession({ ...session, chapters: withVolumes, status: 'ready' }, { type: 'turn', delta: 1 })
  assert.equal(opened.currentIndex, 2)
  assert.equal(currentChapter(opened)?.url, 'https://a/2')
})

test('turn 在只剩卷头可走时保持原状（不越界、不空章）', () => {
  const chapters: ChapterRef[] = [
    { index: 0, url: 'https://a/1', title: '第一章' },
    { index: 1, url: '', title: '第一卷', isVolume: true },
  ]
  const session = { ...createSession('https://a/book', 's1'), chapters, status: 'ready' as const }
  assert.equal(reduceSession(session, { type: 'turn', delta: 1 }).currentIndex, 0)
})
