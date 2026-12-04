import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  READING_LOG_INTERVAL_S,
  createReadingLogClock,
  flushReadingLogClock,
  tickReadingLogClock,
} from '../src/features/reader/content/readingLog'

test('只有可见的时间算在读，隐藏期间整段不计', () => {
  let clock = createReadingLogClock(0, true)
  const hidden = tickReadingLogClock(clock, 10_000, false).clock
  assert.equal(hidden.pending, 10)
  const hiddenLong = tickReadingLogClock(hidden, 60_000, false).clock
  assert.equal(hiddenLong.pending, 10, '不可见的 50 秒不计')
})

test('不到 30 秒不上报，账继续留着', () => {
  let clock = createReadingLogClock(0, true)
  const first = tickReadingLogClock(clock, 20_000)
  assert.equal(first.report, null)
  assert.equal(first.clock.pending, 20)
  const second = tickReadingLogClock(first.clock, 24_000)
  assert.equal(second.report, null)
  assert.equal(second.clock.pending, 24)
})

test('满 30 秒上报并清零（四舍五入）', () => {
  const clock = createReadingLogClock(0, true)
  const { report, clock: next } = tickReadingLogClock(clock, 31_600)
  assert.equal(report, 32)
  assert.equal(next.pending, 0)
})

test('可见性切换：先按旧状态把这段时间结算掉，再用新状态计时', () => {
  let clock = createReadingLogClock(0, true)
  // 可见 10s 后切到隐藏：这 10s 要算上。
  clock = tickReadingLogClock(clock, 10_000).clock
  assert.equal(clock.pending, 10)
  clock = { ...clock, visible: false, last: Date.now() }
  assert.equal(clock.pending, 10)
})

test('切回可见后从切换点继续累计', () => {
  let clock = createReadingLogClock(0, true)
  clock = tickReadingLogClock(clock, 40_000).clock // 40s: 报一次，余额 0
  assert.equal(clock.pending, 0)
  // 40s 时切到隐藏：先按旧状态结算（elapsed=0），再从 40s 起用隐藏状态计时。
  clock = tickReadingLogClock(clock, 40_000, false).clock
  clock = { ...clock, visible: false, last: 40_000 }
  clock = tickReadingLogClock(clock, 60_000).clock
  assert.equal(clock.pending, 0, '隐藏的 20 秒不计')
  // 60s 时切回可见。
  clock = tickReadingLogClock(clock, 60_000, true).clock
  clock = { ...clock, visible: true, last: 60_000 }
  clock = tickReadingLogClock(clock, 70_000).clock
  assert.equal(clock.pending, 10)
  assert.equal(READING_LOG_INTERVAL_S, 30)
})

test('收尾冲零头：≥0.5 秒取整上报，不足半秒丢弃', () => {
  assert.equal(flushReadingLogClock(createReadingLogClock(0, true)), 0)
  assert.equal(flushReadingLogClock({ pending: 0.4, last: 0, visible: true }), 0)
  assert.equal(flushReadingLogClock({ pending: 0.6, last: 0, visible: true }), 1)
  assert.equal(flushReadingLogClock({ pending: 12.5, last: 0, visible: true }), 13)
})

test('时间倒退（系统时钟回拨）不会累计负数', () => {
  const clock = createReadingLogClock(1000, true)
  const { clock: next, report } = tickReadingLogClock(clock, 500)
  assert.equal(report, null)
  assert.equal(next.pending, 0)
})
