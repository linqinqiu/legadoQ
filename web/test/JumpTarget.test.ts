import test from 'node:test'
import assert from 'node:assert/strict'
import { placeJump } from '../src/features/reader/content/jumpTarget'

/**
 * R13：跳转落点的来源分流。
 *
 * 实测口径（`附-位置优先级实测` 第 5/6 行）：换排版后跳转来源在身份相符时
 * 按字符偏移能多保 8 个字，身份不符则必须退回段号——这一组把两条路径钉住。
 */

const STARTS = [0, 40, 120, 300]

test('placeJump - v2 双指纹相等：原样采用跳转偏移', () => {
  const identity = { contentHash: 'a'.repeat(32), transformHash: 'b'.repeat(32) }
  const placement = placeJump({
    charOffset: 128,
    paragraphAnchor: 'p2',
    positionChecksum: `v2:sha256-128:${identity.contentHash}:${identity.transformHash}`,
    currentIdentity: identity,
    currentChecksum: 'legacy00',
    starts: STARTS,
  })
  assert.deepEqual(placement, { charOffset: 128, degraded: 'none' })
})

test('placeJump - v2 仅字形换算变：退回段号段首', () => {
  const placement = placeJump({
    charOffset: 128,
    paragraphAnchor: 'p3',
    positionChecksum: `v2:sha256-128:${'a'.repeat(32)}:${'b'.repeat(32)}`,
    currentIdentity: { contentHash: 'a'.repeat(32), transformHash: 'c'.repeat(32) },
    currentChecksum: '',
    starts: STARTS,
  })
  assert.deepEqual(placement, { charOffset: 300, degraded: 'anchor' })
})

test('placeJump - legacy 校验值相等：保留偏移（与分流前行为一致）', () => {
  const placement = placeJump({
    charOffset: 55,
    paragraphAnchor: 'p1',
    positionChecksum: 'abcdef01',
    currentIdentity: null,
    currentChecksum: 'abcdef01',
    starts: STARTS,
  })
  assert.deepEqual(placement, { charOffset: 55, degraded: 'none' })
})

test('placeJump - legacy 校验值不等且锚点可用：落段首', () => {
  const placement = placeJump({
    charOffset: 55,
    paragraphAnchor: 'p1',
    positionChecksum: 'abcdef01',
    currentIdentity: null,
    currentChecksum: 'abcdef02',
    starts: STARTS,
  })
  assert.deepEqual(placement, { charOffset: 40, degraded: 'anchor' })
})

test('placeJump - 没有指纹、锚点越界：夹到末段起点，不甩出正文', () => {
  const placement = placeJump({
    charOffset: 9999,
    paragraphAnchor: 'p9',
    positionChecksum: '',
    starts: STARTS,
  })
  assert.deepEqual(placement, { charOffset: 300, degraded: 'clamp' })
})
