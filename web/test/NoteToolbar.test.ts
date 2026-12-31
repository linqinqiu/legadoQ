// 笔记浮层（`notes/NoteToolbar`）：SSR 钉住新建/编辑两态与按钮齐备。
// 选中、Esc、保存写入由门禁 `note-check.mjs` 覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NoteToolbar, type NoteDraft } from '../src/features/reader/notes/NoteToolbar.js'

const draft = (patch: Partial<NoteDraft> = {}): NoteDraft => ({
  id: null, chapterIndex: 0, chapterUrl: 'https://probe.invalid/1.html',
  startOffset: 10, endOffset: 20, excerpt: '这一句写得足够长', text: '', x: 120, y: 240,
  ...patch,
})
const render = (patch: Partial<NoteDraft> = {}) => renderToStaticMarkup(createElement(NoteToolbar, {
  draft: draft(patch), onChangeText: () => {}, onSave: () => {}, onRemove: () => {}, onDismiss: () => {},
} as never))

test('笔记浮层：新建时只给备注框、保存与取消，不显示摘录和删除', () => {
  const html = render()
  assert.match(html, /class="reader-note-toolbar" style="left:120px;top:240px"/)
  assert.match(html, /role="dialog" aria-label="笔记"/)
  assert.ok(html.includes('placeholder="写点备注（留空就只划线）"'))
  assert.ok(html.includes('aria-label="备注"'))
  assert.ok(html.includes('保存') && html.includes('取消'))
  assert.ok(!html.includes('删除'), '新建没有可删的')
  assert.ok(!html.includes('reader-note-excerpt'), '新建不显示摘录')
})

test('笔记浮层：编辑已有高亮时显示摘录与删除', () => {
  const html = render({ id: 9, text: '我的想法' })
  assert.ok(html.includes('这一句写得足够长'))
  assert.match(html, /class="reader-note-excerpt"/)
  assert.ok(html.includes('删除'))
  assert.ok(html.includes('value="我的想法"'), '备注内容回填')
})
