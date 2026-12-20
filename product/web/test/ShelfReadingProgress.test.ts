import test from 'node:test'
import assert from 'node:assert/strict'
import { describeShelfReading } from '../src/lib/shelfReadingProgress'

test('ShelfReadingProgress - 未开始阅读不把加入时间当成第 1 章', () => {
  const reading = describeShelfReading({ chapterIndex: undefined, totalChapters: 12, completed: false })
  assert.equal(reading.status, 'unread')
  assert.equal(reading.chapterNumber, null)
  assert.equal(reading.percent, 0)
  assert.equal(reading.heroLabel, '尚未开始阅读')
  assert.equal(reading.badgeLabel, '刚加入书架')
  assert.equal(reading.compactLabel, '刚加入')
  assert.equal(reading.railLabel, '尚未开始')
  assert.equal(reading.actionLabel, '开始阅读')
})

test('ShelfReadingProgress - 运行时空值也按未开始处理', () => {
  const reading = describeShelfReading({ chapterIndex: null, totalChapters: 8, completed: false })
  assert.equal(reading.status, 'unread')
  assert.equal(reading.percent, 0)
})

test('ShelfReadingProgress - 已读完优先于章节索引并按完成展示', () => {
  const reading = describeShelfReading({ chapterIndex: 4, totalChapters: 10, completed: true })
  assert.equal(reading.status, 'completed')
  assert.equal(reading.percent, 100)
  assert.equal(reading.heroLabel, '已读完')
  assert.equal(reading.compactLabel, '已读完')
  assert.equal(reading.actionLabel, '重新阅读')
})

test('ShelfReadingProgress - 读到第 3 章时按真实章节计算，不再默认算成 100%', () => {
  const reading = describeShelfReading({ chapterIndex: 2, totalChapters: 10, completed: false })
  assert.equal(reading.status, 'reading')
  assert.equal(reading.chapterNumber, 3)
  assert.equal(reading.percent, 30)
  assert.equal(reading.heroLabel, '上次读到第 3 章 / 共 10 章')
  assert.equal(reading.badgeLabel, '第 3 章')
  assert.equal(reading.compactLabel, '3 / 10 章 · 30%')
  assert.equal(reading.railLabel, '第 3 章 · 30%')
  assert.equal(reading.actionLabel, '继续阅读')
})

test('ShelfReadingProgress - 目录总数未知时仍显示章节，但不伪造百分比', () => {
  const reading = describeShelfReading({ chapterIndex: 1, totalChapters: 0, completed: false })
  assert.equal(reading.percent, null)
  assert.equal(reading.heroLabel, '上次读到第 2 章')
  assert.equal(reading.compactLabel, '2 章')
  assert.equal(reading.railLabel, '第 2 章')
})
