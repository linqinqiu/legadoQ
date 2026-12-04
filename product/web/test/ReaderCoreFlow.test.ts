import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWindow, windowIndexOf } from '../src/features/reader/core/flow'

const a = { url: 'https://a/1', title: '第一章' }
const b = { url: 'https://a/2', title: '第二章' }
const c = { url: 'https://a/3', title: '第三章' }

test('窗口按 head → current → tail 拼接，顺序即 DOM 顺序', () => {
  assert.deepEqual(buildWindow({ head: [a], current: b, tail: [c] }), [a, b, c])
})

test('空槽被丢掉：没有锚点章时只剩前后段，不占位', () => {
  assert.deepEqual(buildWindow({ head: [a], current: null, tail: [c] }), [a, c])
  assert.deepEqual(buildWindow({ head: [null, a], current: b, tail: [undefined, c] }), [a, b, c])
})

test('只有锚点章也是合法窗口（单章书/刚打开）', () => {
  assert.deepEqual(buildWindow({ head: [], current: a, tail: [] }), [a])
  assert.deepEqual(buildWindow({ head: [], current: null, tail: [] }), [])
})

test('拼接不修改入参', () => {
  const head = [a]
  const tail = [c]
  buildWindow({ head, current: b, tail })
  assert.deepEqual(head, [a])
  assert.deepEqual(tail, [c])
})

test('windowIndexOf 按引用取下标，缺失返回 -1 而不是 0', () => {
  const window = buildWindow({ head: [a], current: b, tail: [c] })
  assert.equal(windowIndexOf(window, b), 1)
  assert.equal(windowIndexOf(window, { url: 'https://a/2', title: '第二章' }), -1)
  assert.equal(windowIndexOf(window, null), -1)
})
