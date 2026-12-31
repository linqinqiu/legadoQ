import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveAnchorFromFingerprint } from '../src/features/reader/content/reanchor'
import { sha256_128 } from '../src/features/reader/shared/sha256'

/**
 * 恢复编排的「段号纠正」薄封装：只在段落文本与指纹都给到时才动段号，
 * `miss` 保持原值，没给料时原样返回（含 null）——编排层各分支可以无脑调它。
 */

const paragraphs = ['新插入', '一', '二', '三']

test('没给段落文本：原样返回，不猜测', () => {
  assert.equal(
    resolveAnchorFromFingerprint(2, { savedFingerprint: sha256_128('三') }),
    2,
  )
})

test('没给指纹：原样返回', () => {
  assert.equal(resolveAnchorFromFingerprint(2, { paragraphTexts: paragraphs }), 2)
})

test('anchorIndex 为 null：保持 null（调用方自己决定退比例）', () => {
  assert.equal(
    resolveAnchorFromFingerprint(null, { savedFingerprint: sha256_128('三'), paragraphTexts: paragraphs }),
    null,
  )
})

test('段前插入一段：段号 2 → 3', () => {
  assert.equal(
    resolveAnchorFromFingerprint(2, { savedFingerprint: sha256_128('三'), paragraphTexts: paragraphs }),
    3,
  )
})

test('指纹找不到：保持原段号', () => {
  assert.equal(
    resolveAnchorFromFingerprint(2, { savedFingerprint: sha256_128('被改写'), paragraphTexts: paragraphs }),
    2,
  )
})

test('给错窗口：miss 仍保原段号，window 只影响搜索半径', () => {
  const distant = ['四', '五', '六', '七']
  assert.equal(
    resolveAnchorFromFingerprint(1, { savedFingerprint: sha256_128('七'), paragraphTexts: distant, window: 1 }),
    1,
  )
  assert.equal(
    resolveAnchorFromFingerprint(1, { savedFingerprint: sha256_128('七'), paragraphTexts: distant, window: 3 }),
    3,
  )
})
