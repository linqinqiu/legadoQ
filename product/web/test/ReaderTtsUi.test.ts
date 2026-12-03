// 朗读 UI（2026-12-04「全部重开」审计）：TtsPlayerBar / TtsSettingsModal 此前没有任何渲染判据。
// 只钉结构层——播放/暂停的真实音频链路要后端 TTS 引擎，属真浏览器门禁或手工验证范围。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TtsPlayerBar, TtsPlayerBarProps } from '../src/features/reader/tts/TtsPlayerBar.js'
import { TtsSettingsModal } from '../src/features/reader/tts/TtsSettingsModal.js'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'
import { zh } from '../src/i18n/zh.js'

const noop = () => {}

const barProps = (overrides: Partial<TtsPlayerBarProps> = {}): TtsPlayerBarProps => ({
  playState: 'playing',
  currentParagraphIndex: 1,
  totalParagraphs: 5,
  currentChunkIndex: 2,
  totalChunks: 9,
  activeSentenceText: '这一句正在朗读。',
  sleepTimer: 'off',
  remainingSeconds: null,
  onTogglePlay: noop,
  onPrevChunk: noop,
  onNextChunk: noop,
  onPrevChapter: noop,
  onNextChapter: noop,
  onOpenSettings: noop,
  onClose: noop,
  ...overrides,
})

test('朗读悬浮栏：结构、进度与「正在播」状态', () => {
  const html = renderToStaticMarkup(createElement(TtsPlayerBar, barProps()))
  assert.ok(html.includes('class="tts-floating-bar"'))
  assert.ok(html.includes('aria-label="朗读播放控制器"'))
  assert.ok(html.includes('第 2/5 段'), `段落计数要按 1 起算，实际：${html.slice(0, 400)}`)
  assert.ok(html.includes('这一句正在朗读。'), '当前句要显示出来')
  assert.ok(html.includes('暂停朗读'), '播放中主按钮的提示是「暂停朗读」')
  assert.ok(html.includes('tts-bar-status-dot pulse'), '播放中状态点在呼吸')
  assert.ok(html.includes('朗读与调音设置') && html.includes('退出听书'))
})

test('朗读悬浮栏：缓冲态、计时标签与首句禁用', () => {
  const buffering = renderToStaticMarkup(
    createElement(TtsPlayerBar, barProps({ playState: 'buffering', currentChunkIndex: 0, sleepTimer: 'chapter' })),
  )
  assert.ok(buffering.includes('加载音频中…'), '缓冲态要有明确文案')
  assert.ok(buffering.includes('本章止'), '「本章止」计时标签要显示')
  assert.ok(/disabled=""[^>]*title="上一句 \/ 上一段"/.test(buffering) || /title="上一句 \/ 上一段"[^>]*disabled=""/.test(buffering),
    '第一句时「上一句」必须禁用')

  const ninety = renderToStaticMarkup(
    createElement(TtsPlayerBar, barProps({ playState: 'paused', sleepTimer: '15', remainingSeconds: 90 })),
  )
  assert.ok(ninety.includes('2m'), '剩余 90 秒按分钟向上取整显示 2m')
  assert.ok(ninety.includes('继续朗读'), '暂停时主按钮提示「继续朗读」')
})

test('朗读设置弹层：引擎/语速/定时/关闭按钮齐全', () => {
  const html = renderToStaticMarkup(
    createElement(TtsSettingsModal, {
      settings: defaultReaderSettings,
      onChange: noop,
      sleepTimer: 'off',
      onSleepTimerChange: noop,
      remainingSeconds: null,
      onClose: noop,
    }),
  )
  assert.ok(html.includes('role="dialog"') && html.includes('aria-modal="true"'))
  assert.ok(html.includes('aria-label="朗读设置"'))
  assert.ok(html.includes(`aria-label="${zh.common.close}"`) && html.includes('overlay-close'), '关闭按钮走统一无障碍名')
  assert.ok(html.includes('朗读引擎') || html.includes('引擎'), '有引擎选择区')
  for (const preset of ['0.8x', '1x', '1.25x', '1.5x', '2x']) {
    assert.ok(html.includes(preset), `语速预设 ${preset} 在`)
  }
  for (const timer of ['关闭', '15 分钟', '30 分钟', '45 分钟', '60 分钟', '读完本章']) {
    assert.ok(html.includes(timer), `定时常量 ${timer} 在`)
  }
})
