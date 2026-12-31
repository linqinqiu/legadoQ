import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SHELF_PAGE_SIZE,
  SHELF_PAGE_SIZE_KEY,
  SHELF_PAGE_SIZE_PRESETS,
  normalizeShelfPageSize,
  readShelfPageSize,
  writeShelfPageSize,
} from '../src/lib/shelfPageSize.ts'

class MemoryStorage {
  private items = new Map<string, string>()
  getItem(key: string) { return this.items.get(key) ?? null }
  setItem(key: string, value: string) { this.items.set(key, value) }
}

describe('书架每页条数', () => {
  test('预设值是 30/60/120，默认 120', () => {
    assert.deepEqual([...SHELF_PAGE_SIZE_PRESETS], [30, 60, 120])
    assert.equal(DEFAULT_SHELF_PAGE_SIZE, 120)
  })

  test('预设值原样通过，其它值一律回落默认', () => {
    assert.equal(normalizeShelfPageSize(30), 30)
    assert.equal(normalizeShelfPageSize('60'), 60)
    assert.equal(normalizeShelfPageSize(0), 120)
    assert.equal(normalizeShelfPageSize(999), 120)
    assert.equal(normalizeShelfPageSize('abc'), 120)
    assert.equal(normalizeShelfPageSize(null), 120)
  })

  test('没存过时是默认值', () => {
    assert.equal(readShelfPageSize(new MemoryStorage()), 120)
  })

  test('写进去再读回来', () => {
    const storage = new MemoryStorage()
    writeShelfPageSize(30, storage)
    assert.equal(storage.getItem(SHELF_PAGE_SIZE_KEY), '30')
    assert.equal(readShelfPageSize(storage), 30)
  })

  test('存储里的脏值回落默认', () => {
    const storage = new MemoryStorage()
    storage.setItem(SHELF_PAGE_SIZE_KEY, 'oops')
    assert.equal(readShelfPageSize(storage), 120)
  })

  test('写入时也会先归一化，存储抛错不抛给界面', () => {
    const storage = new MemoryStorage()
    writeShelfPageSize(45 as never, storage)
    assert.equal(storage.getItem(SHELF_PAGE_SIZE_KEY), '120')
    const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
    assert.equal(readShelfPageSize(broken), 120)
    assert.doesNotThrow(() => writeShelfPageSize(60, broken))
  })
})
