import test from 'node:test'
import assert from 'node:assert/strict'
import { typographySignature } from '../src/features/reader/hooks/useTypographyAnchor'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings'

/**
 * 排版签名的判据：它决定「改哪一项算重排、要不要还原落点」。
 *
 * 漏一项 = 读者被甩走（那一项改了却不还原）；多一项 = 无关改动触发一次无谓的落点还原。
 * 所以两边都要钉：排版项必须变，非排版项必须不变。
 */

const base = () => ({ ...defaultReaderSettings })

test('排版签名：十项排版参数任一变化都要换签名', () => {
  const patches: Record<string, unknown> = {
    fontSize: 26,
    lineHeight: 2.4,
    letterSpacing: 2,
    paragraphSpacing: 1.8,
    textIndent: 0,
    contentPadding: 120,
    maxWidth: 640,
    columnMode: 'double',
    font: 'hei',
    customFont: '霞鹜文楷',
  }
  for (const [key, value] of Object.entries(patches)) {
    const before = typographySignature(base())
    const after = typographySignature({ ...base(), [key]: value })
    assert.notEqual(after, before, `${key} 变了却没换签名 —— 改这一项不会还原落点`)
  }
})

test('排版签名：与排版无关的设置不许换签名', () => {
  const patches: Record<string, unknown> = {
    theme: 'dark',
    pageMode: 'paginate',
    pageAnim: 'cover',
    ttsSpeed: 1.5,
    scriptMode: 't2s',
    readerBgDim: 0.3,
  }
  for (const [key, value] of Object.entries(patches)) {
    const before = typographySignature(base())
    const after = typographySignature({ ...base(), [key]: value })
    assert.equal(after, before, `${key} 与排版无关，却触发了落点还原`)
  }
})

test('排版签名：同一份设置两次签名必须相等（渲染期比较靠它）', () => {
  assert.equal(typographySignature(base()), typographySignature(base()))
})
