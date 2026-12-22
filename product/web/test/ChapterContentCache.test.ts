/**
 * R2-01 判据：正文请求身份必须能区分「同一 chapterUrl 的不同书 / 不同书源」。
 *
 * 这条判据对应 `docs/refactor/R2-阅读位置恢复与请求身份-研究卡.md` 的 H2：
 * 正文接口的入参本来就是 `{ sourceId, chapterUrl, bookUrl }`，只看 URL 的缓存/在飞表
 * 会把上一本书（或换源前那个源）的正文喂给当前章。
 *
 * 两层都钉：
 * - `book.content` 的跨组件在飞表（`lib/api/domains/search.ts`）——同一章跨书并发时必须各发一次；
 * - 阅读器预取缓存（`content/chapterContentCache.ts`）——含换源 `clear()` 之后迟到回包不得写回。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { book } from '../src/lib/api.ts'
import {
  PRELOAD_CAPACITY,
  ChapterContentCache,
  chapterContentKey,
  type ChapterContentIdentity,
} from '../src/features/reader/content/chapterContentCache.ts'

const identity = (over: Partial<ChapterContentIdentity> = {}): ChapterContentIdentity => ({
  sourceId: 'src-1',
  bookUrl: 'https://book.test/a',
  chapterUrl: 'https://book.test/ch/1',
  ...over,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

test('R2-01 键：同一 chapterUrl 在不同书 / 不同书源下是不同身份', () => {
  const base = identity()
  assert.notEqual(chapterContentKey(base), chapterContentKey({ ...base, bookUrl: 'https://book.test/b' }))
  assert.notEqual(chapterContentKey(base), chapterContentKey({ ...base, sourceId: 'src-2' }))
  assert.equal(chapterContentKey(base), chapterContentKey(identity()))
})

test('R2-01 book.content：同一章、不同书的并发请求必须各发一次，不能复用别的书的在飞回包', async () => {
  const originalFetch = globalThis.fetch
  const pending: Array<{ bookUrl: string; respond: (content: string) => void }> = []
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { bookUrl?: string }
    return new Promise<Response>(resolve => {
      pending.push({
        bookUrl: body.bookUrl ?? '',
        respond: content => resolve(new Response(JSON.stringify({ title: '章', content }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })),
      })
    })
  }
  try {
    const a = book.content('src-1', 'https://book.test/ch/1', 'https://book.test/a')
    const b = book.content('src-1', 'https://book.test/ch/1', 'https://book.test/b')
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(pending.length, 2, '同一 chapterUrl 换书后必须重新回源，不能吃上一本书的在飞回包')
    pending.find(item => item.bookUrl === 'https://book.test/a')?.respond('A 的正文')
    pending.find(item => item.bookUrl === 'https://book.test/b')?.respond('B 的正文')
    assert.equal((await a).content, 'A 的正文')
    assert.equal((await b).content, 'B 的正文')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('R2-01 缓存：同身份并发只回源一次，命中后不再回源', async () => {
  const calls: ChapterContentIdentity[] = []
  const cache = new ChapterContentCache(async id => { calls.push(id); return { content: '正文', mediaUrl: null } })
  const [one, two] = await Promise.all([cache.request(identity()), cache.request(identity())])
  assert.equal(calls.length, 1)
  assert.equal(one?.content, '正文')
  assert.equal(two?.content, '正文')
  assert.equal((await cache.request(identity()))?.content, '正文')
  assert.equal(calls.length, 1, '命中的第二次请求必须走缓存')
  assert.ok(cache.has(identity()))
})

test('R2-01 缓存：同一 chapterUrl 换书/换源不许串正文（H2）', async () => {
  const served: Record<string, string> = {
    'https://book.test/a': 'A 的正文',
    'https://book.test/b': 'B 的正文',
  }
  const cache = new ChapterContentCache(async id => ({ content: served[id.bookUrl] ?? '?', mediaUrl: null }))
  const a = await cache.request(identity())
  const b = await cache.request(identity({ bookUrl: 'https://book.test/b' }))
  const c = await cache.request(identity({ sourceId: 'src-2' }))
  assert.equal(a?.content, 'A 的正文')
  assert.equal(b?.content, 'B 的正文', '换书后同一 URL 不能拿到上一本书的缓存')
  assert.equal(c?.content, 'A 的正文', '换源同 URL 也要按新身份回源（这里服务端恰好给了同文，但键必须不同）')
  cache.forget(identity({ bookUrl: 'https://book.test/b' }))
  assert.ok(cache.has(identity()), 'forget 只许删指定身份，不能误删别条')
})

test('R2-01 缓存：失败不写缓存，下次重试仍会回源', async () => {
  let attempt = 0
  const cache = new ChapterContentCache(async () => {
    attempt += 1
    if (attempt === 1) throw new Error('网络断了')
    return { content: '第二次成功', mediaUrl: null }
  })
  assert.equal(await cache.request(identity()), null)
  assert.equal(cache.has(identity()), false, '失败不能留一条空缓存')
  assert.equal((await cache.request(identity()))?.content, '第二次成功')
  assert.equal(attempt, 2)
})

test('正文校验：空文本不是成功缓存，重试会重新回源', async () => {
  let attempt = 0
  const cache = new ChapterContentCache(async () => {
    attempt += 1
    return attempt === 1
      ? { content: '  \n\t', mediaUrl: null }
      : { content: '恢复后的正文', mediaUrl: null }
  })

  assert.equal(await cache.request(identity()), null)
  assert.equal(cache.has(identity()), false, '空正文不能留下成功缓存')
  assert.equal((await cache.request(identity()))?.content, '恢复后的正文')
  assert.equal(attempt, 2)
})

test('正文校验：纯媒体章允许空文本，并保留 mediaUrl', async () => {
  let loads = 0
  const cache = new ChapterContentCache(async () => ({
    content: '',
    mediaUrl: `  https://media.test/chapter.mp3?load=${++loads}  `,
  }))

  assert.deepEqual(await cache.request(identity()), {
    content: '',
    mediaUrl: 'https://media.test/chapter.mp3?load=1',
  })
  assert.equal(cache.has(identity()), true)
  assert.deepEqual(await cache.request(identity()), {
    content: '',
    mediaUrl: 'https://media.test/chapter.mp3?load=1',
  }, '命中缓存必须保留媒体地址，不能第二次变成空章')
  assert.equal(loads, 1, '第二次必须命中缓存')
})

test(`R2-01 缓存：只留最近 ${PRELOAD_CAPACITY} 条，长书不会无界增长`, async () => {
  const cache = new ChapterContentCache(async id => ({ content: id.chapterUrl, mediaUrl: null }))
  const urls = Array.from({ length: PRELOAD_CAPACITY + 2 }, (_, index) => `https://book.test/ch/${index}`)
  for (const chapterUrl of urls) await cache.request(identity({ chapterUrl }))
  assert.equal(cache.has(identity({ chapterUrl: urls[0] })), false, '最早的一条要被淘汰')
  assert.ok(cache.has(identity({ chapterUrl: urls.at(-1)! })))
})

test('R2-01 缓存：换源 clear() 之后，清除前发出的在飞回包不许再写回（H2 的关键一条）', async () => {
  const first = deferred<{ content: string; mediaUrl: string | null }>()
  let loads = 0
  const cache = new ChapterContentCache(async () => {
    loads += 1
    if (loads === 1) return first.promise
    return { content: '换源后的正文', mediaUrl: null }
  })
  const stale = cache.request(identity())
  await new Promise(resolve => setTimeout(resolve, 0))
  cache.clear()
  first.resolve({ content: '换源前的旧正文', mediaUrl: null })
  assert.equal((await stale)?.content, '换源前的旧正文', '已发出的调用方仍拿到自己的回包')
  assert.equal(cache.has(identity()), false, 'clear() 之前的回包不能重新填满缓存')
  assert.equal((await cache.request(identity()))?.content, '换源后的正文')
  assert.equal(loads, 2)
})

// ── R3：可中止的正文请求（取消是「真中止」，不是「丢弃结果」） ────────────────

test('R3 中止：单个消费者取消不得掐断共享请求，最后一个退出才真中止', async () => {
  const gate = deferred<{ content: string; mediaUrl: string | null }>()
  let loadSignal: AbortSignal | undefined
  const cache = new ChapterContentCache(async (_id, signal) => {
    loadSignal = signal
    return gate.promise
  })
  const first = new AbortController()
  const second = new AbortController()
  const a = cache.request(identity(), first.signal)
  const b = cache.request(identity(), second.signal)
  assert.equal(loadSignal?.aborted, false)

  first.abort()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(loadSignal?.aborted, false, '还有人等着这份正文，不能因为一个人走了就掐断网络')
  assert.equal(await a, null, '取消方拿到空结果，交给调用方的 cancelled 守卫处理')

  gate.resolve({ content: '共享请求的正文', mediaUrl: null })
  assert.equal((await b)?.content, '共享请求的正文')
  assert.equal(cache.has(identity()), true, '请求本身成功，缓存照写')

  const third = new AbortController()
  const c = cache.request(identity({ chapterUrl: 'https://book.test/ch/2' }), third.signal)
  third.abort()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(await c, null)
})

test('R3 中止：全部取消才发 abort、不写缓存，下一次照样回源', async () => {
  let aborted = false
  let loads = 0
  const cache = new ChapterContentCache(async (_id, signal) => {
    loads += 1
    if (loads === 1) {
      // 真实 loader（fetch）在 abort 时是 reject，不是「稍后照常回包」。
      return new Promise<{ content: string; mediaUrl: string | null }>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    }
    return { content: '重新回源的正文', mediaUrl: null }
  })
  const ctrl = new AbortController()
  const pending = cache.request(identity(), ctrl.signal)
  ctrl.abort()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(aborted, true, '唯一的消费者走了，网络请求要真的中止')
  assert.equal(await pending, null)
  assert.equal(cache.has(identity()), false, '被中止的请求不许写缓存')

  const next = await cache.request(identity())
  assert.equal(next?.content, '重新回源的正文', '下一次请求重新回源（换一份新请求）')
  assert.equal(loads, 2)
})

test('R3 中止：clear()（换源/刷新目录）要中止在飞预取，不留无人认领的僵尸网络', async () => {
  let aborted = false
  const cache = new ChapterContentCache(
    (_id, signal) =>
      new Promise<{ content: string; mediaUrl: string | null }>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
      }),
  )
  const pending = cache.request(identity())
  await new Promise(resolve => setTimeout(resolve, 0))
  cache.clear()
  assert.equal(aborted, true, 'clear 之后在飞请求要真的中止')
  assert.equal(await pending, null)
  assert.equal(cache.has(identity()), false, '被中止的请求不许写回缓存')
})

test('R3 中止：book.content 把调用方的 signal 一路带到 fetch，不吞掉 AbortError', async () => {
  const originalFetch = globalThis.fetch
  let seen: AbortSignal | undefined
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    seen = init?.signal ?? undefined
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
  }
  try {
    const ctrl = new AbortController()
    const pending = book.content('src-r3', 'https://book.test/ch/r3', 'https://book.test/r3', ctrl.signal)
    ctrl.abort()
    assert.equal(seen?.aborted, true, 'signal 必须真的交给 fetch')
    await assert.rejects(pending, (err: unknown) => (err as Error).name === 'AbortError')
  } finally {
    globalThis.fetch = originalFetch
  }
})
