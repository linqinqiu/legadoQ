// 正文里的划线高亮（`NoteHighlights.renderNoteHighlights`）：纯函数，SSR 直接看切分结果。
// 点击/浮层由真浏览器门禁覆盖（`note-check.mjs` 高亮与跳回判据）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderNoteHighlights } from '../src/features/reader/NoteHighlights.js'
import type { BookNote } from '../src/lib/api/types.js'

const at = (patch: Partial<BookNote> = {}): BookNote => ({
  id: 1, sourceId: 'loc_book', bookUrl: 'local://probe', bookName: '交互探针',
  chapterUrl: 'local://probe#1', chapterIndex: 1,
  startOffset: 0, endOffset: 4, excerpt: '丙丁', note: '',
  createdAt: Date.parse('2026-12-05T00:00:00Z'), updatedAt: Date.parse('2026-12-05T00:00:00Z'), ...patch,
})
const draw = (text: string, notes: BookNote[], ownerIndex = 1) => {
  const nodes = renderNoteHighlights(text, ownerIndex, notes, () => {})
  return nodes ? renderToStaticMarkup(createElement('span', null, nodes)) : null
}

test('划线高亮：没有笔记时返回 null，不包任何元素', () => {
  assert.equal(renderNoteHighlights('甲乙丙丁', 1, [], () => {}), null)
})

test('划线高亮：书签不画底纹，其余章与对不上的摘录也跳过', () => {
  assert.equal(draw('甲乙丙丁', [at({ bookmark: true })]), null)
  assert.equal(draw('甲乙丙丁', [at({ chapterIndex: 2 })]), null)
  assert.equal(draw('甲乙丙丁', [at({ excerpt: '戊己' })]), null)
})

test('划线高亮：命中摘录就切成三段并标 id 与兜底 title', () => {
  const html = draw('甲乙丙丁戊', [at()])
  assert.ok(html)
  assert.match(html, /甲/)
  assert.match(html, /<mark class="reader-note-highlight" data-note-id="1" title="划线">丙丁<\/mark>/)
  assert.match(html, /戊/)
})

test('划线高亮：带想法的划线加 has-note，title 用想法正文', () => {
  const html = draw('甲乙丙丁', [at({ note: '这里在说丙丁' })])
  assert.ok(html)
  assert.match(html, /class="reader-note-highlight has-note"/)
  assert.match(html, /title="这里在说丙丁"/)
})

test('划线高亮：重叠的第二条跳过，保留先到的那条', () => {
  const html = draw('甲乙丙丁', [at(), at({ id: 2, excerpt: '乙丙' })])
  assert.ok(html)
  assert.equal((html.match(/<mark/g) ?? []).length, 1)
  assert.match(html, /data-note-id="1"/)
})

test('划线高亮：多条不重叠时按出现顺序切分', () => {
  const html = draw('甲乙丙丁戊己', [at({ id: 3, excerpt: '戊己' }), at({ id: 4, excerpt: '甲乙' })])
  assert.ok(html)
  const order = [...html.matchAll(/data-note-id="(\d+)"/g)].map(match => match[1])
  assert.deepEqual(order, ['4', '3'])
})
