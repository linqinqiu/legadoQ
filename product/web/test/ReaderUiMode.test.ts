import assert from 'node:assert/strict'
import test from 'node:test'
import {
  READER_DENSITY_STORAGE_KEY,
  READER_UI_STORAGE_KEY,
  resolveReaderDensity,
  resolveReaderUiMode,
  resolveReaderUiModeFromSearch,
} from '../src/features/reader/readerUiMode'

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

test('密度两档：只有精确 compact 是紧凑档，未知值一律舒适', () => {
  assert.equal(resolveReaderDensity('compact'), 'compact')
  assert.equal(resolveReaderDensity(null), 'comfortable')
  assert.equal(resolveReaderDensity(''), 'comfortable')
  assert.equal(resolveReaderDensity('Compact'), 'comfortable')
  assert.equal(READER_DENSITY_STORAGE_KEY, 'legado.readerDensity')
})

test('URL 参数优先于存储，非法值不覆盖存储', () => {
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=v4', null), 'v4')
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=v3', 'v4'), 'v3')
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=xx', 'v4'), 'v4')
  assert.equal(resolveReaderUiModeFromSearch('?other=1', 'v4'), 'v4')
  assert.equal(resolveReaderUiModeFromSearch('', null), 'v3')
  assert.equal(resolveReaderUiModeFromSearch(null, null), 'v3')
})
