import test from 'node:test'
import assert from 'node:assert/strict'
import { describeSwitchImpact, switchIsDestructive } from '../src/lib/switchImpact.ts'
import type { SwitchImpact } from '../src/lib/api/types.ts'

/**
 * 换源影响面的翻译层：界面唯一一句「点下去会丢什么」就是它拼出来的。
 *
 * 钉两条：有数据必须逐项说出来（漏项 = 用户丢数据时没被提前告知），
 * 没数据必须说没事（多算 = 每次换源都白吓一跳）。
 */
const impact = (patch: Partial<SwitchImpact> = {}): SwitchImpact => ({
  sourceId: 'https://a.example.com',
  bookUrl: 'https://a.example.com/book/1',
  notes: 0,
  bookmarks: 0,
  hasProgress: false,
  cachedChapters: 0,
  tocCached: false,
  ...patch,
})

test('逐项翻译成人类可读的损失清单', () => {
  const items = describeSwitchImpact(impact({
    notes: 3,
    bookmarks: 2,
    hasProgress: true,
    cachedChapters: 12,
    tocCached: true,
  }))
  assert.deepEqual(items, ['3 条笔记/划线', '2 个书签', '阅读进度', '12 章正文缓存', '目录缓存'])
})

test('为 0 的项不出现：没写过笔记就别吓唬人', () => {
  assert.deepEqual(
    describeSwitchImpact(impact({ hasProgress: true })),
    ['阅读进度'],
  )
})

test('全零 = 换源不丢数据', () => {
  const clean = impact()
  assert.deepEqual(describeSwitchImpact(clean), [])
  assert.equal(switchIsDestructive(clean), false)
})

test('只要有一项非零就算有损', () => {
  assert.equal(switchIsDestructive(impact({ bookmarks: 1 })), true)
  assert.equal(switchIsDestructive(impact({ tocCached: true })), true)
})

test('拿不到统计（null/undefined）时不冒充"没事"', () => {
  assert.deepEqual(describeSwitchImpact(null), [])
  assert.deepEqual(describeSwitchImpact(undefined), [])
})
