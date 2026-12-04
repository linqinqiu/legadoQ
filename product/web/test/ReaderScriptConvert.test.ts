import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createConverter,
  parseScriptMode,
  type ScriptDict,
} from '../src/features/reader/content/scriptConvert.ts'

/**
 * 用一份手写小表测「简繁转换」本身，不去拉真实词典（十几万条、联网）。
 * 表格式就是 openccData.ts 的紧凑串："甲 乙|丙 丁"，词组按最长匹配。
 */
const dict: ScriptDict = {
  S2T_CHARS: '发 發|里 裡|热 熱',
  S2T_PHRASES: '头发 頭髮|一行 一起|行 走',
  S2T_TW_CHARS: '裡 裏',
  T2S_CHARS: '發 发|臺 台|裡 里',
  T2S_PHRASES: '頭髮 头发',
}

test('parseScriptMode 只认两种模式，其余一律 off', () => {
  assert.equal(parseScriptMode('s2t'), 's2t')
  assert.equal(parseScriptMode('t2s'), 't2s')
  assert.equal(parseScriptMode('off'), 'off')
  assert.equal(parseScriptMode(''), 'off')
  assert.equal(parseScriptMode(null), 'off')
  assert.equal(parseScriptMode(42), 'off')
})

test('off 模式原样返回，不查表也不改字', () => {
  const convert = createConverter('off', dict)
  assert.equal(convert('头发发了'), '头发发了')
})

test('s2t 单字映射，未命中的字与空白原样保留', () => {
  const convert = createConverter('s2t', dict)
  assert.equal(convert('发'), '發')
  assert.equal(convert('ABC 发, 1'), 'ABC 發, 1')
})

test('s2t 词组优先于单字，且首字相同的词组取最长', () => {
  const convert = createConverter('s2t', dict)
  // "头发" 命中词组 → 頭髮；若先按单字会得到 頭發。
  assert.equal(convert('头发'), '頭髮')
  assert.equal(convert('头发热'), '頭髮熱')
  // "一行" 与 "行" 同首字，必须取两字词。
  assert.equal(convert('一行'), '一起')
  assert.equal(convert('行'), '走')
})

test('s2t 词组命中后继续按字扫描，不会吞掉后面的字', () => {
  const convert = createConverter('s2t', dict)
  assert.equal(convert('头发里发'), '頭髮裏發')
})

test('S2T_TW_CHARS 在整段转换后再做一次台湾用字替换', () => {
  const convert = createConverter('s2t', dict)
  // S2T_CHARS 先把 里 → 裡，S2T_TW_CHARS 再把 裡 → 裏。
  assert.equal(convert('里'), '裏')
})

test('t2s 反向：词组与单字都按表走', () => {
  const convert = createConverter('t2s', dict)
  assert.equal(convert('頭髮'), '头发')
  assert.equal(convert('發'), '发')
  assert.equal(convert('臺'), '台')
})

test('空串直接返回空串', () => {
  assert.equal(createConverter('s2t', dict)(''), '')
  assert.equal(createConverter('t2s', dict)(''), '')
})
