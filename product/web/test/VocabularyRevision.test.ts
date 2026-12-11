import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  S2T_CHARS, S2T_PHRASES, S2T_TW_CHARS, T2S_CHARS, T2S_PHRASES,
} from '../src/features/reader/dict/openccData'
import { VOCABULARY_REVISION } from '../src/features/reader/dict/openccRevision'

/**
 * G1-02-B P5：词表指纹必须与 `openccData.ts` 的五张表一一对应。
 *
 * 这里用与 `tools/gen-script-dict.mjs` **相同口径**重算一遍：
 * 表顺序固定（S2T_CHARS/S2T_PHRASES/S2T_TW_CHARS/T2S_CHARS/T2S_PHRASES），
 * JSON 序列化后 sha256 取前 32 位十六进制。改表不重跑脚本，这条会红。
 */
function recompute(): string {
  const payload = JSON.stringify([S2T_CHARS, S2T_PHRASES, S2T_TW_CHARS, T2S_CHARS, T2S_PHRASES])
  return `sha256-128:${createHash('sha256').update(payload).digest('hex').slice(0, 32)}`
}

test('VOCABULARY_REVISION 是 sha256-128 形态，不是占位符', () => {
  assert.match(VOCABULARY_REVISION, /^sha256-128:[0-9a-f]{32}$/)
})

test('词表指纹与当前两张表逐字节对应', () => {
  assert.equal(VOCABULARY_REVISION, recompute())
})
