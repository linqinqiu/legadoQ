// 阅读设置面板（「全部重开」审计 2026-12-04）：设置面板是用户改排版/颜色/行为的唯一入口，
// 但三个标签页之前没有任何判据。这里用 SSR 钉住"面板长什么样"：
// 分组导航、默认落在排版页、控件值来自 settings、共用行控件的语义（输出值/选中态/悬浮说明）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReaderSettingsControls } from '../src/features/reader/settingsPanel/ReaderSettingsControls.js'
import { SettingChoices, SettingGroup, SettingHint, SettingRange } from '../src/features/reader/settingsPanel/SettingRow.js'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'

const settings = { ...defaultReaderSettings, lineHeight: 1.8, fontSize: 22 }

test('设置面板：三个分组标签，默认选「排版」', () => {
  const html = renderToStaticMarkup(createElement(ReaderSettingsControls, { settings, onChange: () => {} }))
  const tabs = html.match(/role="tab"/g) ?? []
  assert.equal(tabs.length, 3, '应有 排版 / 颜色 / 行为 三个标签')
  assert.ok(html.includes('aria-label="阅读设置分组"'))
  const selected = html.match(/aria-selected="true"/g) ?? []
  assert.equal(selected.length, 1, '同一时刻只有一个标签被选中')
  assert.ok(
    /aria-selected="true"[^>]*>[\s\S]*?排版/.test(html) || /排版[\s\S]*?aria-selected="true"/.test(html),
    '默认应落在「排版」页',
  )
})

test('设置面板：排版页控件显示当前 settings 的值', () => {
  const html = renderToStaticMarkup(createElement(ReaderSettingsControls, { settings, onChange: () => {} }))
  // 字号：自定义步进器把当前值写进 title 与显示区
  assert.ok(html.includes('字号'), '排版页应有字号控件')
  assert.ok(html.includes('行间距'), '排版页应有行间距控件')
  // 行间距的 <output> 必须反映 settings 而不是默认值
  assert.ok(html.includes('1.80'), `行间距应显示 1.80，实际：${html.slice(0, 400)}`)
})

test('SettingRange：输出格式化值，滑杆带上 min/max/step', () => {
  const html = renderToStaticMarkup(
    createElement(SettingRange, { label: '行间距', value: 1.8, min: 1, max: 2.4, step: 0.05, display: '1.80', onChange: () => {}, hint: '越大越松' }),
  )
  assert.ok(html.includes('行间距'))
  assert.ok(html.includes('<output>1.80</output>'))
  assert.ok(/<input type="range"[^>]*min="1"/.test(html))
  assert.ok(/<input type="range"[^>]*max="2.4"/.test(html))
  assert.ok(/<input type="range"[^>]*step="0.05"/.test(html))
  assert.ok(/<input type="range"[^>]*value="1.8"/.test(html))
  assert.ok(html.includes('data-hint="越大越松"'), '解释走悬浮问号')
})

test('SettingChoices：当前选项高亮，其余不高亮', () => {
  const html = renderToStaticMarkup(
    createElement(SettingChoices, {
      label: '正文对齐',
      value: 'left',
      options: [
        { value: 'justify', label: '两端对齐' },
        { value: 'left', label: '左对齐' },
      ],
      onChange: () => {},
    }),
  )
  assert.ok(html.includes('role="group" aria-label="正文对齐"'))
  assert.ok(/class="selected">左对齐/.test(html), '选中的一项要标 selected')
  assert.ok(!/class="selected">两端对齐/.test(html))
})

test('SettingGroup 与 SettingHint：小节标题与无障碍说明', () => {
  const group = renderToStaticMarkup(createElement(SettingGroup, { title: '字体', hint: '书架上的字体', children: null }))
  assert.ok(group.includes('class="setting-section"'))
  assert.ok(group.includes('class="setting-label"'))
  assert.ok(group.includes('字体'))
  assert.ok(group.includes('data-hint="书架上的字体"'))
  const hint = renderToStaticMarkup(createElement(SettingHint, { text: '说明' }))
  assert.ok(hint.includes('role="note"'))
  assert.ok(hint.includes('tabindex="0"'), '问号要能键盘聚焦')
  assert.ok(hint.includes('aria-label="说明"'))
})
