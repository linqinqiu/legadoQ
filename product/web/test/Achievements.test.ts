import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  achievementMeta,
  formatAchievementValue,
  summarizeAchievements,
} from '../src/plugins/reading-log/achievements'
import { AchievementSection } from '../src/plugins/reading-log/AchievementSection'
import type { AchievementView } from '../src/lib/api'

/**
 * 阅读成就（服务端口径）的前端判据：文案格式化 / 汇总 / 静态渲染。
 * 数值与档位的口径由服务端 `database/Achievements.kt` 与 `AchievementTest` 钉住；这里不再自己算值。
 */

const view = (over: Partial<AchievementView> & Pick<AchievementView, 'id' | 'unit' | 'value' | 'tiers' | 'tierIndex'>): AchievementView => ({
  group: '阅读',
  title: over.id,
  description: `${over.id} 条件`,
  nextTarget: over.tierIndex + 1 < over.tiers.length ? over.tiers[over.tierIndex + 1] : null,
  tierProgress: 0,
  unlocked: over.tierIndex >= 0,
  ...over,
})

test('formatAchievementValue：秒/天/本/条/个 五种单位', () => {
  assert.equal(formatAchievementValue(0, 'seconds'), '0 秒')
  assert.equal(formatAchievementValue(40, 'seconds'), '40 秒')
  assert.equal(formatAchievementValue(750, 'seconds'), '12 分')
  assert.equal(formatAchievementValue(3600, 'seconds'), '1 小时')
  assert.equal(formatAchievementValue(4354, 'seconds'), '1 小时 12 分')
  assert.equal(formatAchievementValue(7, 'days'), '7 天')
  assert.equal(formatAchievementValue(1, 'books'), '1 本')
  assert.equal(formatAchievementValue(2, 'notes'), '2 条')
  assert.equal(formatAchievementValue(3, 'bookmarks'), '3 个')
  assert.equal(formatAchievementValue(-5, 'days'), '0 天', '负数按 0')
})

test('summarizeAchievements：已解锁档位数 / 总档位数 / 解锁成就数', () => {
  const summary = summarizeAchievements([
    view({ id: 'reading-time', unit: 'seconds', value: 4354, tiers: [3600, 36000, 360000, 3600000], tierIndex: 0 }),
    view({ id: 'reading-days', unit: 'days', value: 10, tiers: [7, 30, 100, 365], tierIndex: 0 }),
    view({ id: 'reading-streak', unit: 'days', value: 3, tiers: [3, 7, 30, 100], tierIndex: 0 }),
    view({ id: 'finished-books', unit: 'books', value: 1, tiers: [1, 10, 50], tierIndex: 0 }),
    view({ id: 'shelf-books', unit: 'books', value: 5, tiers: [10, 50, 200], tierIndex: -1 }),
    view({ id: 'notes', unit: 'notes', value: 0, tiers: [10, 50, 200], tierIndex: -1 }),
    view({ id: 'bookmarks', unit: 'bookmarks', value: 0, tiers: [3, 10, 30], tierIndex: -1 }),
  ])
  assert.deepEqual(summary, { unlockedTiers: 4, totalTiers: 24, unlockedAchievements: 4 })
  assert.deepEqual(summarizeAchievements([]), { unlockedTiers: 0, totalTiers: 0, unlockedAchievements: 0 })
})

test('achievementMeta：未全达成给「当前 / 下一档」，全达成给最终值', () => {
  const partial = view({ id: 'reading-time', unit: 'seconds', value: 4354, tiers: [3600, 36000], tierIndex: 0 })
  assert.equal(achievementMeta(partial), '1 小时 12 分 / 10 小时')
  const done = view({ id: 'bookmarks', unit: 'bookmarks', value: 31, tiers: [3, 10, 30], tierIndex: 2 })
  assert.equal(achievementMeta(done), '全部达成 · 31 个')
})

test('AchievementSection 静态渲染：七项、计数、档位点与进度条都跟服务端字段走', () => {
  const html = renderToStaticMarkup(React.createElement(AchievementSection, {
    achievements: [
      view({ id: 'reading-time', title: '阅读时光', unit: 'seconds', value: 4354, tiers: [3600, 36000, 360000, 3600000], tierIndex: 0, tierProgress: 0.0232 }),
      view({ id: 'reading-days', title: '开卷日常', unit: 'days', value: 10, tiers: [7, 30, 100, 365], tierIndex: 0, tierProgress: 0.1304 }),
      view({ id: 'reading-streak', title: '手不释卷', unit: 'days', value: 3, tiers: [3, 7, 30, 100], tierIndex: 0, tierProgress: 0 }),
      view({ id: 'finished-books', title: '完读一本', unit: 'books', value: 1, tiers: [1, 10, 50], tierIndex: 0, tierProgress: 0 }),
      view({ id: 'shelf-books', title: '藏书渐丰', unit: 'books', value: 5, tiers: [10, 50, 200], tierIndex: -1, tierProgress: 0.5 }),
      view({ id: 'notes', title: '不动笔墨', unit: 'notes', value: 0, tiers: [10, 50, 200], tierIndex: -1, tierProgress: 0 }),
      view({ id: 'bookmarks', title: '书签常客', unit: 'bookmarks', value: 0, tiers: [3, 10, 30], tierIndex: -1, tierProgress: 0 }),
    ],
  }))
  assert.match(html, /aria-label="阅读成就"/)
  assert.match(html, /已解锁 4 \/ 24/)
  assert.match(html, /data-achievement="reading-time"[^>]*data-tier="0"/)
  assert.match(html, /1 小时 12 分 \/ 10 小时/)
  assert.match(html, /5 本 \/ 10 本/)
  assert.match(html, /width:50%/, '藏书渐丰 5/10 的进度条应是一半')
  assert.match(html, /不动笔墨/)
  assert.doesNotMatch(html, /全部达成/)
})
