import assert from 'node:assert/strict'
import test from 'node:test'
import { READER_UI_STORAGE_KEY, resolveReaderUiMode } from '../src/features/reader/readerUiMode'

test('未知值与缺省一律回落到 v3', () => {
  assert.equal(resolveReaderUiMode(null), 'v3')
  assert.equal(resolveReaderUiMode(undefined), 'v3')
  assert.equal(resolveReaderUiMode(''), 'v3')
  assert.equal(resolveReaderUiMode('v5'), 'v3')
  assert.equal(resolveReaderUiMode('V4'), 'v3')
})

test('只有精确的 v4 才切到原型界面', () => {
  assert.equal(resolveReaderUiMode('v4'), 'v4')
  assert.equal(READER_UI_STORAGE_KEY, 'legado.readerUi')
})
