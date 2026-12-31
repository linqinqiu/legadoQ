import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSourceDebugFatal,
  SOURCE_DEBUG_FATAL_FALLBACK,
} from '../src/features/source-editor/sourceDebugStream.ts'

test('parseSourceDebugFatal decodes a non-empty JSON string', () => {
  assert.equal(parseSourceDebugFatal('"书源致命错误"'), '书源致命错误')
})

test('parseSourceDebugFatal uses fallback for blank JSON strings', () => {
  assert.equal(parseSourceDebugFatal('"   "'), SOURCE_DEBUG_FATAL_FALLBACK)
})

test('parseSourceDebugFatal uses fallback for malformed or non-string payloads', () => {
  const rawCases: unknown[] = ['', '   ', '{', '42', 'null', '{}', '[]', 'undefined']
  for (const raw of rawCases) {
    assert.equal(parseSourceDebugFatal(raw), SOURCE_DEBUG_FATAL_FALLBACK, `raw=${String(raw)}`)
  }
  const valueCases: unknown[] = [undefined, null, 42, {}, []]
  for (const raw of valueCases) {
    assert.equal(parseSourceDebugFatal(raw), SOURCE_DEBUG_FATAL_FALLBACK, `raw=${String(raw)}`)
  }
})
