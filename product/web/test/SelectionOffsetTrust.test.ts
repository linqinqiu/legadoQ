import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSelectionDraft, type SelectedRange, type SelectionContext } from '../src/features/reader/content/selectionDraft'

/**
 * 选区偏移的坐标空间（AUD-07 的判据）。
 *
 * `paragraphStarts` 是**转写前**的段落起点；`scriptMode !== 'off'` 时 DOM 里是转写后的文字，
 * 段内偏移属于转写空间。两者相加会整体跑偏，所以这种情况下只存段首（段号），
 * 段内位置由 `excerpt` 在高亮（`text.indexOf(excerpt)`）与重定位（`nearestOccurrence`）处找回。
 */

const RANGE: SelectedRange = {
  startParagraph: 1,
  endParagraph: 1,
  startOffsetInParagraph: 3,
  endOffsetInParagraph: 7,
  excerpt: '中英混合',
  x: 10,
  y: 20,
  ownerIndex: 0,
}

function context(extra: Partial<SelectionContext> = {}): SelectionContext {
  return {
    paragraphStarts: [0, 10, 40],
    chapterIndex: 0,
    chapters: [{ url: 'u0', title: 't0' }],
    sourceId: 's',
    bookUrl: 'b',
    bookName: 'n',
    ...extra,
  }
}

test('offsetTrusted 缺省：沿用「段首 + 段内偏移」（老行为不变）', () => {
  const built = buildSelectionDraft(RANGE, context())
  assert.ok(built)
  assert.equal(built.draft.startOffset, 13)
  assert.equal(built.selection.startOffset, 13)
})

test('offsetTrusted=false：只留段首，段内偏移不进库', () => {
  const built = buildSelectionDraft(RANGE, context({ offsetTrusted: false }))
  assert.ok(built)
  assert.equal(built.draft.startOffset, 10, '段首 = paragraphStarts[1]')
  assert.equal(built.draft.endOffset, 10 + RANGE.excerpt.length)
})

test('offsetTrusted=false 且跨段：终点按摘录长度收口，不跨到下一段起点', () => {
  const built = buildSelectionDraft(
    { ...RANGE, endParagraph: 2, endOffsetInParagraph: 5 },
    context({ offsetTrusted: false }),
  )
  assert.ok(built)
  assert.equal(built.draft.startOffset, 10)
  assert.equal(built.draft.endOffset, 10 + RANGE.excerpt.length)
})

test('offsetTrusted 缺省且跨段：终点仍取「终点段起点 + 段内偏移」', () => {
  const built = buildSelectionDraft({ ...RANGE, endParagraph: 2, endOffsetInParagraph: 5 }, context())
  assert.ok(built)
  assert.equal(built.draft.endOffset, 45)
})
