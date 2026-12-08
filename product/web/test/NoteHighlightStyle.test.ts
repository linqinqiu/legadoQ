import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NOTE_HIGHLIGHT_FALLBACK_COLOR,
  NOTE_HIGHLIGHT_STYLE_IDS,
  NOTE_HIGHLIGHT_STYLES,
  noteHighlightColorValue,
  noteHighlightVars,
  parseNoteHighlightColor,
} from '../src/features/reader/content/noteHighlight.js'
import { defaultReaderSettings, loadReaderSettings } from '../src/features/reader/settingsPanel/readerSettings.js'

/** 读设置要 window.localStorage；这里只塞一个最小实现，不引 jsdom。 */
function withStorage(initial: Record<string, string>, body: () => void) {
  const previous = (globalThis as any).window
  const store = new Map<string, string>(Object.entries(initial))
  ;(globalThis as any).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    },
  }
  try {
    body()
  } finally {
    if (previous === undefined) delete (globalThis as any).window
    else (globalThis as any).window = previous
  }
}

test('划线线型：五档，默认是底色', () => {
  assert.deepEqual([...NOTE_HIGHLIGHT_STYLE_IDS], ['background', 'solid', 'dashed', 'wavy', 'double'])
  assert.equal(NOTE_HIGHLIGHT_STYLES.length, 5)
  assert.equal(defaultReaderSettings.highlightStyle, 'background')
})

test('划线颜色：只认六位十六进制，空串表示跟随主题', () => {
  assert.equal(parseNoteHighlightColor('#F2B134'), '#f2b134')
  assert.equal(parseNoteHighlightColor('  #a1b2c3  '), '#a1b2c3')
  for (const junk of ['', 'red', '#fff', '#12345', 'rgb(1,2,3)', null, undefined, 42, {}]) {
    assert.equal(parseNoteHighlightColor(junk), '', `${String(junk)} 应被当成没填`)
  }
  // 出厂值仍是旧版琥珀色：不选颜色时观感与改动前一致。
  assert.equal(defaultReaderSettings.highlightColor, NOTE_HIGHLIGHT_FALLBACK_COLOR)
})

test('划线颜色：空串落到主题强调色，其余原样进 CSS 变量', () => {
  assert.equal(noteHighlightColorValue(''), 'var(--accent)')
  assert.equal(noteHighlightColorValue('bad'), 'var(--accent)')
  assert.equal(noteHighlightColorValue('#112233'), '#112233')
  assert.deepEqual(noteHighlightVars({ highlightColor: '' }), { '--reader-note-color': 'var(--accent)' })
  assert.deepEqual(noteHighlightVars({ highlightColor: '#112233' }), { '--reader-note-color': '#112233' })
})

test('划线颜色兜底值就是旧版琥珀色，换线型不换观感', () => {
  assert.equal(NOTE_HIGHLIGHT_FALLBACK_COLOR, '#f2b134')
})

test('划线颜色读档：显式空串保留「跟随主题」，缺字段/坏值才回落到琥珀色', () => {
  withStorage({ 'legado-reader-settings-v2': JSON.stringify({ highlightColor: '' }) }, () => {
    assert.equal(loadReaderSettings().highlightColor, '', '用户选过跟随主题，不能被默认色覆盖')
  })
  withStorage({ 'legado-reader-settings-v2': JSON.stringify({ fontSize: 22 }) }, () => {
    assert.equal(loadReaderSettings().highlightColor, NOTE_HIGHLIGHT_FALLBACK_COLOR, '老存档没这字段 → 旧琥珀色')
  })
  withStorage({ 'legado-reader-settings-v2': JSON.stringify({ highlightColor: 'red' }) }, () => {
    assert.equal(loadReaderSettings().highlightColor, NOTE_HIGHLIGHT_FALLBACK_COLOR, '坏值 → 旧琥珀色')
  })
  withStorage({ 'legado-reader-settings-v2': JSON.stringify({ highlightColor: '#112233' }) }, () => {
    assert.equal(loadReaderSettings().highlightColor, '#112233')
  })
})
