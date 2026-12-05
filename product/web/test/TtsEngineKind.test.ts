import assert from 'node:assert/strict'
import test from 'node:test'
import { ttsEngineKind } from '../src/features/reader/tts/ttsEngine'

test('webSpeech 设置走浏览器语音引擎', () => {
  assert.equal(ttsEngineKind('webSpeech'), 'web-speech')
})

test('edge / custom 走服务端音频', () => {
  assert.equal(ttsEngineKind('edge'), 'http-audio')
  assert.equal(ttsEngineKind('custom'), 'http-audio')
})

test('旧值或脏值按服务端音频兜底，不抛', () => {
  assert.equal(ttsEngineKind('http'), 'http-audio')
  assert.equal(ttsEngineKind(''), 'http-audio')
})
