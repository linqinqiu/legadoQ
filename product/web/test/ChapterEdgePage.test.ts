import assert from 'node:assert'
import { test } from 'node:test'
import { chapterEdgePage } from '../src/features/reader/core/chapterEdgePage.ts'

const starts: Array<readonly [number, { chapterIndex: number }]> = [[0, { chapterIndex: 0 }], [1, { chapterIndex: 1 }], [2, { chapterIndex: 1 }], [3, { chapterIndex: 1 }], [4, { chapterIndex: 2 }]]

test('本章第一页是最小页号，最后页是最大页号', () => {
  assert.equal(chapterEdgePage(starts, 1, 'start'), 1)
  assert.equal(chapterEdgePage(starts, 1, 'end'), 3)
})

test('只挂了一页的章两头都是同一页', () => {
  assert.equal(chapterEdgePage(starts, 2, 'start'), 4)
  assert.equal(chapterEdgePage(starts, 2, 'end'), 4)
})

test('页表里没有这一章时返回 null（交给调用方保持原地）', () => {
  assert.equal(chapterEdgePage(starts, 9, 'start'), null)
  assert.equal(chapterEdgePage([], 0, 'end'), null)
})
