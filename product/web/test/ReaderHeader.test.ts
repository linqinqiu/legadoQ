// 阅读器顶部回退工具栏（`ReaderHeader`）：SSR 钉住章节边界禁用、朗读键三态与置灰、按钮排映射。
// 点击行为由真浏览器门禁覆盖（`.reader-header` 在 MD3 界面里默认不出现）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReaderHeader } from '../src/features/reader/ReaderHeader.js'

const base = {
  bookName: '笔记探针', chapterIndex: 1, totalChapters: 5,
  menuItems: ['settings', 'fullscreen', 'tts'] as const,
  isFullscreen: false, mediaDisabled: false, ttsActive: false, ttsPlayState: 'idle' as const,
  onBack: () => {}, onToggleToc: () => {}, onPrevChapter: () => {}, onNextChapter: () => {},
  onToggleSettings: () => {}, onToggleFullscreen: () => {}, onToggleTts: () => {},
  onResetTtsBar: () => {}, onToggleBookmark: () => {},
}
const render = (patch: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ReaderHeader, { ...base, ...patch } as never))
const disabledOf = (html: string, label: string) => {
  const tag = (html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`)) ?? [''])[0]
  return tag.includes('disabled')
}

test('顶部工具栏：书名与固定动作齐全，章节按钮不越界时都可点', () => {
  const html = render()
  assert.match(html, /class="reader-header" data-testid="reader-header"/)
  for (const label of ['返回书架', '目录', '上一章', '下一章', '书签']) assert.ok(html.includes(`aria-label="${label}"`), label)
  assert.ok(html.includes('>笔记探针</strong>'), '书名在顶栏中间')
  assert.equal(disabledOf(html, '上一章'), false)
  assert.equal(disabledOf(html, '下一章'), false)
})

test('顶部工具栏：首章禁用上一章、末章禁用下一章', () => {
  assert.equal(disabledOf(render({ chapterIndex: 0 }), '上一章'), true)
  assert.equal(disabledOf(render({ chapterIndex: 4 }), '下一章'), true)
  assert.equal(disabledOf(render({ chapterIndex: 4 }), '上一章'), false)
})

test('顶部工具栏：音视频章把朗读键置灰并说明原因', () => {
  const html = render({ mediaDisabled: true })
  assert.match(html, /aria-label="本类型不支持朗读"/)
  assert.equal(disabledOf(html, '本类型不支持朗读'), true)
})

test('顶部工具栏：朗读键随状态在「朗读本章 / 暂停朗读 / 继续朗读」之间切换', () => {
  assert.match(render({ ttsActive: false }), /aria-label="朗读本章"/)
  assert.match(render({ ttsActive: true, ttsPlayState: 'playing' }), /aria-label="暂停朗读"/)
  assert.match(render({ ttsActive: true, ttsPlayState: 'paused' }), /aria-label="继续朗读"/)
  // 双击复位悬浮条只写进 title，不额外长按钮。
  assert.match(render({ ttsActive: true, ttsPlayState: 'playing' }), /title="暂停朗读 · 双击可把朗读悬浮条放回默认位置"/)
})

test('顶部工具栏：按钮排只渲染认识的动作，未知 id 直接跳过', () => {
  const html = render({ menuItems: ['settings', 'fullscreen'] })
  assert.ok(html.includes('aria-label="阅读设置"'))
  assert.ok(html.includes('aria-label="全屏阅读"'))
  assert.ok(!html.includes('aria-label="朗读本章"'), '没排 tts 就不出现朗读键')
  const unknown = render({ menuItems: ['unknown'] as never })
  assert.ok(!unknown.includes('阅读设置') && !unknown.includes('朗读本章'), '未知动作不会长出按钮')
  assert.match(render({ isFullscreen: true }), /aria-label="退出全屏"/)
})
