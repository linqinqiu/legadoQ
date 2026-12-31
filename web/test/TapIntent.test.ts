import assert from 'node:assert/strict'
import test from 'node:test'
import { tapIntent } from '../src/features/reader/interaction/tapIntent.ts'

const paginate = { paginate: true, atTop: false, atBottom: false }
const scroll = { paginate: false, atTop: false, atBottom: false }

test('分页模式两侧直接翻页，不做滚动', () => {
  assert.equal(tapIntent('next', paginate), 'page-next')
  assert.equal(tapIntent('previous', paginate), 'page-prev')
})

test('滚动模式贴边才换章：贴顶上一章、贴底下一章', () => {
  assert.equal(tapIntent('previous', { ...scroll, atTop: true }), 'chapter-prev')
  assert.equal(tapIntent('next', { ...scroll, atBottom: true }), 'chapter-next')
})

test('滚动模式在中间时是滚一屏，不是换章', () => {
  assert.equal(tapIntent('previous', scroll), 'scroll-prev')
  assert.equal(tapIntent('next', scroll), 'scroll-next')
})

test('漫画按屏翻：即使 pageMode 是滚动也返回翻页', () => {
  // 漫画由调用方把 paginate 传 true（pageMode==='paginate' || isMangaMode）
  assert.equal(tapIntent('next', paginate), 'page-next')
})

test('toggle / toc / settings / none 各归各的意图', () => {
  assert.equal(tapIntent('toggle', scroll), 'toggle-toolbars')
  assert.equal(tapIntent('toc', scroll), 'drawer-toc')
  assert.equal(tapIntent('settings', scroll), 'drawer-settings')
  assert.equal(tapIntent('none', scroll), 'none')
})
