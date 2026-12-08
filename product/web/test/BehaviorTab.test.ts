// 「行为」设置页（`settingsPanel/BehaviorTab`）：SSR 钉住三组条件渲染与选中态。
// 真正的写入由 `ReaderSettingsPanel.test.ts` 与门禁（设置抽屉）覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BehaviorTab } from '../src/features/reader/settingsPanel/BehaviorTab.js'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'

const render = (patch: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(BehaviorTab, {
  settings: { ...defaultReaderSettings, ...patch },
  onChange: () => {},
} as never))

test('行为页：翻页方式与自动翻页始终在，选中态跟着设置走', () => {
  const html = render()
  assert.ok(html.includes('翻页方式'))
  assert.ok(html.includes('连续滚动') && html.includes('平移分页'))
  assert.ok(html.includes('自动翻页'))
  for (const label of ['关', '10 秒', '20 秒', '30 秒', '60 秒']) assert.ok(html.includes(label), label)
  // 默认滚动模式：连续滚动带 selected。
  assert.match(html, /<button class="selected">连续滚动<\/button>/)
})

test('行为页：滚动模式不显示翻页动画（没有页可翻）', () => {
  const html = render({ pageMode: 'scroll' })
  assert.ok(!html.includes('翻页动画'))
  assert.ok(!html.includes('平移过渡'))
})

test('行为页：分页模式才出现动画四选一，默认选中平移过渡', () => {
  const html = render({ pageMode: 'paginate' })
  assert.ok(html.includes('翻页动画'))
  for (const label of ['平移过渡', '覆盖', '淡化', '无动画']) assert.ok(html.includes(label), label)
  assert.match(html, /<button class="selected">平移过渡<\/button>/)
})

test('行为页：漫画单页开/关恒在，双页与方向只在开了单页后出现', () => {
  const off = render({ mangaSinglePage: false })
  assert.ok(off.includes('漫画单图'))
  assert.ok(!off.includes('漫画双页'))
  const on = render({ mangaSinglePage: true })
  assert.ok(on.includes('漫画双页'))
  assert.ok(!on.includes('双页顺序'), '双页没开时不显示方向')
  const spread = render({ mangaSinglePage: true, mangaSpread: true, mangaDirection: 'rtl' })
  assert.ok(spread.includes('双页顺序'))
  for (const label of ['从左到右', '从右到左']) assert.ok(spread.includes(label), label)
  assert.match(spread, /<button class="selected">从右到左<\/button>/, 'rtl 时从右往左高亮')
})

test('行为页：自动翻页关了不显示方式；开了默认整页，可切连续', () => {
  const off = render({ autoPageTurnSeconds: 0 })
  assert.ok(!off.includes('自动翻页方式'))
  const on = render({ autoPageTurnSeconds: 10 })
  assert.ok(on.includes('自动翻页方式'))
  assert.match(on, /<button class="selected">整页<\/button>/)
  const continuous = render({ autoPageTurnSeconds: 10, autoTurnMode: 'continuous' })
  assert.match(continuous, /<button class="selected">连续<\/button>/)
})
