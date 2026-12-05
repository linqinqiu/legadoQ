// 标记快捷条的几何夹取：选区居中偏好上方，贴边收进视口，上方放不下就翻到下方。
import test from 'node:test'
import assert from 'node:assert/strict'
import { placeMarkingMenu } from '../src/features/reader/interaction/markingMenuPlacement.js'

const VIEW = { width: 800, height: 600 }
const MENU = { width: 200, height: 40 }

test('快捷条：居中对齐选区中心，摆在选区上方 8px', () => {
  const p = placeMarkingMenu({ x: 400, y: 300, ...MENU }, VIEW)
  assert.deepEqual(p, { left: 300, top: 252 })
})

test('快捷条：选区贴右边时收进视口，不越界', () => {
  const p = placeMarkingMenu({ x: 780, y: 300, ...MENU }, VIEW)
  assert.equal(p.left, 800 - 200 - 8)
})

test('快捷条：上方放不下就翻到选区下方', () => {
  const p = placeMarkingMenu({ x: 400, y: 20, ...MENU }, VIEW)
  assert.equal(p.top, 20 + 40 + 8)
})

test('快捷条：选区贴底部时仍优先摆上方，且整体不越出视口', () => {
  const p = placeMarkingMenu({ x: 400, y: 590, width: 200, height: 300 }, VIEW)
  assert.equal(p.top, 282)                     // 590-300-8，上沿仍在视口内
  assert.ok(p.top + 300 <= 600)
})

test('快捷条：视口比快捷条还窄时退回边距，不出现负数', () => {
  const p = placeMarkingMenu({ x: 10, y: 10, width: 900, height: 40 }, { width: 400, height: 300 })
  assert.equal(p.left, 8)   // 宽度放不下时贴左边距
  assert.equal(p.top, 58)   // 上方放不下，翻到选区下方
})
