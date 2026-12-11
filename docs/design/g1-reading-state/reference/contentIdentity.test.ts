import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { sha256_128 } from './sha256'
import {
  decideRestore,
  encodeIdentity,
  parseIdentity,
  stableTransformText,
  contentHashOf,
  transformHashOf,
} from './contentIdentity'

const H = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

test('SHA-256 NIST 向量：空串与 abc', () => {
  assert.equal(sha256_128(''), H('').slice(0, 32))
  assert.equal(sha256_128('abc'), H('abc').slice(0, 32))
  assert.equal(sha256_128(''), 'e3b0c44298fc1c149afbf4c8996fb924')
  assert.equal(sha256_128('abc'), 'ba7816bf8f01cfea414140de5dae2223')
})

test('与 Node crypto 一致：ASCII / 中文 / 代理对 / 长文本', () => {
  const samples = [
    'hello',
    '这里面有一本书，他说话的时候头发很长。',
    '代理对 𠗣 与扩展区 𬴃',
    'a'.repeat(1000),
    '《红楼梦》第 1 回\n\n甄士隐梦幻识通灵 贾雨村风尘怀闺秀\n'.repeat(50),
  ]
  for (const s of samples) assert.equal(sha256_128(s), H(s).slice(0, 32), s.slice(0, 12))
})

test('解析状态机：V2 / LEGACY / UNKNOWN / INVALID 互斥', () => {
  const c = '0'.repeat(32)
  const t = 'f'.repeat(32)
  assert.deepEqual(parseIdentity(`v2:sha256-128:${c}:${t}`), { kind: 'v2', contentHash: c, transformHash: t })
  assert.deepEqual(parseIdentity('0123abcd'), { kind: 'legacy', checksum: '0123abcd' })
  assert.deepEqual(parseIdentity('v3:sha256-128:' + c + ':' + t), { kind: 'unknown', raw: `v3:sha256-128:${c}:${t}` })
  for (const bad of ['', '0123ABCD', '0123abc', 'v2:sha256-128:' + c, `v2:sha256-128:${c}:${t}:x`, `v2:sha256-128:${'g'.repeat(32)}:${t}`]) {
    assert.equal(parseIdentity(bad).kind, 'invalid', bad)
  }
})

test('encodeIdentity 拒绝非 32 位小写 hex，合法值可往返', () => {
  const c = 'ab'.repeat(16)
  const t = 'cd'.repeat(16)
  assert.equal(encodeIdentity(c, t), `v2:sha256-128:${c}:${t}`)
  assert.equal(parseIdentity(encodeIdentity(c, t)).kind, 'v2')
  assert.throws(() => encodeIdentity('AB'.repeat(16), t))
  assert.throws(() => encodeIdentity(c, t.slice(1)))
})

test('transform 序列化与属性插入顺序无关', () => {
  const a = { engineVersion: 'opencc-js@1.4.2', algorithmVersion: 'lgq-1', scriptMode: 's2t', vocabularyRevision: 'r1' }
  const b = { vocabularyRevision: 'r1', scriptMode: 's2t', engineVersion: 'opencc-js@1.4.2', algorithmVersion: 'lgq-1' }
  assert.equal(stableTransformText(a), stableTransformText(b))
  assert.equal(transformHashOf(a), transformHashOf(b))
})

test('restore 决策矩阵', () => {
  const contentHash = contentHashOf(['第一段', '第二段'])
  const transformHash = transformHashOf({ engineVersion: 'e', algorithmVersion: 'a', scriptMode: 's2t', vocabularyRevision: 'v' })
  const cur = { contentHash, transformHash }
  const stored = encodeIdentity(contentHash, transformHash)

  assert.deepEqual(decideRestore(stored, cur), { action: 'exact', contentHash })
  assert.deepEqual(decideRestore(encodeIdentity(contentHash, '1'.repeat(32)), cur), { action: 'anchor', reason: 'transform-changed' })
  assert.deepEqual(decideRestore(encodeIdentity('2'.repeat(32), transformHash), cur), { action: 'anchor', reason: 'content-changed' })
  assert.equal(decideRestore('0123abcd', cur).action, 'proportion')
  assert.equal(decideRestore('v3:sha256-128:' + contentHash + ':' + transformHash, cur).action, 'proportion')
  assert.equal(decideRestore(null, cur).action, 'proportion')
})

test('内容指纹对段落边界敏感：换行与合并不同', () => {
  assert.notEqual(contentHashOf(['ab', 'c']), contentHashOf(['a', 'bc']))
  assert.equal(contentHashOf(['ab', 'c']), sha256_128('ab\nc'))
})

test('性能参考（Node 本机，仅记录）', () => {
  const chapter = '第 1 回 甄士隐梦幻识通灵 贾雨村风尘怀闺秀\n\n此开卷第一回也。作者自云：因曾历过一番梦幻之后，故将真事隐去。\n'.repeat(300)
  const t0 = performance.now()
  const h = sha256_128(chapter)
  const ms = performance.now() - t0
  console.log(`[perf] chars=${chapter.length} sha256_128=${ms.toFixed(2)}ms hash=${h.slice(0, 8)}`)
  assert.equal(h, H(chapter).slice(0, 32))
})
