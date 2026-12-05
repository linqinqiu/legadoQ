// 阅读设置 →「其它」页（`settingsPanel/OtherSettingsPanel`）：简繁、点击区域、工具栏顺序、
// 本地书目录重切、内容净化与阅读统计入口。SSR 只钉结构/条件分支，交互行为由门禁覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OtherSettingsPanel } from '../src/features/reader/settingsPanel/OtherSettingsPanel.js'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'

const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(OtherSettingsPanel, { settings: defaultReaderSettings, onChange: () => {}, ...props } as never))

test('其它设置页：默认渲染出简繁转换与工具栏顺序，可选的本地书/净化/统计入口不出现', () => {
  const html = render()
  assert.ok(html.includes('简繁转换'), '有简繁分组')
  assert.ok(html.includes('工具栏'), '有工具栏分组')
  assert.ok(html.includes('点击区域'), '有点击区域分组')
  assert.ok(!html.includes('本地书目录'), '没有本地书时不渲染重切分组')
  assert.ok(!html.includes('替换净化规则管理'), '没给回调时不渲染净化入口')
  assert.ok(!html.includes('查看阅读统计'), '没给回调时不渲染统计入口')
})

test('其它设置页：本地书带规则选项时显示当前规则与重切按钮', () => {
  const html = render({
    localBook: { name: '笔记探针', tocRule: 'auto' },
    tocRuleOptions: [
      { key: 'auto', label: '自动选择（按正文打分）', builtIn: true, enable: true, example: '' },
      { key: 'rule-a', label: '规则 A', builtIn: false, enable: true, example: '第1章' },
    ],
    onReparseLocal: async () => null,
  })
  assert.ok(html.includes('这本《笔记探针》现在用的是'), '显示当前规则')
  assert.ok(html.includes('按这条规则重新识别目录'), '有重切按钮')
  assert.ok(html.includes('aria-label="换一条规则重切这本"'), '有规则下拉')
})

test('其它设置页：给出净化/统计回调时两个入口都在', () => {
  const html = render({ onOpenReplaceRules: () => {}, onOpenStats: () => {} })
  assert.ok(html.includes('替换净化规则管理'))
  assert.ok(html.includes('查看阅读统计'))
})

test('其它设置页：繁转简开启时提示词区分台港排版', () => {
  const html = render({ settings: { ...defaultReaderSettings, scriptMode: 's2t' } })
  assert.ok(html.includes('繁体按台港排版习惯'), 's2t 提示词')
})
