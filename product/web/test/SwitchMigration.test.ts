import test from 'node:test'
import assert from 'node:assert/strict'
import { describeSwitchMigration, switchSuccessMessage, toTocHints } from '../src/lib/switchMigration.ts'
import type { SourceSwitchMapping, SourceSwitchNotes } from '../src/lib/api/types.ts'

/**
 * 换源迁移结果的翻译层（P0-1）。
 *
 * 钉两条：统计必须如实说出来（含「位置待校准」的条数，这是用户找回笔记的唯一线索），
 * 没有统计时必须退回中性文案（不能凭空说「全部迁移成功」）。
 */
const mapping = (patch: Partial<SourceSwitchMapping> = {}): SourceSwitchMapping => ({
  total: 0,
  exact: 0,
  high: 0,
  medium: 0,
  low: 0,
  unmatched: 0,
  ...patch,
})

const notes = (patch: Partial<SourceSwitchNotes> = {}): SourceSwitchNotes => ({
  migrated: 0,
  stale: 0,
  ...patch,
})

test('没有任何统计时不给提示（负向：不能编造成功）', () => {
  assert.equal(describeSwitchMigration(null, null), null)
  assert.equal(describeSwitchMigration(mapping(), notes()), null)
  assert.equal(switchSuccessMessage('测试书', null), '《测试书》已换源')
})

test('标题全部精确匹配时只说匹配率，不提「近似」', () => {
  const detail = describeSwitchMigration(mapping({ total: 12, exact: 12 }), notes())
  assert.equal(detail, '章节匹配 12/12')
  assert.ok(!detail?.includes('近似'))
})

test('低置信度与按序号近似都要如实说出来', () => {
  const detail = describeSwitchMigration(mapping({ total: 10, exact: 5, high: 2, medium: 1, low: 1, unmatched: 1 }), notes())
  assert.equal(detail, '章节匹配 7/10，2 章按标题近似')
})

test('迁移条数与「位置待校准」一起报出来', () => {
  const detail = describeSwitchMigration(mapping({ total: 3, exact: 3 }), notes({ migrated: 4, stale: 2 }))
  assert.equal(detail, '章节匹配 3/3；迁移 4 条笔记/书签（2 条位置待校准）')
})

test('全部可信时不加「待校准」后缀', () => {
  const detail = describeSwitchMigration(null, notes({ migrated: 2, stale: 0 }))
  assert.equal(detail, '迁移 2 条笔记/书签')
})

test('目录提示只带三样，空目录返回 undefined', () => {
  assert.equal(toTocHints([]), undefined)
  assert.equal(toTocHints(null), undefined)
  const hints = toTocHints([
    { index: 0, title: '第1章 开端', url: 'https://a/1' },
    { index: 1, title: '', url: 'https://a/2' },
    { index: 2, title: '第3章', url: 'https://a/3' },
  ])
  assert.deepEqual(hints, [
    { index: 0, title: '第1章 开端', url: 'https://a/1' },
    { index: 2, title: '第3章', url: 'https://a/3' },
  ])
})

test('成功提示带书名与统计', () => {
  assert.equal(switchSuccessMessage('测试书', '章节匹配 12/12'), '《测试书》换源完成：章节匹配 12/12')
})
