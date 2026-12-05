// 「笔记」面板（`notes/NotesPanel`）：SSR 钉住空态、计数、书签徽标、导出/加书签按钮的有无。
// 类型筛选与跳转由真浏览器门禁（`note-check.mjs` 19–22 条）覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NotesPanel } from '../src/features/reader/notes/NotesPanel.js'
import type { BookNote } from '../src/lib/api/types.js'

const mark: BookNote = {
  id: 1, sourceId: 'loc_book', bookUrl: 'local://probe', bookName: '交互探针',
  chapterUrl: 'local://probe#0', chapterIndex: 0, startOffset: 10, endOffset: 24,
  excerpt: '这一句写得足够长', note: '我的想法', createdAt: Date.parse('2026-12-05T00:00:00Z'), updatedAt: Date.parse('2026-12-05T00:00:00Z'),
}
const bookmark: BookNote = { ...mark, id: 2, bookmark: true, excerpt: '第一章', note: '' }
const stale: BookNote = { ...mark, id: 3, stale: true }

const render = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(NotesPanel, props as never))

test('笔记面板：没有笔记时给出可操作的引导，而不是空白列表', () => {
  const html = render({ notes: [], onJump: () => {} })
  assert.match(html, /role="tablist" aria-label="笔记类型"/)
  assert.ok(html.includes('这本书还没有笔记'), '空态告诉用户怎么产生笔记')
  assert.ok(html.includes('全部') && html.includes('划线') && html.includes('书签'))
  assert.ok(!html.includes('reader-notes-actions'), '没有 meta/书签回调时不显示动作行')
})

test('笔记面板：划线带想法与章号，书签带徽标', () => {
  // 计数行和动作行同生同灭：给 onBookmarkHere 才会出现「共 N 条」。
  const html = render({ notes: [mark, bookmark], onJump: () => {}, onBookmarkHere: () => {} })
  assert.ok(html.includes('这一句写得足够长'))
  assert.ok(html.includes('我的想法'))
  assert.ok(html.includes('第 1 章'))
  assert.ok(html.includes('reader-note-badge">书签<'), '书签项有徽标')
  assert.ok(html.includes('共 2 条'))
})

test('笔记面板：原文变动过的笔记标注「位置可能不准」', () => {
  const html = render({ notes: [stale], onJump: () => {} })
  assert.ok(html.includes('原文已变，位置可能不准'))
})

test('笔记面板：给 meta 才出现两个导出入口，给回调才出现加书签', () => {
  const html = render({
    notes: [mark], onJump: () => {},
    meta: { sourceId: 'loc_book', bookUrl: 'local://probe', bookName: '笔记探针' },
    onBookmarkHere: () => {},
  })
  assert.ok(html.includes('在当前位置加书签'))
  assert.ok(html.includes('导出 Markdown') && html.includes('导出纯文本'))
  assert.ok(html.includes('服务端按章序生成'), '导出说明写清生成位置')
})

test('笔记面板：有笔记但没 meta 时不显示导出按钮（别处复用清单的场景）', () => {
  const html = render({ notes: [mark], onJump: () => {}, onBookmarkHere: () => {} })
  assert.ok(html.includes('在当前位置加书签'))
  assert.ok(!html.includes('导出 Markdown'))
})
