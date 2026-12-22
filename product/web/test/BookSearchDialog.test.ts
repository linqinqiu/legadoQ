// 「搜索本书」弹层（`dialogs/BookSearchDialog`）：SSR 固定外壳/初始态/防呆文案。
// 检索与跳由真浏览器门禁覆盖（`reader-interaction-check.mjs` ⑦⑧），这里不触发网络。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BookSearchDialog } from '../src/features/reader/dialogs/BookSearchDialog.js'

const SRC = path.resolve(import.meta.dirname, '../src')

const render = () => renderToStaticMarkup(createElement(BookSearchDialog, {
  sourceId: 'loc_book',
  bookUrl: 'local://probe',
  currentChapterIndex: 2,
  onJump: () => {},
  onClose: () => {},
} as never))

test('搜索本书弹层：外壳是可关闭的对话框，初始就提示输入关键词', () => {
  const html = render()
  assert.match(html, /class="overlay-backdrop"/)
  assert.match(html, /role="dialog"/)
  assert.match(html, /aria-modal="true"/)
  assert.match(html, /aria-label="搜索本书"/)
  assert.match(html, /class="dialog-shell size-m reader-book-search"/)
  assert.ok(html.includes('只在已离线缓存的章节正文里检索'), '说清「没缓存搜不到」的边界')
  assert.ok(html.includes('输入关键词开始检索。'), '初始态一条提示')
  assert.ok(!html.includes('reader-book-search-item'), '没检索前不该有命中列表项')
})

test('搜索本书弹层：输入框是 search 类型且带占位文案', () => {
  const html = render()
  assert.match(html, /<input[^>]*type="search"[^>]*\/>/)
  assert.ok(html.includes('输入关键词，回车或停顿即检索'))
})

test('搜索本书弹层：未检索时既不算「检索中」也不算「没有命中」', () => {
  const html = render()
  assert.ok(!html.includes('检索中…'))
  assert.ok(!html.includes('没有命中'))
})

test('搜索本书弹层：默认全书，并提供当前章范围', () => {
  const html = render()
  assert.match(html, /role="group"[^>]*aria-label="检索范围"/)
  assert.match(html, /aria-pressed="true">全书<\/button>/)
  assert.match(html, /aria-pressed="false">当前章<\/button>/)
})

test('搜索本书：换词会中止上一发，旧结果不再盖回新词', () => {
  // 判据看实现（行为要真浏览器才能触发）——这条竞态以前只在注释里承诺，代码没做。
  const src = fs.readFileSync(path.join(SRC, 'features/reader/dialogs/BookSearchDialog.tsx'), 'utf8')
  assert.match(src, /bookSearch\.run\(sourceId, bookUrl, debounced, controller\.signal\)/,
    '搜索请求要带中止信号')
  assert.match(src, /if \(controller\.signal\.aborted\) return/, 'aborted 后不再落状态')
  assert.match(src, /window\.clearTimeout\(handle\); controller\.abort\(\)/, '换词/卸载要中止上一发')
})
