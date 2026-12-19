/**
 * 阅读器正文竞态的真实浏览器边界。
 *
 * 覆盖四个用户可见问题：
 * 1. 快速切章时，前一次请求必须真中止；迟到的旧回包不能盖住当前章。
 * 2. 请求中关闭阅读器必须真中止；重新打开仍会重新回源。
 * 3. API 返回空文本且无媒体地址时必须显示失败，重试成功后正文才落版。
 * 4. IndexedDB 只有空白正文且回源失败时，不能把空壳伪装成可用缓存。
 *
 * 本脚本拦截 Vite 开发页面的网络，只允许来源自带的模块和白名单 API：
 *   $env:LEGADO_WEB_URL='http://127.0.0.1:5174'
 *   node product/tools/verify/reader-content-race-check.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { SHOTS as DEFAULT_SHOTS, chromePath, launchOptions } from './env.mjs'

const require = createRequire(path.join(import.meta.dirname, '../../web/package.json'))
const puppeteer = require('puppeteer-core')
const BASE = new URL(process.env.LEGADO_WEB_URL || 'http://127.0.0.1:5174')
const SHOTS = path.resolve(process.env.SHOTS || DEFAULT_SHOTS)
const FIXTURE_PATH = '/__reader-content-race-check'
const SOURCE = 'reader-content-race-source'
const BOOK = 'https://reader-content-race.invalid/book'
const CHAPTER_COUNT = 12
const chapters = Array.from({ length: CHAPTER_COUNT }, (_, index) => ({
  index,
  title: `第${index + 1}章 正文竞态`,
  url: `${BOOK}/chapter/${index}`,
}))
const details = {
  sourceId: SOURCE,
  name: '正文竞态测试夹具',
  author: '回归脚本',
  tocUrl: `${BOOK}/toc`,
  sourceType: 0,
  coverUrl: '',
}
const openBook = { details, bookUrl: BOOK, chapters }
const contentFor = index =>
  `〔当前正文${index + 1}〕这是正文竞态夹具。` +
  '只有当前章节的标题和编号应该出现在阅读区域，迟到回包与空白缓存都不能覆盖它。'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function eventually(predicate, message, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await pause(35)
  }
  throw new Error(`超时：${message}`)
}

function validateIdentity(body) {
  assert.equal(body.sourceId, SOURCE, 'sourceId 必须属于夹具')
  assert.equal(body.bookUrl, BOOK, 'bookUrl 必须属于夹具')
}

function fixtureModule() {
  return `const policy = document.createElement('meta');
policy.httpEquiv = 'Content-Security-Policy';
policy.content = "worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'";
document.head.appendChild(policy);
const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
  constructor(url, protocols) {
    const target = new URL(url, location.href);
    const expected = new URL(location.origin); expected.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (target.origin !== expected.origin || target.pathname !== '/' || protocols !== 'vite-hmr') {
      console.error('Fixture blocked websocket: ' + target.href);
      throw new Error('Unexpected websocket');
    }
    super(url, protocols);
  }
};
const { ReaderScreen } = await import('/src/features/reader/ReaderScreen.tsx');
const { defaultReaderSettings } = await import('/src/features/reader/settingsPanel/readerSettings.ts');
const { default: React } = await import('/node_modules/.vite/deps/react.js');
const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
await import('/src/styles.css');
await import('/src/ui/material/glass.css');
const book = ${JSON.stringify(openBook)};
function Fixture() {
  const [state, setState] = React.useState({ open: true, start: 0, episode: 0 });
  const [settings, setSettings] = React.useState({ ...defaultReaderSettings,
    pageMode: 'paginate', pageAnim: 'none', columnMode: 'single', scriptMode: 'off', ttsEngine: 'webSpeech' });
  const close = React.useCallback(() => setState(current => ({ ...current, open: false })), []);
  const openAt = React.useCallback(index => setState(current =>
    ({ open: true, start: index, episode: current.episode + 1 })), []);
  React.useLayoutEffect(() => {
    window.__contentRaceCheck = { isOpen: state.open, start: state.start, close, openAt };
  }, [state.open, state.start, close, openAt]);
  return state.open ? React.createElement(ReaderScreen, {
    key: state.episode,
    openBook: book,
    startIndex: state.start,
    settings,
    onSettingsChange: setSettings,
    onClose: close,
    sources: [],
  }) : React.createElement('p', { id: 'reader-closed' }, '阅读器已关闭');
}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));`
}

class RaceHarness {
  constructor(page) {
    this.page = page
    this.contentCounts = new Map()
    this.failures = []
    this.violations = []
    this.errors = []
    this.modeByUrl = new Map()
    this.holdUrl = null
    this.held = null
    this.tasks = new Set()
  }

  setMode(url, mode) {
    this.modeByUrl.set(url, mode)
  }

  holdNext(url) {
    assert.equal(this.holdUrl, null, '同一时间只允许 hold 一个正文请求')
    let release
    const gate = new Promise(resolve => { release = resolve })
    this.holdUrl = url
    this.held = { url, gate, release: () => { this.holdUrl = null; release() } }
  }

  release() {
    this.held?.release()
  }

  async install() {
    const page = this.page
    await page.setBypassServiceWorker(true)
    await page.setCacheEnabled(false)
    await page.setRequestInterception(true)
    page.on('pageerror', error => this.errors.push(String(error.stack || error)))
    page.on('requestfailed', request => {
      if (new URL(request.url()).pathname === '/api/books/content') {
        let chapterUrl = ''
        try {
          chapterUrl = JSON.parse(request.postData() ?? '{}').chapterUrl ?? ''
        } catch {
          // 失败事件里 JSON 缺失时仍保留 API 地址，清理阶段会作为未归属失败暴露。
        }
        this.failures.push({
          url: chapterUrl,
          apiUrl: request.url(),
          text: request.failure()?.errorText ?? 'unknown',
        })
      }
    })
    page.on('request', request => {
      const task = this.route(request).catch(async error => {
        this.violations.push(`${request.method()} ${request.url()}: ${error.message}`)
        if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => {})
      })
      this.tasks.add(task)
      void task.then(() => this.tasks.delete(task))
    })
  }

  async route(request) {
    const url = new URL(request.url())
    const method = request.method()
    const pathname = decodeURIComponent(url.pathname)
    const json = (body, status = 200) => request.respond({
      status,
      contentType: 'application/json; charset=utf-8',
      headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify(body),
    })

    if (url.protocol === 'data:' || url.protocol === 'blob:') return request.continue()
    if (url.origin !== BASE.origin) throw new Error('禁止外部网络')
    if (pathname === FIXTURE_PATH && method === 'GET') return request.continue()
    if (pathname === '/src/main.tsx' && method === 'GET') {
      return request.respond({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: fixtureModule(),
        headers: { 'Cache-Control': 'no-store' },
      })
    }
    if (['/favicon.ico', '/favicon-32.png', '/favicon-48.png', '/apple-touch-icon.png'].includes(pathname)
      && method === 'GET') return request.respond({ status: 204 })

    const body = request.postData() ? JSON.parse(request.postData()) : {}
    if (pathname === '/healthz' && method === 'GET') {
      return json({ status: 'ok', version: 'fixture', rev: 0, sha: 'fixture' })
    }
    if (pathname === '/api/auth/status' && method === 'GET') {
      return json({ authenticated: true, csrfToken: 'fixture-only' })
    }
    if (pathname === '/api/books/content' && method === 'POST') {
      validateIdentity(body)
      const chapter = chapters.find(item => item.url === body.chapterUrl)
      assert.ok(chapter, '不允许读取夹具以外的正文')
      const count = (this.contentCounts.get(chapter.url) ?? 0) + 1
      this.contentCounts.set(chapter.url, count)
      if (this.holdUrl === chapter.url && count === 1) await this.held.gate
      const mode = this.modeByUrl.get(chapter.url) ?? 'ok'
      if (mode === 'error') return json({ code: 'upstream_failed', message: '模拟回源失败' }, 502)
      if (mode === 'blank') return json({ title: chapter.title, content: '  \n\t', mediaUrl: null })
      return json({ title: chapter.title, content: contentFor(chapter.index), mediaUrl: null })
    }
    if (pathname === '/api/books/details' && method === 'POST') {
      validateIdentity(body)
      return json(details)
    }
    if (pathname === '/api/books/chapters' && method === 'POST') {
      assert.equal(body.sourceId, SOURCE)
      assert.ok([BOOK, details.tocUrl].includes(body.bookUrl))
      return json(chapters)
    }
    if (pathname === '/api/bookshelf' && method === 'GET') {
      return json([{
        sourceId: SOURCE,
        bookUrl: BOOK,
        name: details.name,
        author: details.author,
        tocUrl: details.tocUrl,
        chapterIndex: 0,
        scrollPosition: 0,
        lastReadAt: 1,
        cachedChapters: 0,
        totalChapters: chapters.length,
        cacheState: 'idle',
        completed: false,
      }])
    }
    if (pathname === '/api/bookshelf/cached-chapters' && method === 'GET') {
      return json({ cachedChapterUrls: [], cachedWordCounts: [] })
    }
    if (pathname === '/api/notes' && method === 'GET') return json([])
    if (['/api/replace-rules', '/api/tts/voices'].includes(pathname) && method === 'GET') return json([])
    if (pathname === '/api/reading-progress' && (method === 'PUT' || method === 'GET')) return json(null)
    if (pathname === '/api/reading-log' && method === 'POST') {
      return json({ ...body, id: 1, createdAt: Date.now() })
    }
    if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/healthz')) {
      throw new Error(`未列入 stub 的 API：${method} ${pathname}`)
    }

    const viteModule = ['/@vite/client', '/@react-refresh'].includes(pathname)
      || ((pathname.startsWith('/src/') || pathname.startsWith('/node_modules/'))
        && /\.(?:tsx?|jsx?|mjs|css|svg|png|woff2?|ttf)$/.test(pathname))
    if (method === 'GET' && viteModule && !pathname.split('/').includes('..')) return request.continue()
    throw new Error('未列入白名单的开发资源')
  }

  count(url) {
    return this.contentCounts.get(url) ?? 0
  }

  failureFor(url, fragment) {
    return this.failures.some(item => item.url === url && item.text.includes(fragment))
  }

  async cleanup() {
    this.release()
    await this.page.evaluate(() => window.__contentRaceCheck?.close()).catch(() => {})
    await Promise.all([...this.tasks])
    assert.deepEqual(this.violations, [], '网络白名单或拦截器错误')
    assert.deepEqual(this.errors, [], 'pageerror / unhandled rejection')
  }
}

async function pressNext(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      code: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    }))
  })
}

async function waitSession(page, index) {
  await page.waitForFunction(
    expected => Number(document.querySelector('main.reader-workspace')?.dataset.sessionIndex) === expected,
    { timeout: 15000 },
    index,
  )
}

async function waitText(page, text) {
  try {
    await page.waitForFunction(
      expected => document.querySelector('.reading-content, .reader-paginated-column-body')
        ?.textContent?.includes(expected),
      { timeout: 20000 },
      text,
    )
  } catch (error) {
    const state = await page.evaluate(expected => ({
      url: location.href,
      root: document.querySelector('#root')?.innerHTML.slice(0, 1000) ?? '',
      text: document.querySelector('.reading-content, .reader-paginated-column-body')?.textContent ?? '',
      alert: document.querySelector('.reader-error[role="alert"]')?.textContent ?? '',
      loading: !!document.querySelector('.reader-status'),
      expected,
    }), text).catch(cause => ({ evaluateError: String(cause) }))
    await screenshot(page, 'reader-content-race-wait-text-failed.png').catch(() => {})
    console.error('WAIT_TEXT_STATE ' + JSON.stringify(state))
    throw error
  }
}

async function screenshot(page, filename) {
  const destination = path.join(SHOTS, filename)
  await page.screenshot({ path: destination, fullPage: false })
  console.log(`SHOT ${destination}`)
}

let browser
let passed = 0
let failed = 0
const check = (label, condition, detail = '') => {
  if (condition) {
    passed += 1
    console.log(`  PASS ${label}${detail ? `  — ${detail}` : ''}`)
  } else {
    failed += 1
    console.log(`  FAIL ${label}${detail ? `  — ${detail}` : ''}`)
  }
}

try {
  assert.ok(['http:', 'https:'].includes(BASE.protocol) && BASE.pathname === '/' && !BASE.search && !BASE.hash,
    'LEGADO_WEB_URL 必须是 Vite 服务 origin，不含路径、查询或 hash')
  const reachable = await fetch(new URL('/@vite/client', BASE.origin)).then(response => response.ok).catch(() => false)
  if (!reachable) {
    failed += 1
    throw new Error(`未发现 Vite dev origin ${BASE.origin}`)
  }
  assert.ok(chromePath(), '请通过 LEGADO_CHROME 指定 Chrome/Edge')
  fs.mkdirSync(SHOTS, { recursive: true })
  browser = await puppeteer.launch(launchOptions())

  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  await page.setViewport({ width: 1100, height: 844, deviceScaleFactor: 1 })
  const harness = new RaceHarness(page)
  try {
    await harness.install()
    await page.goto(new URL(FIXTURE_PATH, BASE.origin).href, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await waitText(page, '〔当前正文1〕')
    check('首章正文正常落版', harness.count(chapters[0].url) === 1,
      `第 1 章请求 ${harness.count(chapters[0].url)} 次`)

    // 跳到尚未被预取的章：该章请求被人为挂起，下一次切章应中止它。
    // 用相距较远的章节，避免首章预取提前完成造成“假在飞”。
    harness.holdNext(chapters[6].url)
    await page.evaluate(() => window.__contentRaceCheck.openAt(6))
    await waitSession(page, 6)
    await eventually(() => harness.count(chapters[6].url) === 1, '第 7 章请求进入在飞状态')
    await pressNext(page)
    await waitSession(page, 7)
    await waitText(page, '〔当前正文8〕')
    harness.release()
    await pause(500)
    const afterLateReply = await page.evaluate(() => ({
      session: Number(document.querySelector('main.reader-workspace')?.dataset.sessionIndex),
      text: document.querySelector('.reading-content, .reader-paginated-column-body')?.textContent ?? '',
    }))
    check('迟到旧章回包不覆盖当前章',
      afterLateReply.session === 7 && afterLateReply.text.includes('〔当前正文8〕')
        && !afterLateReply.text.includes('〔当前正文7〕'),
      `session=${afterLateReply.session} text=${afterLateReply.text.slice(0, 120)}`)
    check('快速切章会真正中止旧请求',
      harness.failureFor(chapters[6].url, 'ABORTED'),
      harness.failures.map(item => `${new URL(item.apiUrl).pathname}:${item.text}`).join(', '))
    await screenshot(page, 'reader-content-race-late-reply.png')

    // 关闭阅读器：在飞请求必须中止；重新打开同一章要重新回源。
    harness.holdNext(chapters[11].url)
    await page.evaluate(() => window.__contentRaceCheck.openAt(11))
    await waitSession(page, 11)
    await eventually(() => harness.count(chapters[11].url) === 1, '第 12 章请求进入在飞状态')
    await page.evaluate(() => window.__contentRaceCheck.close())
    await page.waitForSelector('#reader-closed')
    await eventually(
      () => harness.failureFor(chapters[11].url, 'ABORTED'),
      '关闭阅读器后第 12 章请求中止',
    )
    harness.release()
    await page.evaluate(() => window.__contentRaceCheck.openAt(11))
    try {
      await eventually(
        () => harness.count(chapters[11].url) === 2,
        '重新打开第 12 章发起第二次请求',
      )
      await waitText(page, '〔当前正文12〕')
    } catch (error) {
      const state = await page.evaluate(() => ({
        session: Number(document.querySelector('main.reader-workspace')?.dataset.sessionIndex),
        text: document.querySelector('.reading-content, .reader-paginated-column-body')?.textContent ?? '',
        alert: document.querySelector('.reader-error[role="alert"]')?.textContent ?? '',
        loading: !!document.querySelector('.reader-status'),
        closed: !!document.querySelector('#reader-closed'),
      }))
      await screenshot(page, 'reader-content-race-reopen-failed.png')
      console.error('REOPEN_STATE ' + JSON.stringify({
        requested: harness.count(chapters[11].url),
        failures: harness.failures,
        state,
      }))
      throw error
    }
    check('关闭阅读器会中止在飞正文请求',
      harness.failureFor(chapters[11].url, 'ABORTED'))
    check('重新打开会重新回源，不吞旧的半截结果',
      harness.count(chapters[11].url) === 2,
      `第 12 章请求 ${harness.count(chapters[11].url)} 次`)

    // 空白回包不是成功：应报错；点“重新加载”后成功正文落版。
    harness.setMode(chapters[4].url, 'blank')
    await page.evaluate(() => window.__contentRaceCheck.openAt(4))
    await page.waitForSelector('.reader-error[role="alert"]', { timeout: 20000 })
    const blankState = await page.evaluate(() => ({
      text: document.querySelector('.reading-content, .reader-paginated-column-body')?.textContent ?? '',
      alert: document.querySelector('.reader-error[role="alert"]')?.textContent ?? '',
      loading: !!document.querySelector('.reader-status'),
    }))
    check('空正文且无媒体地址显示失败而不是空白成功',
      blankState.alert.includes('无法读取正文') && !blankState.loading,
      blankState.alert.slice(0, 80))
    harness.setMode(chapters[4].url, 'ok')
    await page.click('.reader-error-retry')
    await waitText(page, '〔当前正文5〕')
    check('空回包不写成功缓存，重新加载会回源',
      harness.count(chapters[4].url) === 2,
      `第 5 章请求 ${harness.count(chapters[4].url)} 次`)
    await screenshot(page, 'reader-content-race-empty-retry.png')

    // 损坏的离线正文 + 回源失败不能伪装成成功。
    await page.evaluate(async ({ sourceId, bookUrl, chapterUrl }) => {
      const storage = await import('/src/lib/offlineStorage.ts')
      await storage.putOfflineChapter(sourceId, bookUrl, chapterUrl, '损坏缓存', '  \n\t')
    }, { sourceId: SOURCE, bookUrl: BOOK, chapterUrl: chapters[5].url })
    harness.setMode(chapters[5].url, 'error')
    await page.evaluate(() => window.__contentRaceCheck.openAt(5))
    await page.waitForSelector('.reader-error[role="alert"]', { timeout: 20000 })
    const corruptState = await page.evaluate(() => ({
      text: document.querySelector('.reading-content, .reader-paginated-column-body')?.textContent ?? '',
      alert: document.querySelector('.reader-error[role="alert"]')?.textContent ?? '',
    }))
    check('空白离线正文不能掩盖回源失败',
      corruptState.alert.length > 0 && !corruptState.text.includes('损坏缓存'))
    await screenshot(page, 'reader-content-race-corrupt-offline.png')

    await harness.cleanup()
  } catch (error) {
    await harness.cleanup().catch(() => {})
    console.error('BROWSER_ERRORS ' + JSON.stringify({
      errors: harness.errors,
      violations: harness.violations,
    }))
    throw error
  }
} catch (error) {
  failed += 1
  console.error(`  FAIL ${error?.stack || error}`)
} finally {
  await browser?.close().catch(() => {})
}

console.log(`\n结果：${passed} 通过 / ${failed} 失败`)
if (failed > 0) process.exitCode = 1
