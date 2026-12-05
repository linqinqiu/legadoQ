// 抬手判定：早退、关抽屉、按屏翻、点击分区，四个分支各钉一条。
import test from 'node:test'
import assert from 'node:assert/strict'
import { planPointerUp } from '../src/features/reader/interaction/pointerUpPlan.js'
import { DEFAULT_MAPS } from '../src/features/reader/interaction/tapZones.js'

const RECT = { left: 0, top: 0, width: 300, height: 600 }
const base = {
  start: { x: 150, y: 300, target: 'body', hadSelection: false },
  end: { x: 150, y: 300, target: 'body' },
  button: 0,
  interactiveAtEnd: false,
  interactiveAtStart: false,
  drawerOpen: false,
  paginate: true,
  tapZones: DEFAULT_MAPS,
  rect: RECT,
} as const

test('抬手：没有按下记录就不动', () => {
  assert.deepEqual(planPointerUp({ ...base, start: null }), { type: 'ignore' })
})

test('抬手：右键不算翻页，整支忽略', () => {
  assert.deepEqual(planPointerUp({ ...base, button: 2 }), { type: 'ignore' })
})

test('抬手：按下时已经选着字，抬手不当点击', () => {
  assert.deepEqual(planPointerUp({ ...base, start: { ...base.start, hadSelection: true } }), { type: 'ignore' })
})

test('抬手：抽屉开着只关抽屉，不顺手翻页', () => {
  const plan = planPointerUp({ ...base, drawerOpen: true, end: { x: 290, y: 300, target: 'body' } })
  assert.deepEqual(plan, { type: 'close-drawer' })
})

test('抬手：分页模式向左滑是下一页，向右滑是上一页', () => {
  assert.deepEqual(planPointerUp({ ...base, end: { x: 60, y: 300, target: 'body' } }), { type: 'turn', direction: 'next' })
  assert.deepEqual(planPointerUp({ ...base, end: { x: 250, y: 300, target: 'body' } }), { type: 'turn', direction: 'prev' })
})

test('抬手：分页模式点右侧三分之一是下一页', () => {
  const plan = planPointerUp({ ...base, start: { x: 272, y: 300, target: 'body', hadSelection: false }, end: { x: 280, y: 300, target: 'body' } })
  assert.deepEqual(plan, { type: 'tap', action: 'next' })
})

test('抬手：滚动模式画横线分上下段，点下方是下一段', () => {
  const plan = planPointerUp({ ...base, paginate: false, start: { x: 150, y: 552, target: 'body', hadSelection: false }, end: { x: 150, y: 560, target: 'body' } })
  assert.deepEqual(plan, { type: 'tap', action: 'next' })
})

test('抬手：滚动模式拖动（超过点击阈值）不算点击', () => {
  assert.deepEqual(planPointerUp({ ...base, paginate: false, start: { x: 150, y: 300, target: 'body', hadSelection: false }, end: { x: 152, y: 380, target: 'body' } }), { type: 'ignore' })
})
