import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ACHIEVEMENTS,
  achievementValues,
  activeDaysOf,
  evaluateAchievements,
  formatAchievementValue,
  longestStreak,
  summarizeAchievements,
} from '../src/plugins/reading-log/achievements'
import { AchievementSection } from '../src/plugins/reading-log/AchievementSection'
import type { BookshelfItem, ReadingLogEntry } from '../src/lib/api'

/**
 * 阅读成就 v1：纯函数口径 + 静态渲染判据，不起浏览器。
 * 原料只来自阅读记录与书架两份现有数据（近一年窗口），不新增表与接口。
 */

const entry = (day: string, seconds: number, bookUrl = 'book'): ReadingLogEntry =>
  ({ day, sourceId: 'src', bookUrl, bookName: bookUrl, chapterIndex: 0, seconds, updatedAt: 0 })

const book = (url: string, completed = false): BookshelfItem =>
  ({
    sourceId: 'src', bookUrl: url, name: url, tocUrl: `${url}/toc`, lastReadAt: 0,
    cachedChapters: 0, totalChapters: 0, cacheState: 'idle', completed,
  })

test('成就定义：五项、id 唯一、档位严格递增（否则进度条会倒退）', () => {
  assert.equal(ACHIEVEMENTS.length, 5)
  assert.equal(new Set(ACHIEVEMENTS.map(def => def.id)).size, 5)
  for (const def of ACHIEVEMENTS) {
    assert.ok(def.tiers.length >= 3, `${def.id} 至少三档`)
    for (let i = 1; i < def.tiers.length; i++) {
      assert.ok(def.tiers[i] > def.tiers[i - 1], `${def.id} 档位必须严格递增`)
    }
  }
})

test('longestStreak：跨月连续、乱序与重复日期都要算对', () => {
  assert.equal(longestStreak([]), 0)
  assert.equal(longestStreak(['2026-11-30']), 1)
  assert.equal(longestStreak(['2026-12-02', '2026-11-30', '2026-12-01']), 3, '跨月连续三天')
  assert.equal(longestStreak(['2026-12-01', '2026-12-01', '2026-12-02', '2026-12-02']), 2, '重复日期只算一天')
  assert.equal(longestStreak(['2026-12-01', '2026-12-03', '2026-12-04']), 2, '断一天就断开')
  assert.equal(longestStreak(['bad-day', '2026-02-28', '2026-03-01']), 2, '坏日期跳过、闰月衔接正常')
})

test('activeDaysOf / achievementValues：一天多本只算一天，时长相加，读完/书架按书架算', () => {
  const entries = [entry('2026-12-01', 3600, 'a'), entry('2026-12-01', 1800, 'b'), entry('2026-12-02', 600, 'a')]
  const books = [book('a', true), book('b'), book('c')]
  assert.equal(activeDaysOf(entries), 2)
  const values = achievementValues({ entries, books })
  assert.equal(values['reading-time'], 6000)
  assert.equal(values['reading-days'], 2)
  assert.equal(values['reading-streak'], 2)
  assert.equal(values['finished-books'], 1)
  assert.equal(values['shelf-books'], 3)
})

test('evaluateAchievements：空数据全部未解锁、进度从 0 起', () => {
  const list = evaluateAchievements({ entries: [], books: [] })
  assert.equal(list.length, 5)
  for (const item of list) {
    assert.equal(item.value, 0)
    assert.equal(item.tierIndex, -1)
    assert.equal(item.unlocked, false)
    assert.equal(item.tierProgress, 0)
    assert.equal(item.nextTarget, item.def.tiers[0])
  }
  assert.deepEqual(summarizeAchievements(list), { unlockedTiers: 0, totalTiers: 18, unlockedAchievements: 0 })
})

test('evaluateAchievements：跨过第一档解锁、下一档与档内进度按区间算', () => {
  // 阅读时长 2 小时：第一档 1 小时已解锁，下一档 10 小时；进度 = (7200-3600)/(36000-3600)
  const status = evaluateAchievements({ entries: [entry('2026-12-01', 7200)], books: [] })
    .find(item => item.def.id === 'reading-time')!
  assert.equal(status.value, 7200)
  assert.equal(status.tierIndex, 0)
  assert.equal(status.unlocked, true)
  assert.equal(status.nextTarget, 36000)
  assert.ok(Math.abs(status.tierProgress - 0.1111) < 0.001, `进度应约 0.111，实际 ${status.tierProgress}`)
})

test('evaluateAchievements：读完一本解锁第一档；全档达成时 nextTarget=null、进度=1', () => {
  const finished = evaluateAchievements({ entries: [], books: [book('a', true)] })
    .find(item => item.def.id === 'finished-books')!
  assert.equal(finished.tierIndex, 0)
  assert.equal(finished.nextTarget, 10)
  const allDone = evaluateAchievements({ entries: [], books: Array.from({ length: 60 }, (_, i) => book(`b${i}`, true)) })
    .find(item => item.def.id === 'finished-books')!
  assert.equal(allDone.tierIndex, 2)
  assert.equal(allDone.nextTarget, null)
  assert.equal(allDone.tierProgress, 1)
})

test('formatAchievementValue：秒/天/本三种单位', () => {
  assert.equal(formatAchievementValue(0, 'seconds'), '0 秒')
  assert.equal(formatAchievementValue(40, 'seconds'), '40 秒')
  assert.equal(formatAchievementValue(750, 'seconds'), '12 分')
  assert.equal(formatAchievementValue(3600, 'seconds'), '1 小时')
  assert.equal(formatAchievementValue(4354, 'seconds'), '1 小时 12 分')
  assert.equal(formatAchievementValue(7, 'days'), '7 天')
  assert.equal(formatAchievementValue(1, 'books'), '1 本')
})

test('AchievementSection 静态渲染：列出五项、显示已解锁计数与数值', () => {
  const html = renderToStaticMarkup(React.createElement(AchievementSection, {
    entries: [entry('2026-12-01', 3600), entry('2026-12-02', 3600), entry('2026-12-03', 3600)],
    books: [book('a', true), book('b')],
  }))
  assert.match(html, /aria-label="阅读成就"/)
  assert.match(html, /已解锁 3 \/ 18/, '3 小时解锁第一档、连续 3 天解锁第一档、读完 1 本解锁第一档')
  assert.match(html, /data-achievement="reading-time"[^>]*data-tier="0"/)
  assert.match(html, /3 小时 \/ 10 小时/, '阅读时长的当前值与下一档')
  assert.match(html, /1 本 \/ 10 本/, '读完 1 本的下一档是 10 本')
  assert.doesNotMatch(html, /全部达成/)
})
