import assert from 'node:assert/strict'
import test from 'node:test'
import { createTtsEngine, HttpAudioTtsEngine, WebSpeechEngine } from '../src/features/reader/tts/ttsEngine'

test('webSpeech 设置造出浏览器语音引擎', () => {
  assert.ok(createTtsEngine('webSpeech') instanceof WebSpeechEngine)
})

test('edge / custom / 脏值都造出服务端音频引擎', () => {
  for (const type of ['edge', 'custom', '', 'http']) {
    assert.ok(createTtsEngine(type) instanceof HttpAudioTtsEngine, `${type || '空串'} 应走音频引擎`)
  }
})
