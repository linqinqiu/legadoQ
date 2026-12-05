// 阅读统计弹层（2026-12-04「全部重开」审计）：功能清单里唯一"后端有数据、前端无视图"的补口。
// SSR 只覆盖结构层（打开时先显示"正在统计…"），聚合逻辑由 ReadingStats.test.ts 覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReaderStatsDialog } from '../src/features/reader/ReaderStatsDialog.js'
import { zh } from '../src/i18n/zh.js'

test('阅读统计弹层：打开即显示加载态与可关闭的壳', () => {
  const html = renderToStaticMarkup(createElement(ReaderStatsDialog, { onClose: () => {} }))
  assert.ok(html.includes('class="overlay-backdrop"'), '走统一遮罩')
  assert.ok(html.includes('class="dialog-shell reader-stats"'), '走统一弹层壳')
  assert.ok(html.includes('role="dialog"') && html.includes('aria-modal="true"'))
  assert.ok(html.includes('aria-label="阅读统计"'))
  assert.ok(html.includes('正在统计…'), '首帧是加载态')
  assert.ok(html.includes('最近 30 天'))
  const close = `aria-label="${zh.common.close}"`
  assert.ok(html.includes(close), `关闭按钮要带统一无障碍名，实际：${html.slice(0, 500)}`)
  assert.ok(html.includes('overlay-close'))
  assert.ok(html.includes('reader-stats-clear'), '要有清除统计的入口')
  assert.ok(html.includes('清除统计'))
  assert.match(html, /class="reader-stats-clear" disabled/, '加载中不让点删除')
})
