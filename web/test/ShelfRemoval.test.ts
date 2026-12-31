import test from 'node:test'
import assert from 'node:assert/strict'
import { batchRemoveBooksFromShelfAndDevice, removeBookFromShelfAndDevice } from '../src/lib/shelfRemoval.ts'

const book = (n: number) => ({ sourceId: 'source', bookUrl: `https://example.test/${n}` })

test('单本移出：远端成功后才清对应离线正文', async () => {
  const calls: string[] = []
  const result = await removeBookFromShelfAndDevice('source', 'https://example.test/1', {
    remove: async (sourceId, bookUrl) => calls.push(`remove:${sourceId}:${bookUrl}`),
    clearOffline: async (sourceId, bookUrl) => {
      calls.push(`clear:${sourceId}:${bookUrl}`)
      return 3
    },
  })

  assert.equal(result.offlineDeleted, 3)
  assert.deepEqual(result.offlineFailures, [])
  assert.deepEqual(calls, [
    'remove:source:https://example.test/1',
    'clear:source:https://example.test/1',
  ])
})

test('单本移出：远端失败时不碰本地离线正文', async () => {
  let cleared = false
  await assert.rejects(
    removeBookFromShelfAndDevice('source', 'https://example.test/1', {
      remove: async () => { throw new Error('服务器拒绝') },
      clearOffline: async () => { cleared = true; return 1 },
    }),
    /服务器拒绝/,
  )
  assert.equal(cleared, false)
})

test('批量移出：只清服务端明确删除的书，部分失败不误删', async () => {
  const cleared: string[] = []
  const result = await batchRemoveBooksFromShelfAndDevice([book(1), book(2), book(3)], {
    batchDelete: async books => ({
      deleted: 2,
      total: books.length,
      deletedBooks: [books[0], books[2]],
      failed: 1,
      failedBooks: [books[1]],
    }),
    clearOffline: async (_sourceId, bookUrl) => {
      cleared.push(bookUrl)
      return 1
    },
  })

  assert.deepEqual(cleared, ['https://example.test/1', 'https://example.test/3'])
  assert.equal(result.offlineDeleted, 2)
  assert.equal(result.remote.failed, 1)
})

test('批量移出：即使响应夹带请求外的书，也只清本次选中的条目', async () => {
  const cleared: string[] = []
  const result = await batchRemoveBooksFromShelfAndDevice([book(1)], {
    batchDelete: async () => ({
      deleted: 1,
      total: 1,
      deletedBooks: [book(1), book(99)],
      failed: 0,
    }),
    clearOffline: async (_sourceId, bookUrl) => {
      cleared.push(bookUrl)
      return 1
    },
  })

  assert.deepEqual(cleared, ['https://example.test/1'])
  assert.deepEqual(result.deletedBooks, [book(1)])
})

test('批量移出：旧服务端无 deletedBooks，全部成功时可以安全清理', async () => {
  const cleared: string[] = []
  const result = await batchRemoveBooksFromShelfAndDevice([book(1), book(2)], {
    batchDelete: async books => ({ deleted: books.length, total: books.length }),
    clearOffline: async (_sourceId, bookUrl) => {
      cleared.push(bookUrl)
      return 1
    },
  })

  assert.deepEqual(cleared, ['https://example.test/1', 'https://example.test/2'])
  assert.equal(result.offlineDeleted, 2)
})

test('批量移出：旧响应没有 deletedBooks 且部分失败时宁可不猜、不清本地', async () => {
  let clearCalls = 0
  const result = await batchRemoveBooksFromShelfAndDevice([book(1), book(2)], {
    batchDelete: async books => ({ deleted: 1, total: books.length, failed: 1 }),
    clearOffline: async () => { clearCalls++; return 1 },
  })

  assert.equal(clearCalls, 0)
  assert.deepEqual(result.deletedBooks, [])
})

test('批量移出：本地清理失败如实返回，仍保留远端成功结果', async () => {
  const result = await batchRemoveBooksFromShelfAndDevice([book(1)], {
    batchDelete: async books => ({
      deleted: 1,
      total: 1,
      deletedBooks: books,
      failed: 0,
    }),
    clearOffline: async () => { throw new Error('IndexedDB 被另一个标签页关闭') },
  })

  assert.equal(result.remote.deleted, 1)
  assert.equal(result.offlineDeleted, 0)
  assert.equal(result.offlineFailures.length, 1)
  assert.match(String(result.offlineFailures[0].error), /IndexedDB/)
})
