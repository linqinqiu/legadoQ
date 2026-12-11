import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSelectionDraft } from '../src/features/reader/content/selectionDraft'

/**
 * 划词 → 笔记草稿的算术判据（A5-2：从 `useReaderNotes.buildSelectionDraft` 抽出的纯函数）。
 *
 * 钉住三件事：① 偏移 = 段落起点 + 段内偏移（跨段要换终点段），不用像素；
 * ② 终点不早于起点（摘录被裁剪时以长度兜底）；③ 续接章的归属按容器声明的章号，
 * 不按锚点章 —— 一个正文容器可以挂两章，按锚点章记会把下一章的高亮挂错章。
 */

const book = {
  paragraphStarts: [0, 10, 25],
  chapterIndex: 3,
  chapters: [
    { url: 'u0', title: 't0' }, { url: 'u1', title: 't1' }, { url: 'u2', title: 't2' },
    { url: 'u3', title: 't3' }, { url: 'u4', title: 't4' }, { url: 'u5', title: 't5' },
  ],
  sourceId: 'src', bookUrl: 'book', bookName: '书',
}

const range = (over: Partial<Parameters<typeof buildSelectionDraft>[0]> = {}) => ({
  startParagraph: 1, endParagraph: 1,
  startOffsetInParagraph: 2, endOffsetInParagraph: 7,
  excerpt: '一二三四五', x: 120, y: 240, ownerIndex: 3,
  ...over,
})

test('buildSelectionDraft - 同段：偏移 = 段落起点 + 段内偏移', () => {
  const built = buildSelectionDraft(range(), book)!
  assert.equal(built.draft.startOffset, 12)
  assert.equal(built.draft.endOffset, 17)
  assert.equal(built.draft.chapterIndex, 3)
  assert.equal(built.draft.chapterUrl, 'u3')
})

test('buildSelectionDraft - 跨段：终点用终点段的起点，不沿用起点段', () => {
  const built = buildSelectionDraft(range({ endParagraph: 2, endOffsetInParagraph: 3 }), book)!
  assert.equal(built.draft.startOffset, 12)
  assert.equal(built.draft.endOffset, 28)
})

test('buildSelectionDraft - 终点早于起点时以摘录长度兜底', () => {
  const built = buildSelectionDraft(range({ startOffsetInParagraph: 0, endOffsetInParagraph: 2, excerpt: '一二三四五六七八九十' }), book)!
  assert.equal(built.draft.startOffset, 10)
  assert.equal(built.draft.endOffset, 20)
})

test('buildSelectionDraft - 续接上来的下一章按容器声明的章号归属，不按锚点章', () => {
  const built = buildSelectionDraft(range({ ownerIndex: 5 }), book)!
  assert.equal(built.draft.chapterIndex, 5)
  assert.equal(built.draft.chapterUrl, 'u5')
  assert.equal(built.selection.chapterTitle, 't5')
})

test('buildSelectionDraft - 章号不是有限数（Dataset 缺失）时回落当前章', () => {
  const built = buildSelectionDraft(range({ ownerIndex: Number.NaN }), book)!
  assert.equal(built.draft.chapterIndex, 3)
})

test('buildSelectionDraft - 选区快照字段与草稿一致，书标识原样带上', () => {
  const built = buildSelectionDraft(range(), book)!
  const { draft, selection } = built
  assert.equal(selection.excerpt, draft.excerpt)
  assert.equal(selection.startOffset, draft.startOffset)
  assert.equal(selection.endOffset, draft.endOffset)
  assert.equal(selection.chapterUrl, draft.chapterUrl)
  assert.equal(selection.x, 120)
  assert.equal(selection.y, 240)
  assert.equal(selection.sourceId, 'src')
  assert.equal(selection.bookUrl, 'book')
  assert.equal(selection.bookName, '书')
})

test('buildSelectionDraft - 空摘录 / 段落号非法 → null（与旧内联实现一致）', () => {
  assert.equal(buildSelectionDraft(range({ excerpt: '  ' }), book), null)
  assert.equal(buildSelectionDraft(range({ startParagraph: -1 }), book), null)
  assert.equal(buildSelectionDraft(range({ startParagraph: 2, endParagraph: 1 }), book), null)
})
