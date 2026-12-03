import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatDuration,
  localDay,
  previousDay,
  streakEndingAt,
  summarizeReading,
} from '../src/features/reader/content/readingStats'
import type { ReadingLogEntry } from '../src/lib/api'

const entry = (day: string, bookName: string, seconds: number): ReadingLogEntry => ({
  day,
  sourceId: 's',
  bookUrl: 'b',
  bookName,
  chapterIndex: 0,
  seconds,
  updatedAt: 0,
})

test('没有记录时所有统计都是 0，最常读为空', () => {
  const stats = summarizeReading([], '2026-12-04')
  assert.deepEqual(stats, { todaySeconds: 0, totalSeconds: 0, activeDays: 0, streakDays: 0, topBooks: [] })
})

test('今天按 day 聚合，跨书相加拿同一个键', () => {
  const stats = summarizeReading([
    entry('2026-12-04', '甲', 600),
    entry('2026-12-04', '乙', 300),
    entry('2026-12-03', '甲', 900),
  ], '2026-12-04')
  assert.equal(stats.todaySeconds, 900)
  assert.equal(stats.totalSeconds, 1800)
  assert.equal(stats.activeDays, 2)
})

test('最常读按秒数降序、并列按书名，最多 3 本', () => {
  const stats = summarizeReading([
    entry('2026-12-04', 'A', 100),
    entry('2026-12-03', 'B', 300),
    entry('2026-12-02', 'C', 200),
    entry('2026-12-01', 'D', 50),
    entry('2026-11-30', 'E', 10),
  ], '2026-12-04')
  assert.deepEqual(stats.topBooks, [
    { name: 'B', seconds: 300 },
    { name: 'C', seconds: 200 },
    { name: 'A', seconds: 100 },
  ])
})

test('连续天数从今天往回数，今天没记录就是 0', () => {
  const days = new Set(['2026-12-04', '2026-12-03', '2026-12-02'])
  assert.equal(streakEndingAt(days, '2026-12-04'), 3)
  assert.equal(streakEndingAt(days, '2026-12-05'), 0)
  assert.equal(streakEndingAt(new Set(['2026-12-03']), '2026-12-04'), 0)
  assert.equal(streakEndingAt(new Set(['2026-12-04', '2026-11-30']), '2026-12-04'), 1)
})

test('previousDay 跨月与跨年（按 UTC 计算）', () => {
  assert.equal(previousDay('2026-12-04'), '2026-12-03')
  assert.equal(previousDay('2026-03-01'), '2026-02-28')
  assert.equal(previousDay('2026-01-01'), '2025-12-31')
  assert.equal(previousDay('bad'), '')
})

test('时长格式分为秒/分钟/小时三档', () => {
  assert.equal(formatDuration(0), '0 秒')
  assert.equal(formatDuration(45), '45 秒')
  assert.equal(formatDuration(600), '10 分钟')
  assert.equal(formatDuration(3900), '1 小时 5 分')
  assert.equal(formatDuration(7200), '2 小时')
  assert.equal(formatDuration(-5), '0 秒')
})

test('localDay 用本地日期补零', () => {
  assert.match(localDay(new Date(2026, 0, 5)), /^2026-01-05$/)
})
