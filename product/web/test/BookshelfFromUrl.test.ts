import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement, isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { bookshelf } from '../src/lib/api/domains/reader'
import type { SourceSummary } from '../src/lib/api/types'
import { renderPage, type PageContext } from '../src/app/pages'
import { defaultReaderSettings } from '../src/features/reader/settingsPanel/readerSettings'
import { sourceCatalogViewStatus } from '../src/lib/sourceCatalog'
import {
  AddByUrlModal,
  bookshelfImportNotice,
  bookshelfImportSourceHint,
  bookshelfImportSourceOptions,
} from '../src/features/bookshelf/AddByUrlModal'

const book = {
  sourceId: 'https://src.example',
  bookUrl: 'https://book.example/1',
  name: '测试书',
  tocUrl: 'https://book.example/1/toc',
  lastReadAt: 1,
  cachedChapters: 0,
  totalChapters: 0,
  cacheState: 'idle' as const,
  completed: false,
}

function makeSource(
  id: string,
  name: string,
  patch: Partial<SourceSummary> = {},
): SourceSummary {
  return {
    id,
    name,
    url: `https://${id}.example`,
    enabled: true,
    isJsSource: false,
    hasLogin: false,
    hasRules: true,
    updatedAt: 1,
    version: 1,
    ...patch,
  }
}

test('addFromUrl 以 POST 提交链接并省略空 sourceId', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ input, init })
    return new Response(JSON.stringify({
      sourceId: 'https://src.example',
      bookUrl: 'https://book.example/1',
      name: '测试书',
      tocUrl: 'https://book.example/1/toc',
      lastReadAt: 1,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  try {
    const item = await bookshelf.addFromUrl('https://book.example/1')
    assert.equal(item.name, '测试书')
    assert.equal(calls.length, 1)
    assert.equal(String(calls[0].input), '/api/bookshelf/from-url')
    assert.equal(calls[0].init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { url: 'https://book.example/1' })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrl 指定 sourceId 时发送裁剪后的字段', async () => {
  const originalFetch = globalThis.fetch
  let body = ''
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    body = String(init?.body)
    return new Response(JSON.stringify({
      sourceId: 'https://src.example',
      bookUrl: 'https://book.example/1',
      name: '测试书',
      tocUrl: 'https://book.example/1/toc',
      lastReadAt: 1,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  try {
    await bookshelf.addFromUrl(' https://book.example/1 ', ' https://src.example ')
    assert.deepEqual(JSON.parse(body), {
      url: ' https://book.example/1 ',
      sourceId: 'https://src.example',
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrl 透传服务端错误信息与状态码', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (): Promise<Response> => new Response(
    JSON.stringify({ code: 'no_matching_source', message: '没有匹配该链接的启用书源' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } },
  )
  try {
    await assert.rejects(
      () => bookshelf.addFromUrl('https://book.example/unknown'),
      (error: Error) => error.message.includes('没有匹配该链接的启用书源'),
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrlWithOutcome 读取新增响应头并保留书架项', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (): Promise<Response> => new Response(JSON.stringify(book), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'X-Legado-Bookshelf-Import': 'added',
    },
  })
  try {
    const result = await bookshelf.addFromUrlWithOutcome('https://book.example/1')
    assert.equal(result.outcome, 'added')
    assert.equal(result.item.name, '测试书')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrlWithOutcome 把取消信号交给 fetch', async () => {
  const originalFetch = globalThis.fetch
  const controller = new AbortController()
  let signal: AbortSignal | null | undefined
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    signal = init?.signal
    return new Response(JSON.stringify(book), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-Legado-Bookshelf-Import': 'added',
      },
    })
  }
  try {
    await bookshelf.addFromUrlWithOutcome('https://book.example/1', undefined, controller.signal)
    assert.equal(signal, controller.signal)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrlWithOutcome 读取已存在响应头', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (): Promise<Response> => new Response(JSON.stringify(book), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'X-Legado-Bookshelf-Import': 'existing',
    },
  })
  try {
    const result = await bookshelf.addFromUrlWithOutcome('https://book.example/1')
    assert.equal(result.outcome, 'existing')
    assert.equal(result.item.name, '测试书')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrlWithOutcome 缺响应头时兼容旧服务端并视为新增', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (): Promise<Response> => new Response(JSON.stringify(book), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
  try {
    assert.equal(
      (await bookshelf.addFromUrlWithOutcome('https://book.example/1')).outcome,
      'added',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('addFromUrlWithOutcome 继续透传服务端错误码与状态码', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (): Promise<Response> => new Response(
    JSON.stringify({ code: 'no_matching_source', message: '没有匹配该链接的启用书源' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } },
  )
  try {
    await assert.rejects(
      () => bookshelf.addFromUrlWithOutcome('https://book.example/unknown'),
      (error: Error & { status?: number; code?: string }) => (
        error.status === 404 && error.code === 'no_matching_source'
      ),
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('书架导入提示区分新增与已在书架', () => {
  assert.deepEqual(
    bookshelfImportNotice({ item: book, outcome: 'added' }),
    { type: 'added', message: '《测试书》已加入书架' },
  )
  assert.deepEqual(
    bookshelfImportNotice({ item: book, outcome: 'existing' }),
    { type: 'existing', message: '《测试书》已在书架' },
  )
})

test('显式选源只列启用且有规则的源，并把自动匹配放在首位', () => {
  const options = bookshelfImportSourceOptions([
    makeSource('disabled', '停用源', { enabled: false }),
    makeSource('empty', '无规则源', { hasRules: false }),
    makeSource('b', '乙源'),
    makeSource('a', '甲源'),
  ])

  assert.deepEqual(options[0], {
    value: '',
    label: '自动匹配',
    hint: '按站点与 bookUrlPattern 顺序尝试',
  })
  assert.deepEqual(options.slice(1).map(option => option.label), ['甲源', '乙源'])
  assert.equal(options.some(option => option.value === 'disabled'), false)
  assert.equal(options.some(option => option.value === 'empty'), false)
})

test('共享书源快照把 idle 归一化成 loading', () => {
  assert.equal(sourceCatalogViewStatus('idle'), 'loading')
  assert.equal(sourceCatalogViewStatus('loading'), 'loading')
  assert.equal(sourceCatalogViewStatus('ready'), 'ready')
  assert.equal(sourceCatalogViewStatus('failed'), 'failed')
})

test('链接导入的选源提示区分加载、失败、空目录与已就绪', () => {
  assert.equal(
    bookshelfImportSourceHint({ state: 'loading', usableCount: 0, error: null }),
    '正在载入可选书源；加载完成前只能使用自动匹配。',
  )
  assert.equal(
    bookshelfImportSourceHint({ state: 'loading', usableCount: 2, error: null }),
    '正在刷新可选书源；当前列表仍可使用。',
  )
  const failed = bookshelfImportSourceHint({
    state: 'failed',
    usableCount: 0,
    error: `连接失败\n    at request (${'x'.repeat(140)})`,
  })
  assert.match(failed, /^书源目录加载失败：连接失败 at request/)
  assert.ok(failed.length < 140)
  assert.doesNotMatch(failed, /\n/)
  assert.match(failed, /暂时只能自动匹配，重试后可显式选源/)
  assert.equal(
    bookshelfImportSourceHint({ state: 'ready', usableCount: 0, error: null }),
    '当前没有已启用且含规则的书源；仍可尝试自动匹配，但可能找不到可用书源。',
  )
  assert.equal(
    bookshelfImportSourceHint({
      state: 'ready',
      usableCount: 2,
      selectedSourceLabel: '甲源',
      error: null,
    }),
    '仅使用「甲源」抓取详情；失败时不会回退到其他书源。',
  )
})

test('从链接添加弹窗在已就绪但无可用源时仍默认自动匹配', () => {
  const html = renderToStaticMarkup(createElement(AddByUrlModal, {
    onAdded: () => undefined,
    onClose: () => undefined,
    sources: [],
    sourcesState: 'ready',
    sourcesError: null,
    onRetrySources: () => undefined,
  }))

  assert.match(html, /选择链接导入书源/)
  assert.match(html, /aria-label="选择链接导入书源"[\s\S]*自动匹配/)
  assert.match(html, /当前没有已启用且含规则的书源；仍可尝试自动匹配/)
  assert.match(html, /由服务端应用所选书源的规则抓取书籍详情，成功后加入书架/)
})

test('书源加载中时弹窗显示加载提示并暂禁显式选源', () => {
  const html = renderToStaticMarkup(createElement(AddByUrlModal, {
    onAdded: () => undefined,
    onClose: () => undefined,
    sources: [],
    sourcesState: 'loading',
    sourcesError: null,
    onRetrySources: () => undefined,
  }))

  assert.match(html, /正在载入可选书源；加载完成前只能使用自动匹配/)
  assert.match(html, /aria-label="选择链接导入书源"[^>]*disabled/)
  assert.doesNotMatch(html, /当前没有已启用且含规则的书源/)
  assert.doesNotMatch(html, />重试</)
})

test('书源刷新中且已有列表时保留显式选源', () => {
  const html = renderToStaticMarkup(createElement(AddByUrlModal, {
    onAdded: () => undefined,
    onClose: () => undefined,
    sources: [makeSource('a', '甲源')],
    sourcesState: 'loading',
    sourcesError: null,
    onRetrySources: () => undefined,
  }))

  assert.match(html, /正在刷新可选书源；当前列表仍可使用/)
  assert.doesNotMatch(html, /aria-label="选择链接导入书源"[^>]*disabled/)
})

test('书源加载失败时弹窗说明原因并提供重试按钮', () => {
  const html = renderToStaticMarkup(createElement(AddByUrlModal, {
    onAdded: () => undefined,
    onClose: () => undefined,
    sources: [],
    sourcesState: 'failed',
    sourcesError: 'Failed to fetch',
    onRetrySources: () => undefined,
  }))

  assert.match(html, /书源目录加载失败：Failed to fetch；暂时只能自动匹配/)
  assert.match(html, /<button[^>]*class="link-button"[^>]*>重试<\/button>/)
})

test('书架路由把共享书源目录状态与重试动作原样交给书架页', () => {
  const retrySources = () => undefined
  const context: PageContext = {
    sources: [makeSource('a', '甲源')],
    sourcesState: 'failed',
    sourcesError: 'Failed to fetch',
    selected: null,
    settings: defaultReaderSettings,
    settingsSections: [],
    tocRulesSignal: 0,
    refreshSources: retrySources,
    onSelectSource: () => undefined,
    openBook: () => undefined,
    openShelfItem: () => undefined,
    openExploreDetail: async () => undefined,
    onSettingsChange: () => undefined,
    openModal: () => undefined,
    openPageDialog: () => undefined,
    openTocRules: () => undefined,
  }
  const page = renderPage('shelf', context)
  assert.ok(isValidElement<{
    sourcesState: string
    sourcesError: string | null
    onRetrySources: () => void
  }>(page))
  assert.equal(page.props.sourcesState, 'failed')
  assert.equal(page.props.sourcesError, 'Failed to fetch')
  assert.equal(page.props.onRetrySources, retrySources)
})
