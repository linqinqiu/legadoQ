import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { sha256, sha256_128, hex } from '../src/features/reader/shared/sha256'
import {
  parseIdentity,
  encodeIdentity,
  stableTransformText,
  contentHashOf,
  transformHashOf,
  restoreDecision,
} from '../src/features/reader/content/contentIdentity'

/**
 * G1-02-B P1 纯函数判据。
 *
 * 钉三件事：SHA-256 与标准/Node 逐字节一致；身份格式四态严格（不把坏数据解析成 legacy，
 * 不把坏 v2 当未来版本）；「内容指纹」与「转换指纹」各自只随自己的输入变化。
 * 这里不碰 ReaderScreen / 存储，产品接线在 P2/P3。
 */

const utf8 = (s: string) => new TextEncoder().encode(s)
const nodeHex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

test('sha256 - NIST 空串与 "abc" 向量', () => {
  assert.equal(hex(sha256(utf8(''))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(hex(sha256(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(sha256(utf8('abc')).length, 32)
})

test('sha256 - 与 Node crypto 对拍：BMP、代理对、长文本', () => {
  for (const s of ['阅读器', '𬴃罈騞㓆𠗣', 'abc📖def', 'x'.repeat(100_000)]) {
    assert.equal(hex(sha256(utf8(s))), nodeHex(s), `样本长度 ${s.length}`)
  }
})

test('sha256_128 - 取前 16 字节小写 hex（32 字符）且是完整摘要的前缀', () => {
  const h = sha256_128('abc')
  assert.match(h, /^[0-9a-f]{32}$/)
  assert.equal(h, nodeHex('abc').slice(0, 32))
})

test('parseIdentity - v2 / legacy / unknown / invalid 四态严格', () => {
  assert.deepEqual(parseIdentity(`v2:sha256-128:${'a'.repeat(32)}:${'b'.repeat(32)}`), {
    kind: 'v2',
    contentHash: 'a'.repeat(32),
    transformHash: 'b'.repeat(32),
  })
  assert.deepEqual(parseIdentity('0a1b2c3d'), { kind: 'legacy', checksum: '0a1b2c3d' })
  assert.deepEqual(parseIdentity('v3:sha256-128:abc:def'), { kind: 'unknown', raw: 'v3:sha256-128:abc:def' })
  // 坏 v2 必须是 invalid，不能当“未来版本”放行
  for (const raw of [
    'v2:sha256-128:abc:def',
    `v2:sha256-128:${'A'.repeat(32)}:${'b'.repeat(32)}`,
    `v2:sha256-128:${'a'.repeat(31)}:${'b'.repeat(32)}`,
    'v2:sha256-128:' + 'a'.repeat(32) + ':' + 'b'.repeat(32) + ':x',
  ]) {
    assert.equal(parseIdentity(raw).kind, 'invalid', raw)
  }
  assert.equal(parseIdentity('').kind, 'invalid')
  assert.equal(parseIdentity(null).kind, 'invalid')
  // 8 位非 hex / 9 位 hex 都不是 legacy
  assert.equal(parseIdentity('0a1b2c3z').kind, 'invalid')
  assert.equal(parseIdentity('0a1b2c3d4').kind, 'invalid')
})

test('encodeIdentity - 只接受 32 位小写 hex', () => {
  assert.equal(encodeIdentity('a'.repeat(32), 'b'.repeat(32)), `v2:sha256-128:${'a'.repeat(32)}:${'b'.repeat(32)}`)
  assert.throws(() => encodeIdentity('A'.repeat(32), 'b'.repeat(32)))
  assert.throws(() => encodeIdentity('a'.repeat(31), 'b'.repeat(32)))
})

test('stableTransformText - 固定顺序，不受对象字面量属性顺序影响', () => {
  const a = stableTransformText({ engineVersion: 'e', algorithmVersion: 'a', scriptMode: 's2t', vocabularyRevision: 'v' })
  const b = stableTransformText({ vocabularyRevision: 'v', scriptMode: 's2t', algorithmVersion: 'a', engineVersion: 'e' })
  assert.equal(a, b)
  assert.equal(a, 'engine=e\nalgorithm=a\nmode=s2t\nvocab=v')
})

test('contentHashOf - 等于按换行连接后的 sha256-128，且只随正文变化', () => {
  assert.equal(contentHashOf(['第一段', '第二段']), sha256_128('第一段\n第二段'))
  // 同一段正文不会被拆行方式改变
  assert.equal(contentHashOf(['甲\n乙']), contentHashOf(['甲', '乙']))
  assert.notEqual(contentHashOf(['甲', '乙']), contentHashOf(['甲', '丙']))
})

test('transformHashOf - 四个字段任一变化都改变指纹', () => {
  const base = { engineVersion: 'e', algorithmVersion: 'a', scriptMode: 's2t', vocabularyRevision: 'v' }
  const h = transformHashOf(base)
  assert.match(h, /^[0-9a-f]{32}$/)
  assert.notEqual(transformHashOf({ ...base, engineVersion: 'e2' }), h)
  assert.notEqual(transformHashOf({ ...base, algorithmVersion: 'a2' }), h)
  assert.notEqual(transformHashOf({ ...base, scriptMode: 't2s' }), h)
  assert.notEqual(transformHashOf({ ...base, vocabularyRevision: 'v2' }), h)
  assert.equal(transformHashOf({ ...base }), h)
})

test('restoreDecision - 决策矩阵（含 legacy/unknown/invalid/missing）', () => {
  const cur = { contentHash: 'c'.repeat(32), transformHash: 'd'.repeat(32) }
  const v2 = (c: string, t: string) => `v2:sha256-128:${c}:${t}`
  assert.deepEqual(restoreDecision(v2(cur.contentHash, cur.transformHash), cur), {
    action: 'exact',
    contentHash: cur.contentHash,
  })
  assert.deepEqual(restoreDecision(v2(cur.contentHash, 'f'.repeat(32)), cur), {
    action: 'anchor',
    reason: 'transform-changed',
  })
  assert.deepEqual(restoreDecision(v2('f'.repeat(32), cur.transformHash), cur), {
    action: 'anchor',
    reason: 'content-changed',
  })
  assert.deepEqual(restoreDecision('0a1b2c3d', cur), { action: 'proportion', reason: 'missing' })
  assert.deepEqual(restoreDecision('v9:whatever', cur), { action: 'proportion', reason: 'unknown' })
  assert.deepEqual(restoreDecision('坏数据', cur), { action: 'proportion', reason: 'invalid' })
  assert.deepEqual(restoreDecision('', cur), { action: 'proportion', reason: 'invalid' })
  assert.deepEqual(restoreDecision(null, cur), { action: 'proportion', reason: 'invalid' })
})
