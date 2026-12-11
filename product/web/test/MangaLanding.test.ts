import test from 'node:test'
import assert from 'node:assert/strict'
import { planMangaLanding, type MangaLandingInput } from '../src/features/reader/content/mangaLanding'

const pages = [{ url: 'a', paragraph: 0 }, { url: 'b', paragraph: 1 }, { url: 'c', paragraph: 2 }]
const base: MangaLandingInput = {
  isMangaMode: true, chapterUrl: 'c3', chapterIndex: 3, restoredUrl: '', target: null,
  pages, paragraphStarts: [0, 10, 20], saved: null,
}

test('非漫画模式归零', () => {
  assert.deepEqual(planMangaLanding({ ...base, isMangaMode: false }), { kind: 'reset' })
})

test('同一章正文重取不跳回第一张', () => {
  assert.deepEqual(planMangaLanding({ ...base, restoredUrl: 'c3', target: 'last' }), { kind: 'keep' })
})

test('还没有图时不动', () => {
  assert.deepEqual(planMangaLanding({ ...base, pages: [] }), { kind: 'keep' })
})

test('往回跨章落末张，往前跨章落首张，且优先于存档', () => {
  const saved = { chapterIndex: 3, charOffset: 15 }
  assert.deepEqual(planMangaLanding({ ...base, target: 'last', saved }), { kind: 'land', index: 2, restoredUrl: 'c3' })
  assert.deepEqual(planMangaLanding({ ...base, target: 'first', saved }), { kind: 'land', index: 0, restoredUrl: 'c3' })
})

test('存档指向本章按偏移恢复，别章存档不用', () => {
  assert.equal((planMangaLanding({ ...base, saved: { chapterIndex: 3, charOffset: 15 } }) as { index: number }).index, 1)
  assert.equal((planMangaLanding({ ...base, saved: { chapterIndex: 2, charOffset: 15 } }) as { index: number }).index, 0)
  assert.equal((planMangaLanding({ ...base, saved: { chapterIndex: 3, charOffset: null } }) as { index: number }).index, 0)
})
