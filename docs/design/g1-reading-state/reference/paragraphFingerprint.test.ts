/**
 * R14 段落指纹判据（对应研究卡 §6 的 6 条）。运行：
 *   cd product/web && npx tsx ../../docs/design/g1-reading-state/reference/paragraphFingerprint.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  paragraphFingerprint,
  resolveByFingerprint,
  normalizeParagraph,
  fnv1a64Hex,
} from './paragraphFingerprint'

const P = (s: string) => s

test('§6-1 段前新增 1 段：指纹唯一命中，Δ=+1 被纠正', () => {
  const before = [P('a'), P('b'), P('目标段落——它的首尾文字是稳定的'), P('d')]
  const fp = paragraphFingerprint(before[2])
  const after = [P('新增段'), ...before]
  const r = resolveByFingerprint({ anchorIndex: 2, fingerprint: fp }, after)
  assert.deepEqual(r, { kind: 'fingerprint', index: 3, delta: 1 })
})

test('§6-2 段前删除 2 段：Δ=-2 被纠正', () => {
  const before = [P('x1'), P('x2'), P('a'), P('目标段落——它的首尾文字是稳定的'), P('d')]
  const fp = paragraphFingerprint(before[3])
  const after = before.slice(2)
  const r = resolveByFingerprint({ anchorIndex: 3, fingerprint: fp }, after)
  assert.deepEqual(r, { kind: 'fingerprint', index: 1, delta: -2 })
})

test('§6-3 只改缩进/换行：指纹不变', () => {
  const a = paragraphFingerprint('  他说：“我们走吧。”\n\n')
  const b = paragraphFingerprint('他说：“我们走吧。”')
  assert.equal(a, b)
  assert.equal(normalizeParagraph('  x\n\ty\u3000z '), 'x y z')
})

test('§6-4 段落被改写一个词：指纹失配，退回锚点/章首，不跳错段', () => {
  const before = [P('a'), P('目标段落——它的首尾文字是稳定的'), P('c')]
  const fp = paragraphFingerprint(before[1])
  const after = [P('a'), P('目标段落——它的首尾文字被改动了'), P('c')]
  const r = resolveByFingerprint({ anchorIndex: 1, fingerprint: fp }, after)
  assert.equal(r.kind, 'none')
})

test('§6-5 窗口内出现重复段落（空段/省略号）：多命中 → 放弃精确', () => {
  const dup = '……'
  const before = [P('a'), P(dup), P('b'), P(dup), P('c')]
  const fp = paragraphFingerprint(dup)
  const r = resolveByFingerprint({ anchorIndex: 1, fingerprint: fp }, before, 3)
  assert.equal(r.kind, 'none')
})

test('§6-6 无指纹（导入后的老数据）：行为与 v1 一致', () => {
  const paras = [P('a'), P('b'), P('c')]
  assert.deepEqual(resolveByFingerprint({ anchorIndex: 1, fingerprint: null }, paras), {
    kind: 'anchor',
    index: 1,
  })
  assert.deepEqual(resolveByFingerprint({ anchorIndex: 9, fingerprint: '' }, paras), { kind: 'none' })
})

test('§6-补 窗口边界：锚点在章首/章末不越界', () => {
  const paras = [P('head-0123456789'), P('b'), P('c')]
  const fp = paragraphFingerprint(paras[0])
  assert.deepEqual(resolveByFingerprint({ anchorIndex: 0, fingerprint: fp }, paras, 3), {
    kind: 'fingerprint',
    index: 0,
    delta: 0,
  })
})

test('§8-Q1 哈希本身：5000 段随机文本的 fnv1a64 碰撞为 0（64bit 形状为 16 位）', () => {
  // 确定性 LCG，样本可复现
  let seed = 20261211
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const inputs = new Set<string>()
  const sampler = '的一是在不了有和人这中大为上个国我以要他时来用们'
  for (let i = 0; i < 5000; i++) {
    const len = 20 + Math.floor(rnd() * 60)
    let s = ''
    for (let k = 0; k < len; k++) s += sampler[Math.floor(rnd() * sampler.length)]
    inputs.add(s)
  }
  const hashes = new Set([...inputs].map((t) => fnv1a64Hex(t)))
  for (const h of hashes) assert.match(h, /^[0-9a-f]{16}$/)
  assert.equal(hashes.size, inputs.size, '64bit 哈希在唯一样本上不应碰撞')
})

test('§8-Q1 实测盲区：「首尾各 12 字 + 段长」在 5000 段随机文本上重复 418 次', () => {
  // 这些重复不是哈希碰撞，而是方案本身丢了中段信息——真实长段落若首尾套话相同会误配
  let seed = 20261211
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const seen = new Map<string, number>()
  const sampler = '的一是在不了有和人这中大为上个国我以要他时来用们'
  for (let i = 0; i < 5000; i++) {
    const len = 20 + Math.floor(rnd() * 60)
    let s = ''
    for (let k = 0; k < len; k++) s += sampler[Math.floor(rnd() * sampler.length)]
    const fp = paragraphFingerprint(s)
    seen.set(fp, (seen.get(fp) ?? 0) + 1)
  }
  const dupValues = [...seen.values()].filter((n) => n > 1).length
  const dupExtra = 5000 - seen.size
  // 实测：dupValues=418、dupExtra≈430（同一指纹重复出现）。写死只断言量级，避免脆弱。
  assert.ok(dupValues > 300 && dupValues < 600, `实测 dupValues=${dupValues}`)
  assert.ok(dupExtra > 300, `实测 dupExtra=${dupExtra}`)
})

test('§8-Q1 补充：首尾相同、中段不同的段落指纹必然相同（已知盲区的最小复现）', () => {
  const head = '开头的十二个字完全相同啊' // 12 字
  const tail = '结尾的十二个字符也相同呀' // 12 字
  const a = paragraphFingerprint(head + '甲'.repeat(40) + tail)
  const b = paragraphFingerprint(head + '乙'.repeat(40) + tail)
  assert.equal(head.length, 12)
  assert.equal(tail.length, 12)
  assert.ok(a.length === 16 && b.length === 16)
  if (a !== b) {
    // 12 字不够时首尾会吃进中段，说明「12 字」假设本身要被判据盯住
    assert.fail('首尾 12 字之外的差异仍然改变了指纹——阈值需重新标定')
  }
  assert.equal(a, b, '中段差异被丢弃——这正是「只纠段落序号、不做字符级定位」的边界')
})

test('fnv1a64 与已知向量一致', () => {
  assert.equal(fnv1a64Hex(''), 'cbf29ce484222325')
  assert.equal(fnv1a64Hex('a'), 'af63dc4c8601ec8c')
  assert.equal(fnv1a64Hex('foobar'), '85944171f73967e8')
})
