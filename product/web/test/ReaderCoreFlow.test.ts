import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWindow, normalizeEntryWindow, windowIndexOf } from '../src/features/reader/core/flow'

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

test('换章中的旧 head 与旧 tail 按锚点下标裁掉，且按 URL 去重', () => {
  const lookup = { entryOf: (item: typeof a) => item, indexOf: (item: typeof a) => Number(item.url.slice(-1)) - 1, keyOf: (item: typeof a) => item.url }
  // goToChapter 已把锚点切到第二章，但旧 head（第二章引用）与旧 tail（第二章引用）还没清。
  const staleAhead = { ...b }
  const staleBehind = { ...b }
  assert.deepEqual(
    normalizeEntryWindow({ head: [staleAhead], current: a, tail: [b, c] }, lookup),
    { head: [], current: a, tail: [b, c] },
  )
  assert.deepEqual(
    normalizeEntryWindow({ head: [a], current: b, tail: [staleBehind, c] }, lookup),
    { head: [a], current: b, tail: [c] },
  )
})

test('换章窗口即使两边重叠，拼接顺序也绝不倒退', () => {
  const lookup = { entryOf: (item: typeof a) => item, indexOf: (item: typeof a) => Number(item.url.slice(-1)) - 1, keyOf: (item: typeof a) => item.url }
  const normalized = normalizeEntryWindow({ head: [c], current: b, tail: [a, b, c] }, lookup)
  assert.deepEqual(buildWindow(normalized), [b, c])
})
