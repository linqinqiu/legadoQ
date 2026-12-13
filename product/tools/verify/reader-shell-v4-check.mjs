#!/usr/bin/env node
// B3 判据（静态契约）：v4 面板「拖动改宽 / Escape 回退 / 窄窗单列」三条接线必须都在位。
//
// 为什么是静态断言而不是浏览器探针：这三条的真源是 `interaction/readerPanelState.ts` 的纯函数，
// 数值语义已由 `web/test/ReaderPanelState.test.ts` 逐条钉住（8 组）；浏览器探针需要造书源与
// 正文夹具（reader-progress-check 那套 600 行），为三条接线复制一套不划算。这里只防「接线被
// 静默拆掉」—— 常量、手柄、media 断点任一消失就红。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const state = read('product/web/src/features/reader/interaction/readerPanelState.ts')
assert.match(state, /READER_PANEL_W_MIN = 240/, '面板宽度下限应为 240')
assert.match(state, /READER_PANEL_W_MAX = 560/, '面板宽度上限应为 560')
assert.match(state, /READER_SPLIT_MIN_HOST = 960/, '分栏断点应为 960')
assert.match(state, /export function planPanelEscape/, 'Escape 规划函数应存在')

const screen = read('product/web/src/features/reader/ReaderScreen.tsx')
for (const needle of [
  'const [panelWidth, setPanelWidth]',
  'setPanelDrag({ startX: event.clientX, startWidth: panelWidth })',
  'fitPanelWidth(window.innerWidth, panelDrag.startWidth',
  'storePanelWidth(panelWidthRef.current)',
  "event.key === 'Escape' && panelDrag",
  'planPanelEscape({ dragging: true',
  'onPanelResizeStart={onPanelResizeStart}',
]) assert.ok(screen.includes(needle), `ReaderScreen 缺少接线：${needle}`)

const chrome = read('product/web/src/features/reader/ReaderChrome.tsx')
assert.match(chrome, /reader-panel-resize/, '拖动手柄未渲染')
assert.match(chrome, /onPointerDown=\{onPanelResizeStart\}/, '手柄未接 pointerdown')

const css = read('product/web/src/styles.css')
assert.match(css, /\.reader-desktop \.reader-panel-resize \{/, '手柄样式缺失')
assert.match(css, /@media \(max-width: 959px\) \{[\s\S]*?\.reader-desktop \.reader-drawer \{[\s\S]*?width: 100%/, '窄窗单列样式缺失')

console.log('reader-shell-v4-check: 3/3 PASS（拖动接线 / Escape 回退 / 窄窗单列）')
