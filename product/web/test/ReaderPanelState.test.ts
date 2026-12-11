import assert from 'node:assert/strict'
import test from 'node:test'
import {
  READER_PANEL_W_DEFAULT,
  clampPanelWidth,
  fitPanelWidth,
  planPanelEscape,
  resolveReaderLayout,
  togglePanel,
} from '../src/features/reader/interaction/readerPanelState'

test('布局：960 起分栏，小于 960 退化单列', () => {
  assert.equal(resolveReaderLayout(1280), 'split')
  assert.equal(resolveReaderLayout(1024), 'split')
  assert.equal(resolveReaderLayout(960), 'split')
  assert.equal(resolveReaderLayout(959), 'single')
  assert.equal(resolveReaderLayout(375), 'single')
  assert.equal(resolveReaderLayout(Number.NaN), 'split')
})

test('宽度 clamp：240–560，非法值回落默认 320', () => {
  assert.equal(READER_PANEL_W_DEFAULT, 320)
  assert.equal(clampPanelWidth(100), 240)
  assert.equal(clampPanelWidth(900), 560)
  assert.equal(clampPanelWidth(320.6), 321)
  assert.equal(clampPanelWidth(Number.NaN), 320)
  assert.equal(clampPanelWidth(Number.POSITIVE_INFINITY), 320)
  assert.equal(clampPanelWidth(0), 320)
  assert.equal(clampPanelWidth(-40), 320)
})

test('实际宽度不超过 host-16：宿主要比 240 还窄时允许低于下限', () => {
  assert.equal(fitPanelWidth(1280, 560), 560)
  assert.equal(fitPanelWidth(1280, 600), 560)
  assert.equal(fitPanelWidth(700, 560), 560)
  assert.equal(fitPanelWidth(500, 560), 484)
  assert.equal(fitPanelWidth(200, 560), 184)
  assert.equal(fitPanelWidth(Number.NaN, 400), 400)
})

test('面板是集合不是互斥枚举：可并存、可分别关闭、保持顺序', () => {
  assert.deepEqual(togglePanel([], 'toc'), ['toc'])
  assert.deepEqual(togglePanel(['toc'], 'settings'), ['toc', 'settings'])
  assert.deepEqual(togglePanel(['toc', 'settings'], 'toc'), ['settings'])
  assert.deepEqual(togglePanel(['toc'], 'toc'), [])
})

test('Escape：拖拽中先收手（回退到拖动前宽度），否则关最上面那个面板', () => {
  assert.deepEqual(
    planPanelEscape({ dragging: true, widthAtDragStart: 300, panels: ['toc'] }),
    { type: 'revert-width', width: 300 },
  )
  assert.deepEqual(
    planPanelEscape({ dragging: false, widthAtDragStart: 300, panels: ['toc', 'notes'] }),
    { type: 'close-panel', panel: 'notes' },
  )
  assert.deepEqual(
    planPanelEscape({ dragging: false, widthAtDragStart: 300, panels: [] }),
    { type: 'none' },
  )
})
