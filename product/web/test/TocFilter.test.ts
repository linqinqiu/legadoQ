import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { filterToc, orderToc, parseTocReverse, readStoredTocReverse, storeTocReverse, TOC_REVERSE_STORAGE_KEY } from '../src/features/reader/content/tocFilter'
import type { Chapter } from '../src/lib/api'

const chapter = (index: number, title: string): Chapter => ({ index, title, url: `u${index}` }) as Chapter

const toc = [chapter(0, '第一章 开端'), chapter(1, '第二章 变故'), chapter(2, '第三十章 终局'), chapter(99, '第 100 章 番外')]

describe('目录搜索与倒序', () => {
  it('空查询原样返回', () => {
    assert.equal(filterToc(toc, ''), toc)
    assert.equal(filterToc(toc, '   '), toc)
  })

  it('按标题匹配，大小写不敏感', () => {
    assert.deepEqual(filterToc(toc, '章 开端').map(c => c.index), [0])
    assert.deepEqual(filterToc([chapter(0, 'Prologue')], 'prologue').map(c => c.index), [0])
  })

  it('纯数字按章号命中（1 基与 0 基都算）', () => {
    // 100 命中 index 99（第 100 章），也放过 index 100 的同号标题口径
    assert.deepEqual(filterToc(toc, '100').map(c => c.index), [99])
    // 3 命中 index 2（第三章的 0 基）与 index 3（若存在）
    assert.deepEqual(filterToc(toc, '3').map(c => c.index), [2])
  })

  it('无命中返回空数组', () => {
    assert.deepEqual(filterToc(toc, '不存在的标题'), [])
  })

  it('倒序不改章节对象与 index，只改显示顺序', () => {
    const reversed = orderToc(toc, true)
    assert.deepEqual(reversed.map(c => c.index), [99, 2, 1, 0])
    assert.equal(reversed[0].url, 'u99')
    assert.equal(orderToc(toc, false), toc)
  })

  it('目录倒序：只有 1/true 算开，脏值按正序', () => {
    assert.equal(parseTocReverse('1'), true)
    assert.equal(parseTocReverse('true'), true)
    assert.equal(parseTocReverse('0'), false)
    assert.equal(parseTocReverse('yes'), false)
    assert.equal(parseTocReverse(null), false)
  })

  it('目录倒序：没有 storage 或 storage 抛错都回落正序', () => {
    assert.equal(readStoredTocReverse(null), false)
    assert.equal(readStoredTocReverse({ getItem: () => '1' }), true)
    assert.equal(readStoredTocReverse({ getItem: () => { throw new Error('denied') } }), false)
  })

  it('目录倒序：写入 1/0，storage 抛错也不影响这次显示', () => {
    const writes: Array<[string, string]> = []
    storeTocReverse(true, { setItem: (k, v) => writes.push([k, v]) })
    storeTocReverse(false, { setItem: (k, v) => writes.push([k, v]) })
    assert.deepEqual(writes, [[TOC_REVERSE_STORAGE_KEY, '1'], [TOC_REVERSE_STORAGE_KEY, '0']])
    assert.doesNotThrow(() => storeTocReverse(true, { setItem: () => { throw new Error('quota') } }))
  })
})
