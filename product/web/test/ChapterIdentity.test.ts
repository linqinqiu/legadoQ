import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveResumeIndex } from '../src/features/reader/content/chapterIdentity'

/**
 * G1-02 审计 S1 判据（AUD-01）：续读落点按章节 URL 优先，序号兜底。
 *
 * 钉五件事：
 * 1. 目录重排后（序号漂移、URL 不变）必须落在 URL 命中章，而不是旧序号；
 * 2. URL 缺失或未命中时，兜底顺序与旧行为一致（progress.chapterIndex → 条目 chapterIndex → 0），
 *    即这条修复不能把「没有 URL 的老进度」变差；
 * 3. 越界序号夹到最后一章，不产生越界下标；
 * 4. 空目录不崩；
 * 5. 每次都能说清「凭什么落在这里」（reason），供恢复日志与浏览器判据断言。
 */

const chapters = [
  { url: '/book/1/1' },
  { url: '/book/1/2' },
  { url: '/book/1/3' },
  { url: '/book/1/4' },
]

test('目录重排：URL 命中优先于漂移的序号', () => {
  // 旧进度记的是第 4 章（index 3），但目录新增了两章，第 2 章现在排到 index 2。
  const reordered = [
    { url: '/book/1/new-a' },
    { url: '/book/1/new-b' },
    { url: '/book/1/2' },
    { url: '/book/1/3' },
    { url: '/book/1/4' },
  ]
  const resolved = resolveResumeIndex(reordered, { chapterUrl: '/book/1/2', chapterIndex: 3 })
  assert.deepEqual(resolved, { index: 2, reason: 'url' })
})

test('URL 未命中（换源/URL 规则变更）：回落旧序号，不丢续读', () => {
  const resolved = resolveResumeIndex(chapters, { chapterUrl: '/book/9/2', chapterIndex: 1 })
  assert.deepEqual(resolved, { index: 1, reason: 'index' })
})

test('无 URL 的老进度：仍按 chapterIndex', () => {
  assert.deepEqual(resolveResumeIndex(chapters, { chapterIndex: 2 }), { index: 2, reason: 'index' })
  assert.deepEqual(resolveResumeIndex(chapters, { chapterUrl: '   ', chapterIndex: 2 }), { index: 2, reason: 'index' })
  assert.deepEqual(resolveResumeIndex(chapters, { chapterUrl: null, chapterIndex: 0 }), { index: 0, reason: 'index' })
})

test('没有服务端进度：用书架条目的 chapterIndex', () => {
  assert.deepEqual(resolveResumeIndex(chapters, undefined, 2), { index: 2, reason: 'item' })
  assert.deepEqual(resolveResumeIndex(chapters, null, 0), { index: 0, reason: 'item' })
})

test('越界序号夹到最后一章', () => {
  assert.deepEqual(resolveResumeIndex(chapters, { chapterIndex: 99 }), { index: 3, reason: 'index' })
  assert.deepEqual(resolveResumeIndex(chapters, undefined, 99), { index: 3, reason: 'item' })
})

test('空目录/非法序号：落在 0，不产生负数或 NaN', () => {
  assert.deepEqual(resolveResumeIndex([], { chapterUrl: '/book/1/1', chapterIndex: 3 }), { index: 0, reason: 'first' })
  assert.deepEqual(resolveResumeIndex(chapters, { chapterIndex: -1 }), { index: 0, reason: 'first' })
  assert.deepEqual(resolveResumeIndex(chapters, { chapterIndex: 1.5 }), { index: 0, reason: 'first' })
  assert.deepEqual(resolveResumeIndex(chapters, { chapterIndex: Number.NaN }), { index: 0, reason: 'first' })
})

test('URL 命中时不看序号（即使序号越界）', () => {
  assert.deepEqual(resolveResumeIndex(chapters, { chapterUrl: '/book/1/4', chapterIndex: 99 }), { index: 3, reason: 'url' })
})
