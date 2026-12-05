// 「刷新正文」弹层（`dialogs/RefreshChaptersModal`）：SSR 钉住四种范围、当前章定位与空态。
// 真正的回源/失败重试由 `RefreshChapters.test.ts` 与门禁覆盖，这里只固定渲染契约。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RefreshChaptersModal } from '../src/features/reader/dialogs/RefreshChaptersModal.js'
import { zh } from '../src/i18n/zh.js'

const chapters = [
  { index: 0, title: '第 1 节交互探针', url: 'https://probe.invalid/1.html', isVolume: false },
  { index: 1, title: '第 2 节交互探针', url: 'https://probe.invalid/2.html', isVolume: false },
  { index: 2, title: '第二卷', url: '', isVolume: true },
  { index: 3, title: '第 3 节交互探针', url: 'https://probe.invalid/3.html', isVolume: false },
]

const render = (props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(RefreshChaptersModal, {
  sourceId: 'loc_book',
  bookUrl: 'local://probe',
  chapters,
  currentIndex: 0,
  cachedUrls: new Set(['https://probe.invalid/1.html']),
  onClose: () => {},
  onRefreshed: () => {},
  ...props,
} as never))

test('刷新正文弹层：标题、四种范围与当前章摘要', () => {
  const html = render()
  assert.ok(html.includes('aria-label="刷新正文"'))
  assert.ok(html.includes('刷新正文'), '有标题')
  assert.ok(html.includes('仅当前章') && html.includes('从当前章起连续刷新') && html.includes('指定范围'), '三种手动范围')
  assert.ok(html.includes('第 1 节交互探针'), '当前章摘要带章名')
  assert.ok(html.includes(`aria-label="${zh.common.close}"`), '关闭按钮带统一无障碍名')
})

test('刷新正文弹层：卷标题不算可刷新章节，范围数字的上下限按可读章节数收缩', () => {
  const html = render()
  assert.ok(html.includes('超出范围的数字会夹到 1 ~ 3'), `可读章节数是 3，实际片段：${html.slice(0, 300)}`)
  assert.ok(!html.includes('第二卷'), '卷不参与刷新')
})

test('刷新正文弹层：没有当前章时给出空态文案', () => {
  const html = render({ currentIndex: 99 })
  assert.ok(html.includes('当前没有定位到章节'))
})

test('刷新正文弹层：缓存集合为空时「已缓存章节」单选禁用并说明原因', () => {
  const html = render({ cachedUrls: new Set() })
  const radios = html.match(/<input[^>]*name="refresh-mode"[^>]*>/g) ?? []
  assert.equal(radios.length, 4, '四种范围各一个单选')
  assert.ok(radios[3].includes('disabled'), `缓存为空时「已缓存章节」禁用了，实际：${radios[3]}`)
  assert.ok(html.includes('这本书还没有已缓存的正文'), '给出空态原因')
})
