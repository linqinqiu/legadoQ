import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SHELF_SORT_DIRECTION_KEY,
  naturalShelfSortDirection,
  readShelfSortDirection,
  shelvesReverseOrder,
  toggleShelfSortDirection,
  writeShelfSortDirection,
} from '../src/lib/shelfSortDirection.ts'

class MemoryStorage {
  private items = new Map<string, string>()
  getItem(key: string) { return this.items.get(key) ?? null }
  setItem(key: string, value: string) { this.items.set(key, value) }
}

describe('书架排序方向', () => {
  test('天然方向：最后阅读/进度是倒序，书名/作者是正序', () => {
    assert.equal(naturalShelfSortDirection('recent'), 'desc')
    assert.equal(naturalShelfSortDirection('progress'), 'desc')
    assert.equal(naturalShelfSortDirection('name'), 'asc')
    assert.equal(naturalShelfSortDirection('author'), 'asc')
  })

  test('方向与天然方向不一致时才整体反转', () => {
    assert.equal(shelvesReverseOrder('recent', 'desc'), false)
    assert.equal(shelvesReverseOrder('recent', 'asc'), true)
    assert.equal(shelvesReverseOrder('name', 'asc'), false)
    assert.equal(shelvesReverseOrder('name', 'desc'), true)
  })

  test('点方向按钮在正序/倒序之间切换', () => {
    assert.equal(toggleShelfSortDirection('recent', 'desc'), 'asc')
    assert.equal(toggleShelfSortDirection('recent', 'asc'), 'desc')
  })

  test('写进存储再读回来', () => {
    const storage = new MemoryStorage()
    writeShelfSortDirection('asc', storage)
    assert.equal(storage.getItem(SHELF_SORT_DIRECTION_KEY), 'asc')
    assert.equal(readShelfSortDirection(storage), 'asc')
  })

  test('存储里是脏值/大小写变体时回落为未选择', () => {
    const storage = new MemoryStorage()
    storage.setItem(SHELF_SORT_DIRECTION_KEY, 'DOWN')
    assert.equal(readShelfSortDirection(storage), null)
    storage.setItem(SHELF_SORT_DIRECTION_KEY, '')
    assert.equal(readShelfSortDirection(storage), null)
  })

  test('存储不可用时读回 null、写入不抛错', () => {
    const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
    assert.equal(readShelfSortDirection(broken), null)
    assert.doesNotThrow(() => writeShelfSortDirection('desc', broken))
  })
})
