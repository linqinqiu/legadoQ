import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ColorTab } from '../src/features/reader/settingsPanel/ColorTab.js'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'

const render = (patch: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ColorTab, {
  settings: { ...defaultReaderSettings, ...patch },
  onChange: () => {},
} as never))

test('颜色页：笔记与划线有五档线型，默认选中底色', () => {
  const html = render()
  assert.ok(html.includes('笔记与划线'))
  for (const label of ['底色', '实线', '虚线', '波浪线', '双线']) assert.ok(html.includes(label), label)
  assert.match(html, /<button class="selected">底色<\/button>/)
})

test('颜色页：颜色默认是旧版琥珀色，空串显示跟随主题，选了颜色显示色值', () => {
  const initial = render()
  assert.ok(initial.includes('#f2b134'), '出厂值仍是旧琥珀色')
  assert.match(initial, /type="color"[^>]*value="#f2b134"/)

  const follow = render({ highlightColor: '' })
  assert.ok(follow.includes('跟随主题强调色'))
  const custom = render({ highlightColor: '#112233' })
  assert.ok(custom.includes('#112233'))
  assert.match(custom, /type="color"[^>]*value="#112233"/)
})
