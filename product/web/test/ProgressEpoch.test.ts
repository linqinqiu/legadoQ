import test from 'node:test'
import assert from 'node:assert/strict'
import { progress } from '../src/lib/api/domains/reader'

/**
 * G1-03 写侧：带 `positionEpoch` 就发 `If-Match: "<n>"`；409 时读服务端 `current.positionEpoch`
 * 重试一次（活动会话以本端为准），仍失败则抛给上层。
 */

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('带 epoch 发 If-Match，409 用服务端 epoch 重试一次', async () => {
  const realFetch = globalThis.fetch
  const seen: RequestInit[] = []
  let call = 0
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(init ?? {})
    call += 1
    if (call === 1) {
      return json({ code: 'progress_conflict', message: '进度已在别处更新', current: { positionEpoch: 4 } }, 409)
    }
    return json({
      sourceId: 's', bookUrl: 'b', chapterUrl: 'c', chapterIndex: 1,
      scrollPosition: 0.1, updatedAt: 1, positionEpoch: 5,
    })
  }
  try {
    const saved = await progress.save('s', 'b', 'c', 1, 0.1, { charOffset: 10 }, 3)
    assert.equal(seen.length, 2)
    assert.equal(new Headers(seen[0].headers).get('If-Match'), '"3"')
    assert.equal(new Headers(seen[1].headers).get('If-Match'), '"4"')
    assert.equal(saved.positionEpoch, 5)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('没有 epoch 时不发 If-Match', async () => {
  const realFetch = globalThis.fetch
  const seen: RequestInit[] = []
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(init ?? {})
    return json({ sourceId: 's', bookUrl: 'b', chapterUrl: 'c', chapterIndex: 1, scrollPosition: 0.1, updatedAt: 1 })
  }
  try {
    await progress.save('s', 'b', 'c', 1, 0.1)
    assert.equal(seen.length, 1)
    assert.equal(new Headers(seen[0].headers).get('If-Match'), null)
  } finally {
    globalThis.fetch = realFetch
  }
})
