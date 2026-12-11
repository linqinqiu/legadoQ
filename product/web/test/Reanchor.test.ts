import test from 'node:test'
import assert from 'node:assert/strict'
import { reanchorByFingerprint } from '../src/features/reader/content/reanchor'
import { sha256_128 } from '../src/features/reader/shared/sha256'

/**
 * R14 / 协议 v2 §6 的 T 矩阵里「指纹能不能找回段落」这一层。
 *
 * 只钉纯函数判据：命中/漂移/未命中三种结果、距离与窗口边界、重复段落取近、
 * 以及「没有指纹」时退回原段号（旧数据路径必须与今天完全一致）。
 */

const P = (n: string) => `第${n}段`
const paragraphs = ['甲', '乙', '丙', '丁', '戊'].map((c) => P(c))
const fp = (text: string) => sha256_128(text)

const at = (i: number) => fp(paragraphs[i] as string)

test('无漂移：原段命中 exact，距离 0', () => {
  const r = reanchorByFingerprint({ paragraphs, anchorIndex: 2, fingerprint: at(2) })
  assert.equal(r.hit, 'exact')
  assert.equal(r.index, 2)
  assert.equal(r.distance, 0)
})

test('段前插入一段：段号漂移 +1，moved 且 Δ段=0（指回同一段文本）', () => {
  const after = ['新插入', ...paragraphs]
  const r = reanchorByFingerprint({ paragraphs: after, anchorIndex: 2, fingerprint: at(2) })
  assert.equal(r.hit, 'moved')
  assert.equal(r.index, 3)
  assert.equal(r.distance, 1)
  assert.equal(after[r.index], paragraphs[2])
})

test('段前删除一段：段号漂移 -1，moved 且指回同一段', () => {
  const after = paragraphs.slice(1)
  const r = reanchorByFingerprint({ paragraphs: after, anchorIndex: 2, fingerprint: at(2) })
  assert.equal(r.index, 1)
  assert.equal(after[r.index], paragraphs[2])
})

test('目标段被改写：不命中，退回原段号（miss）', () => {
  const after = [...paragraphs]
  after[2] = '被改写'
  const r = reanchorByFingerprint({ paragraphs: after, anchorIndex: 2, fingerprint: at(2) })
  assert.equal(r.hit, 'miss')
  assert.equal(r.index, 2)
})

test('窗口边界：漂移 4 段超出默认窗口 3，判 miss；window=4 才找回', () => {
  const after = ['x1', 'x2', 'x3', 'x4', ...paragraphs]
  const args = { paragraphs: after, anchorIndex: 2, fingerprint: at(2) } as const
  assert.equal(reanchorByFingerprint(args).hit, 'miss')
  const wide = reanchorByFingerprint({ ...args, window: 4 })
  assert.equal(wide.hit, 'moved')
  assert.equal(wide.index, 6)
})

test('重复段落：同距离内取靠前的一段，且不得越出窗口', () => {
  // 0,1,2 都是同一文本；指纹只认文本，取存储段号 2 时先看原段 → exact
  const dup = ['同', '同', '同', '独']
  const r = reanchorByFingerprint({ paragraphs: dup, anchorIndex: 2, fingerprint: fp('同') })
  assert.equal(r.hit, 'exact')
  assert.equal(r.index, 2)
  // 存储段号落在重复块外：±1 先看前面
  const r2 = reanchorByFingerprint({ paragraphs: dup, anchorIndex: 3, fingerprint: fp('同') })
  assert.equal(r2.hit, 'moved')
  assert.equal(r2.index, 2)
  assert.equal(r2.distance, 1)
})

test('旧数据没有指纹：原样返回夹取后的段号', () => {
  const r = reanchorByFingerprint({ paragraphs, anchorIndex: 99, fingerprint: null })
  assert.equal(r.hit, 'miss')
  assert.equal(r.index, 4)
})

test('空章：返回 0 而不是崩溃', () => {
  const r = reanchorByFingerprint({ paragraphs: [], anchorIndex: 3, fingerprint: fp('甲') })
  assert.deepEqual(r, { index: 0, hit: 'miss', distance: 0 })
})

test('storedIndex 独立于 anchorIndex：指纹属于另一段时按 storedIndex 对位', () => {
  const r = reanchorByFingerprint({ paragraphs, anchorIndex: 0, storedIndex: 3, fingerprint: at(3) })
  assert.equal(r.hit, 'exact')
  assert.equal(r.index, 3)
})
