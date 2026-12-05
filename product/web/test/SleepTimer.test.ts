// 听书「睡眠定时」的纯换算：选项 → 总秒数、选项 + 剩余 → 播放条标签。
import test from 'node:test'
import assert from 'node:assert/strict'
import { sleepTimerLabel, sleepTimerSeconds } from '../src/features/reader/tts/sleepTimer.js'

test('睡眠定时：只有 15/30/45/60 有固定秒数，off 与本章止都没有', () => {
  assert.equal(sleepTimerSeconds('15'), 900)
  assert.equal(sleepTimerSeconds('30'), 1800)
  assert.equal(sleepTimerSeconds('45'), 2700)
  assert.equal(sleepTimerSeconds('60'), 3600)
  assert.equal(sleepTimerSeconds('off'), null)
  assert.equal(sleepTimerSeconds('chapter'), null)
})

test('睡眠定时：off 不显示标签', () => {
  assert.equal(sleepTimerLabel('off', 120), null)
})

test('睡眠定时：本章止显示「本章止」，与倒计时无关', () => {
  assert.equal(sleepTimerLabel('chapter', null), '本章止')
  assert.equal(sleepTimerLabel('chapter', 59), '本章止')
})

test('睡眠定时：倒计时不足一分钟也向上取整到 1m', () => {
  assert.equal(sleepTimerLabel('15', 1), '1m')
  assert.equal(sleepTimerLabel('15', 60), '1m')
  assert.equal(sleepTimerLabel('15', 61), '2m')
  assert.equal(sleepTimerLabel('30', 1750), '30m')
})

test('睡眠定时：没开始或归零时回到选项本身的分钟数', () => {
  assert.equal(sleepTimerLabel('15', null), '15m')
  assert.equal(sleepTimerLabel('15', 0), '15m')
  assert.equal(sleepTimerLabel('60', 0), '60m')
})
