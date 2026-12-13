import assert from 'node:assert/strict'
import test from 'node:test'

import { bookKey } from '../src/lib/bookKey.ts'

test('bookKey：同一本书两次拼出来同一个键', () => {
  assert.equal(bookKey('src1', 'https://a/b'), bookKey('src1', 'https://a/b'))
})

test('bookKey：同 URL 不同书源、同书源不同 URL 都是不同键', () => {
  assert.notEqual(bookKey('src1', 'u'), bookKey('src2', 'u'))
  assert.notEqual(bookKey('src1', 'u1'), bookKey('src1', 'u2'))
})

test('bookKey：分隔符是 NUL，不会和 URL/书源 id 里的 `:` `|` 混起来', () => {
  assert.equal(bookKey('a:b', 'c:d'), 'a:b\u0000c:d')
  // 没有 NUL 分隔时 (a:b, c) 和 (a, b:c) 会撞成同一个字符串；这里不会。
  assert.notEqual(bookKey('a:b', 'c'), bookKey('a', 'b:c'))
})
