import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeIdentity, positionMatches } from '../src/features/reader/content/contentIdentity'
import { planRestore } from '../src/features/reader/content/restorePosition'

/**
 * G1-02-B P2 恢复判定矩阵。
 *
 * 钉住「计划」这一层的分支：双指纹相等才复用字符偏移；仅 transform 变只落段首；
 * content 变 / 未知 / 坏数据退比例；旧 8 位校验值维持 A-lite 判据。
 * 消费端守卫（滚动/分页）是否认这个位置，用同文件的 positionMatches 判据钉住。
 */

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const T1 = '1'.repeat(32)
const T2 = '2'.repeat(32)
const ID = { contentHash: A, transformHash: T1 }

const base = {
  advancing: false,
  alreadyRestored: false,
  isStartChapter: true,
  paragraphCount: 40,
}

test('v2 双指纹相等：保留字符偏移并挂当前身份', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.3, charOffset: 1200, paragraphAnchor: 'p12', positionChecksum: encodeIdentity(A, T1) },
    currentChecksum: 'deadbeef',
    currentIdentity: ID,
  })
  assert.equal(plan.logical?.charOffset, 1200)
  assert.equal(plan.logical?.contentHash, A)
  assert.equal(plan.logical?.transformHash, T1)
  assert.equal(plan.anchorIndex, undefined)
})

test('v2 仅 transform 变：降级段首，不带旧偏移', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.3, charOffset: 1200, paragraphAnchor: 'p12', positionChecksum: encodeIdentity(A, T2) },
    currentIdentity: ID,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, 12)
})

test('v2 content 变：退比例，不用段号', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.42, charOffset: 1200, paragraphAnchor: 'p12', positionChecksum: encodeIdentity(B, T1) },
    currentIdentity: ID,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, undefined)
  assert.equal(plan.scrollPosition, 0.42)
})

test('vN 未知协议：只按段号降级', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.2, charOffset: 500, paragraphAnchor: 'p7', positionChecksum: 'v3:future' },
    currentIdentity: ID,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, 7)
})

test('坏 v2：不算未知版本、不按偏移用', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.2, charOffset: 500, paragraphAnchor: 'p3', positionChecksum: 'v2:sha256-128:short:bad' },
    currentIdentity: ID,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, 3)
})

test('legacy 相等：老路径逐字节不变', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.1, charOffset: 64, paragraphAnchor: 'p2', positionChecksum: '0123abcd' },
    currentChecksum: '0123abcd',
    currentIdentity: ID,
  })
  assert.equal(plan.logical?.charOffset, 64)
  assert.equal(plan.logical?.positionChecksum, '0123abcd')
  assert.equal(plan.anchorIndex, undefined)
})

test('legacy 不等：维持 A-lite 段首降级', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.1, charOffset: 64, paragraphAnchor: 'p9', positionChecksum: '0123abcd' },
    currentChecksum: 'ffffffff',
    currentIdentity: ID,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, 9)
})

test('锚点越界：段号作废，只剩比例', () => {
  const plan = planRestore({
    ...base,
    paragraphCount: 10,
    saved: { scrollPosition: 0.55, charOffset: 64, paragraphAnchor: 'p12', positionChecksum: '0123abcd' },
    currentChecksum: 'ffffffff',
    currentIdentity: ID,
  })
  assert.equal(plan.anchorIndex, undefined)
  assert.equal(plan.scrollPosition, 0.55)
})

test('positionMatches：带双指纹认当前身份，缺身份退校验值', () => {
  const exact = { contentHash: A, transformHash: T1, positionChecksum: 'x' }
  assert.equal(positionMatches(exact, ID, 'deadbeef'), true)
  assert.equal(positionMatches(exact, null, 'deadbeef'), false)
  assert.equal(positionMatches({ ...exact, contentHash: B }, ID, 'deadbeef'), false)
  // 不带指纹（A-lite 合成 / 旧调用方）：只看校验值。
  assert.equal(positionMatches({ positionChecksum: 'deadbeef' }, ID, 'deadbeef'), true)
  assert.equal(positionMatches({ positionChecksum: 'deadbeef' }, ID, 'cafebabe'), false)
})

test('不给身份（旧调用方）：v2 字符串按校验值比较，行为与 P2 前一致', () => {
  // 双指纹相等，但调用方没给 currentIdentity：不许猜，退回旧判据。
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.2, charOffset: 300, paragraphAnchor: 'p4', positionChecksum: encodeIdentity(A, T1) },
    currentChecksum: 'ffffffff',
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, 4)
})

test('不给身份且校验值相等：保留偏移', () => {
  const plan = planRestore({
    ...base,
    saved: { scrollPosition: 0.2, charOffset: 300, paragraphAnchor: 'p4', positionChecksum: '0123abcd' },
    currentChecksum: '0123abcd',
  })
  assert.equal(plan.logical?.charOffset, 300)
})
