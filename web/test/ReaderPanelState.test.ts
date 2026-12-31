import assert from 'node:assert/strict'
import test from 'node:test'
import {
  READER_PANEL_W_DEFAULT,
  READER_PANEL_W_KEY,
  clampPanelWidth,
  fitPanelWidth,
  invalidateEffectivePanelWidth,
  isPanelOpen,
  planPanelEscape,
  readEffectivePanelWidth,
  readStoredPanelWidth,
  resolveReaderLayout,
  storePanelWidth,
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
    planPanelEscape({ dragging: false, widthAtDragStart: 300, panels: ['toc', 'settings'] }),
    { type: 'close-panel', panel: 'settings' },
  )
  assert.deepEqual(
    planPanelEscape({ dragging: false, widthAtDragStart: 300, panels: [] }),
    { type: 'none' },
  )
})

// ---- 存储与生效宽度：用假 window 钉住「读脏值回落默认、写入夹取、缓存失效」 ----
//
// 注意：这里替换的是 `globalThis.window`，用完必须还原 —— 同一个测试进程里还有别的
// 用例会读 `window.localStorage`，漏还原会让它们成片红（踩过一次）。

type FakeWindow = { innerWidth: number; localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void } }

const realWindow = (globalThis as unknown as { window?: FakeWindow }).window

function withFakeWindow(innerWidth: number, stored: Record<string, string> = {}): void {
  const store = new Map<string, string>(Object.entries(stored))
  const fake: FakeWindow = {
    innerWidth,
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v) },
    },
  }
  ;(globalThis as unknown as { window: FakeWindow }).window = fake
  invalidateEffectivePanelWidth()
}

function restoreWindow(): void {
  if (realWindow === undefined) delete (globalThis as unknown as { window?: FakeWindow }).window
  else (globalThis as unknown as { window: FakeWindow }).window = realWindow
  invalidateEffectivePanelWidth()
}

test('读宽度：脏值回落 320，超范围被夹回 560', () => {
  try {
    withFakeWindow(1280, { [READER_PANEL_W_KEY]: 'abc' })
    assert.equal(readStoredPanelWidth(), 320)
    withFakeWindow(1280, { [READER_PANEL_W_KEY]: '999' })
    assert.equal(readStoredPanelWidth(), 560)
    withFakeWindow(1280, { [READER_PANEL_W_KEY]: '-10' })
    assert.equal(readStoredPanelWidth(), 320)
  } finally {
    restoreWindow()
  }
})

test('生效宽度：按宿主收一次，并缓存到 storePanelWidth 才刷新', () => {
  try {
    withFakeWindow(500, { [READER_PANEL_W_KEY]: '560' })
    assert.equal(readEffectivePanelWidth(), 484)
    storePanelWidth(300)
    assert.equal(readEffectivePanelWidth(), 300)
    assert.equal(readStoredPanelWidth(), 300)
  } finally {
    restoreWindow()
  }
})

test('isPanelOpen：v4 读栈，v3 回落单值', () => {
  assert.equal(isPanelOpen(['toc', 'settings'], 'settings', 'toc'), true)
  assert.equal(isPanelOpen(['toc', 'settings'], 'settings', 'settings'), true)
  assert.equal(isPanelOpen(undefined, 'toc', 'toc'), true)
  assert.equal(isPanelOpen(undefined, 'settings', 'toc'), false)
  assert.equal(isPanelOpen([], null, 'toc'), false)
})
