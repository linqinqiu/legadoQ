import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultReaderUiMode,
  READER_UI_STORAGE_KEY,
  resolveReaderUiMode,
  resolveReaderUiModeFromSearch,
} from '../src/features/reader/readerUiMode'
import { getScalarSpec, readScalarSetting } from '../src/features/reader/settingsPanel/readerConfigRegistry'

test('未知值与缺省一律回落到调用方给的默认档（缺省 v3）', () => {
  assert.equal(resolveReaderUiMode(null), 'v3')
  assert.equal(resolveReaderUiMode(undefined), 'v3')
  assert.equal(resolveReaderUiMode(''), 'v3')
  assert.equal(resolveReaderUiMode('v6'), 'v3')
  assert.equal(resolveReaderUiMode('V4'), 'v3')
  assert.equal(resolveReaderUiMode('V5'), 'v3')
  // 兜底档也不能把已退休的 v4 再放出来：落到默认时同样归一到 v5。
  assert.equal(resolveReaderUiMode(null, 'v4'), 'v5')
})

test('只有精确的 v3 / v5 才生效，v4 归一到 v5', () => {
  assert.equal(resolveReaderUiMode('v5'), 'v5')
  assert.equal(resolveReaderUiMode('v4'), 'v5')
  assert.equal(resolveReaderUiMode('v3', 'v5'), 'v3')
  assert.equal(READER_UI_STORAGE_KEY, 'legado.readerUi')
})

test('默认档跟着宿主宽度走：桌面 v5、窄屏 v3', () => {
  assert.equal(defaultReaderUiMode(1440), 'v5')
  assert.equal(defaultReaderUiMode(960), 'v5')
  assert.equal(defaultReaderUiMode(959), 'v3')
  assert.equal(defaultReaderUiMode(390), 'v3')
  assert.equal(defaultReaderUiMode(null), 'v3')
  assert.equal(defaultReaderUiMode(Number.NaN), 'v3')
})

test('界面密度已收进设置：两档，未知值回落舒适', () => {
  const spec = getScalarSpec('uiDensity')
  assert.equal(spec.default, 'comfortable')
  assert.deepEqual([...spec.values], ['comfortable', 'compact'])
  assert.equal(readScalarSetting(spec, 'compact'), 'compact')
  assert.equal(readScalarSetting(spec, null), 'comfortable')
  assert.equal(readScalarSetting(spec, ''), 'comfortable')
  assert.equal(readScalarSetting(spec, 'Compact'), 'comfortable')
})

test('界面材质已收进设置：四档，默认纸面、未知值回落纸面', () => {
  const spec = getScalarSpec('uiMaterial')
  assert.equal(spec.default, 'paper')
  assert.deepEqual([...spec.values], ['paper', 'solid', 'md3', 'glass'])
  assert.equal(readScalarSetting(spec, 'glass'), 'glass')
  assert.equal(readScalarSetting(spec, null), 'paper')
  assert.equal(readScalarSetting(spec, ''), 'paper')
  assert.equal(readScalarSetting(spec, 'Glass'), 'paper')
})

test('URL 参数优先于存储与默认档，非法值不覆盖存储', () => {
  // v4 已退休：URL 里写 v4（或整站 ?ui=v4）都归一成 v5，不留在半退休状态。
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=v4', null), 'v5')
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=v3', 'v5'), 'v3')
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=xx', 'v4'), 'v5')
  assert.equal(resolveReaderUiModeFromSearch('?other=1', 'v4'), 'v5')
  assert.equal(resolveReaderUiModeFromSearch('', null), 'v3')
  assert.equal(resolveReaderUiModeFromSearch(null, null), 'v3')
  // 默认档为 v5（桌面）时：没有存储值就看默认，存储值 v3 仍能压住默认。
  assert.equal(resolveReaderUiModeFromSearch('', null, 'v5'), 'v5')
  assert.equal(resolveReaderUiModeFromSearch('', 'v3', 'v5'), 'v3')
  assert.equal(resolveReaderUiModeFromSearch('?readerUi=v3', null, 'v5'), 'v3')
  // 整站开关 ?ui=v5 也管阅读器。
  assert.equal(resolveReaderUiModeFromSearch('?ui=v5', null), 'v5')
  assert.equal(resolveReaderUiModeFromSearch('?ui=v4', null), 'v5')
})
