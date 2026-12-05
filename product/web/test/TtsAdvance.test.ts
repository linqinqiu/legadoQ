import assert from 'node:assert/strict'
import test from 'node:test'
import { ttsAdvance } from '../src/features/reader/tts/ttsAdvance'

const base = { sleepTimer: null as string | null, autoNextChapter: true, chapterIndex: 0, chapterCount: 3 }

test('还有下一块就继续读', () => {
  assert.deepEqual(ttsAdvance(2, 5, base), { kind: 'play', index: 2 })
})

test('索引越界负值夹到 0', () => {
  assert.deepEqual(ttsAdvance(-3, 5, base), { kind: 'play', index: 0 })
})

test('本章读完 + 有下一章 → 自动续章', () => {
  assert.deepEqual(ttsAdvance(5, 5, base), { kind: 'auto-next-chapter' })
})

test('本章读完 + 已是最后一章 → 停', () => {
  assert.deepEqual(ttsAdvance(5, 5, { ...base, chapterIndex: 2 }), { kind: 'stop', reason: 'chapter-end' })
})

test('睡眠定时「读完本章」优先于自动续章', () => {
  assert.deepEqual(ttsAdvance(5, 5, { ...base, sleepTimer: 'chapter' }), { kind: 'stop', reason: 'sleep-timer' })
})

test('关掉自动续章即在本章末停下', () => {
  assert.deepEqual(ttsAdvance(5, 5, { ...base, autoNextChapter: false }), { kind: 'stop', reason: 'chapter-end' })
})

test('空章节不崩，直接停', () => {
  assert.deepEqual(ttsAdvance(0, 0, base), { kind: 'stop', reason: 'chapter-end' })
})
