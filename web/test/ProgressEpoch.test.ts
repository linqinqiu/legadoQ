import test from 'node:test'
import assert from 'node:assert/strict'
import { progress } from '../src/lib/api/domains/reader'
import { ApiRequestError } from '../src/lib/api/client'

/**
 * G1-03 写侧：带 `positionEpoch` 就发 `If-Match: "<n>"`。409 后重取当前进度与目录，
 * 按用户正在读的 `chapterUrl` 在当前目录中唯一重定位章序，再带最新 epoch 重试一次；
 * 目录请求失败、URL 缺失/重复、二次冲突都抛给上层，不猜测章序。
 */

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type Seen = { url: string; init: RequestInit }

const latest = {
  sourceId: 's', bookUrl: 'b', chapterUrl: 'a', chapterIndex: 1,
  scrollPosition: 0.2, updatedAt: 2, positionEpoch: 4,
}

const toc = [
  { index: 0, title: '楔子', url: 'x' },
  { index: 1, title: 'A', url: 'a' },
  { index: 2, title: 'B', url: 'c' },
]

function puts(seen: Seen[]) {
  return seen.filter(entry => entry.url === '/api/reading-progress' && entry.init.method === 'PUT')
}

test('带 epoch 发 If-Match，409 后按当前目录重定位 chapterUrl 章序并用最新 epoch 重试一次', async () => {
  const realFetch = globalThis.fetch
  const seen: Seen[] = []
  let putCount = 0
  globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    seen.push({ url, init })
    if (url.startsWith('/api/reading-progress?') && (init.method ?? 'GET') === 'GET') {
      return json(latest)
    }
    if (url === '/api/books/chapters' && init.method === 'POST') {
      return json(toc)
    }
    if (url === '/api/reading-progress' && init.method === 'PUT') {
      putCount += 1
      if (putCount === 1) {
        return json({ code: 'progress_conflict', message: '进度已在别处更新', current: latest }, 409)
      }
      return json({ ...latest, chapterUrl: 'c', chapterIndex: 2, positionEpoch: 5 })
    }
    throw new Error(`unexpected request ${init.method ?? 'GET'} ${url}`)
  }
  try {
    const saved = await progress.save('s', 'b', 'c', 1, 0.1, { charOffset: 10 }, 3)
    assert.equal(seen.length, 4)
    const sentPuts = puts(seen)
    assert.equal(sentPuts.length, 2)
    assert.equal(new Headers(sentPuts[0].init.headers).get('If-Match'), '"3"')
    assert.equal(new Headers(sentPuts[1].init.headers).get('If-Match'), '"4"')
    const secondBody = JSON.parse(String(sentPuts[1].init.body)) as Record<string, unknown>
    assert.equal(secondBody.chapterUrl, 'c')
    assert.equal(secondBody.chapterIndex, 2)
    assert.equal(secondBody.charOffset, 10)
    assert.equal(secondBody.scrollPosition, 0.1)
    assert.ok(seen.some(entry => entry.url.startsWith('/api/reading-progress?') && (entry.init.method ?? 'GET') === 'GET'))
    assert.ok(seen.some(entry => entry.url === '/api/books/chapters' && entry.init.method === 'POST'))
    assert.equal(saved.positionEpoch, 5)
    assert.equal(saved.chapterIndex, 2)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('409 后目录重复匹配 chapterUrl 时抛原始冲突，不猜章序也不重试 PUT', async () => {
  const realFetch = globalThis.fetch
  const seen: Seen[] = []
  globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    seen.push({ url, init })
    if (url.startsWith('/api/reading-progress?') && (init.method ?? 'GET') === 'GET') return json(latest)
    if (url === '/api/books/chapters' && init.method === 'POST') {
      return json([...toc, { index: 3, title: 'B副本', url: 'c' }])
    }
    if (url === '/api/reading-progress' && init.method === 'PUT') {
      return json({ code: 'progress_conflict', message: '进度已在别处更新', current: latest }, 409)
    }
    throw new Error(`unexpected request ${init.method ?? 'GET'} ${url}`)
  }
  try {
    await assert.rejects(
      progress.save('s', 'b', 'c', 1, 0.1, { charOffset: 10 }, 3),
      (err: unknown) => err instanceof ApiRequestError && err.status === 409 && err.code === 'progress_conflict',
    )
    assert.equal(puts(seen).length, 1)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('409 后目录请求失败或缺少 chapterUrl 时抛原始冲突，不重试 PUT', async () => {
  for (const mode of ['network', 'missing'] as const) {
    const realFetch = globalThis.fetch
    const seen: Seen[] = []
    globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      seen.push({ url, init })
      if (url.startsWith('/api/reading-progress?') && (init.method ?? 'GET') === 'GET') return json(latest)
      if (url === '/api/books/chapters' && init.method === 'POST') {
        if (mode === 'network') throw new TypeError('network failed')
        return json(toc.filter(chapter => chapter.url !== 'c'))
      }
      if (url === '/api/reading-progress' && init.method === 'PUT') {
        return json({ code: 'progress_conflict', message: '进度已在别处更新', current: latest }, 409)
      }
      throw new Error(`unexpected request ${init.method ?? 'GET'} ${url}`)
    }
    try {
      await assert.rejects(
        progress.save('s', 'b', 'c', 1, 0.1, { charOffset: 10 }, 3),
        (err: unknown) => err instanceof ApiRequestError && err.status === 409 && err.code === 'progress_conflict',
      )
      assert.equal(puts(seen).length, 1)
    } finally {
      globalThis.fetch = realFetch
    }
  }
})

test('服务端拒绝章引用（403/409 语义）时不拉目录、不重试', async () => {
  const realFetch = globalThis.fetch
  const seen: Seen[] = []
  globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    seen.push({ url, init })
    return json({ code: 'progress_chapter_ambiguous', message: '当前目录存在重复的章节地址，未猜测章节序号，阅读进度未写入', current: latest }, 409)
  }
  try {
    await assert.rejects(
      progress.save('s', 'b', 'c', 1, 0.1, { charOffset: 10 }, 3),
      (err: unknown) => err instanceof ApiRequestError && err.status === 409 && err.code === 'progress_chapter_ambiguous',
    )
    assert.equal(seen.length, 1)
    assert.equal(puts(seen).length, 1)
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
