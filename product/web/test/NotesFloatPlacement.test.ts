import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampNotesFloat,
  defaultNotesFloat,
  NOTES_FLOAT_MARGIN,
  NOTES_FLOAT_MAX_WIDTH,
  NOTES_FLOAT_MIN_WIDTH,
  shouldFloatNotes,
} from '../src/features/reader/notes/floatPlacement'

const vp = { width: 1280, height: 800 }

test('夹取：越界回边距内，宽高不动', () => {
  const r = clampNotesFloat({ x: -50, y: -60, width: 300, height: 200 }, vp)
  assert.deepEqual(r, { x: NOTES_FLOAT_MARGIN, y: NOTES_FLOAT_MARGIN, width: 300, height: 200 })
  const r2 = clampNotesFloat({ x: 5000, y: 5000, width: 300, height: 200 }, vp)
  assert.equal(r2.x, vp.width - 300 - NOTES_FLOAT_MARGIN)
  assert.equal(r2.y, vp.height - 200 - NOTES_FLOAT_MARGIN)
})

test('夹取：矩形比视口还大时贴左上，至少能看见', () => {
  const r = clampNotesFloat({ x: 100, y: 100, width: 2000, height: 2000 }, vp)
  assert.equal(r.x, NOTES_FLOAT_MARGIN)
  assert.equal(r.y, NOTES_FLOAT_MARGIN)
})

test('默认落点：右下角且在视口内', () => {
  const r = defaultNotesFloat(vp, 400)
  assert.ok(r.x >= NOTES_FLOAT_MARGIN && r.x + r.width <= vp.width - NOTES_FLOAT_MARGIN + 1)
  assert.ok(r.y >= NOTES_FLOAT_MARGIN && r.y + r.height <= vp.height - NOTES_FLOAT_MARGIN + 1)
  assert.ok(r.width >= NOTES_FLOAT_MIN_WIDTH && r.width <= NOTES_FLOAT_MAX_WIDTH)
})

test('默认宽度在极窄/极宽视口都不越界', () => {
  const narrow = defaultNotesFloat({ width: 700, height: 600 }, 300)
  assert.equal(narrow.width, NOTES_FLOAT_MIN_WIDTH)
  const wide = defaultNotesFloat({ width: 3000, height: 2000 }, 300)
  assert.equal(wide.width, NOTES_FLOAT_MAX_WIDTH)
})

test('浮动条件：只有 v4 + 宽屏 + 滚动模式才浮，其余退回抽屉', () => {
  assert.equal(shouldFloatNotes('v4', vp, 'scroll'), true)
  assert.equal(shouldFloatNotes('v3', vp, 'scroll'), false)
  assert.equal(shouldFloatNotes('v4', { width: 900, height: 800 }, 'scroll'), false)
  assert.equal(shouldFloatNotes('v4', vp, 'paginate'), false)
})
