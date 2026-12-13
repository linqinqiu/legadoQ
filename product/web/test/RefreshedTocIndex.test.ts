import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveRefreshedIndex } from '../src/features/reader/core/refreshedTocIndex'

/**
 * R4 判据：刷新目录之后「正在读哪一章」怎么定。
 *
 * 站点改版时章节 URL 可能整批变化，序号会漂；所以 **URL 才是章节身份**，
 * 找不到才退回同序号。卷分组头没有正文，不能当作当前章打开。
 */

const ch = (url: string, isVolume = false) => ({ url, isVolume })
const volume = (url = '') => ({ url, isVolume: true })

test('R4 刷新目录：章节 URL 命中时按 URL 走，不信旧序号', () => {
  const chapters = [ch('a'), ch('b'), ch('c')]
  // 旧序号 0，但读者读的是 'c'（章节整批重排后序号已经不可信）
  assert.equal(resolveRefreshedIndex(chapters, 'c', 0), 2)
})

test('R4 刷新目录：URL 不在新表里才退回同序号', () => {
  const chapters = [ch('a'), ch('b'), ch('c')]
  assert.equal(resolveRefreshedIndex(chapters, 'gone', 1), 1)
})

test('R4 刷新目录：落在卷分组头上时往后挪到第一个正文章', () => {
  const chapters = [volume('v1'), ch('a'), ch('b')]
  assert.equal(resolveRefreshedIndex(chapters, 'v1', 0), 1)
})

test('R4 刷新目录：连续卷头一次跳到位，不只看一格', () => {
  const chapters = [ch('a'), volume('v1'), volume('v2'), ch('b')]
  assert.equal(resolveRefreshedIndex(chapters, 'v2', 3), 3)
})

test('R4 刷新目录：末尾仍是卷头时不越界', () => {
  const chapters = [ch('a'), volume('v1')]
  assert.equal(resolveRefreshedIndex(chapters, 'v1', 0), 1)
})

test('R4 刷新目录：空表返回 -1，由调用方先判空', () => {
  assert.equal(resolveRefreshedIndex([], 'a', 3), -1)
})
