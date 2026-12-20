import test from 'node:test'
import assert from 'node:assert/strict'
import type { BookSearchHit } from '../src/lib/api/types.js'
import {
  BOOK_SEARCH_SCOPE_STORAGE_KEY,
  filterBookSearchHits,
  parseBookSearchScope,
  readBookSearchScope,
  writeBookSearchScope,
} from '../src/features/reader/bookSearchScope.js'

const hit = (chapterIndex: number, offset: number): BookSearchHit => ({
  chapterUrl: `chapter-${chapterIndex}`,
  chapterIndex,
  title: `第 ${chapterIndex + 1} 章`,
  snippet: `命中 ${offset}`,
  offset,
})

test('范围筛选：全书保留后端顺序，当前章只保留本章命中', () => {
  const hits = [hit(0, 2), hit(1, 8), hit(1, 20), hit(3, 1)]

  assert.deepEqual(filterBookSearchHits(hits, 'all', 1), hits)
  assert.deepEqual(filterBookSearchHits(hits, 'chapter', 1), [hit(1, 8), hit(1, 20)])
  assert.deepEqual(filterBookSearchHits(hits, 'chapter', 2), [])
})

test('范围筛选：新数组不改写调用方持有的结果', () => {
  const hits = [hit(0, 2), hit(1, 8)]
  const filtered = filterBookSearchHits(hits, 'all', 0)
  filtered.pop()
  assert.equal(hits.length, 2)
})

test('范围记忆：合法值往返，缺省或脏值回落全书', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }

  assert.equal(readBookSearchScope(storage), 'all')
  writeBookSearchScope('chapter', storage)
  assert.equal(values.get(BOOK_SEARCH_SCOPE_STORAGE_KEY), 'chapter')
  assert.equal(readBookSearchScope(storage), 'chapter')
  assert.equal(parseBookSearchScope('down'), 'all')
  assert.equal(parseBookSearchScope(null), 'all')
})

test('范围记忆：存储读写抛错时回落全书且不影响检索', () => {
  const brokenRead = { getItem: () => { throw new Error('blocked') } }
  const brokenWrite = { setItem: () => { throw new Error('quota') } }

  assert.equal(readBookSearchScope(brokenRead), 'all')
  assert.doesNotThrow(() => writeBookSearchScope('chapter', brokenWrite))
})
