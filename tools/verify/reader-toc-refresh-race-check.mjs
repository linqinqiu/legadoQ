// H3 regression: a delayed body refresh from book A must not repopulate book B's flow window.
// Isolated Vite origin only; every API request is intercepted and external traffic is blocked.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromePath, launchOptions } from './env.mjs'

const require = createRequire(path.join(import.meta.dirname, '../../web/package.json'))
const puppeteer = require('puppeteer-core')
const BASE = new URL(process.env.LEGADO_WEB_URL || 'http://127.0.0.1:5174')
const FIXTURE_PATH = '/__reader-toc-refresh-race-check'
const SHARED_CHAPTER = 'https://reader-toc-race.invalid/chapter/shared'
const BOOK_A = { details: { sourceId: 'race-source-a', name: '旧书' }, bookUrl: 'https://reader-toc-race.invalid/book/a' }
const BOOK_B = { details: { sourceId: 'race-source-b', name: '新书' }, bookUrl: 'https://reader-toc-race.invalid/book/b' }
const OLD_CONTENT = '旧书刷新迟到正文'

const fixture = `
const { useReaderTocMaintenance } = await import('/src/features/reader/hooks/useReaderTocMaintenance.ts');
const { default: React } = await import('/node_modules/.vite/deps/react.js');
const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
const bookA = ${JSON.stringify(BOOK_A)};
const bookB = ${JSON.stringify(BOOK_B)};
const chapterA = { index: 0, title: '旧书章节', url: ${JSON.stringify(SHARED_CHAPTER)} };
function Fixture() {
  const [book, setBook] = React.useState(bookA);
  const [tail, setTail] = React.useState([{ chapter: chapterA, content: '旧书原正文' }]);
  const tailRef = React.useRef(tail); tailRef.current = tail;
  const headRef = React.useRef([]);
  const currentChapterUrlRef = React.useRef('https://reader-toc-race.invalid/current-anchor');
  const chapterBaseContentRef = React.useRef('');
  const maintenance = useReaderTocMaintenance({
    currentBook: book, setCurrentBook: setBook, chapterIndex: 0, goToChapter: () => {},
    setFlowKey: () => {}, setFlowTail: setTail, setFlowHead: () => {}, setShelfTocRule: () => {},
    forgetCachedContent: () => {}, clearPreload: () => {}, syncCacheStatus: () => Promise.resolve(),
    chapter: chapterA, flowTailRef: tailRef, flowHeadRef: headRef, currentChapterUrlRef,
    chapterBaseContentRef, setContent: () => {}, setMediaUrl: () => {}, setLoadedChapterUrl: () => {},
    setLoading: () => {}, setMessage: () => {}, setCachedChapterUrls: () => {}, setChapterWordCounts: () => {},
  });
  React.useLayoutEffect(() => {
    window.__race = {
      refresh: () => maintenance.handleChaptersRefreshed([chapterA.url]),
      switchBook: () => { setBook(bookB); setTail([]); },
    };
  }, [maintenance.handleChaptersRefreshed]);
  return React.createElement('main', { 'data-book': book.bookUrl, 'data-tail-count': tail.length },
    React.createElement('p', null, book.details.name),
    ...tail.map(item => React.createElement('p', { key: item.chapter.url }, item.content)));
}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));`

let browser
let heldResponse
let contentRequestCount = 0
let failures = 0
let passed = 0

try {
  assert.ok(['http:', 'https:'].includes(BASE.protocol) && BASE.pathname === '/' && !BASE.search && !BASE.hash,
    'LEGADO_WEB_URL 必须是 Vite 服务 origin')
  const reachable = await fetch(new URL('/@vite/client', BASE.origin)).then(response => response.ok).catch(() => false)
  if (!reachable) {
    console.log(`NOTE reader-toc-refresh-race-check: 未发现 Vite dev origin ${BASE.origin}，未执行`)
    process.exitCode = 1
  } else {
    assert.ok(chromePath(), '请通过 LEGADO_CHROME 指定 Chrome/Edge')
    browser = await puppeteer.launch(launchOptions())
    const context = await browser.createBrowserContext()
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => console.error(`PAGEERROR ${error.stack || error}`))
    page.on('console', message => {
      if (message.type() === 'error') console.error(`CONSOLE ${message.text()}`)
    })
    await page.setRequestInterception(true)
    page.on('request', request => {
      void (async () => {
        const url = new URL(request.url())
        if (url.protocol === 'data:' || url.protocol === 'blob:') return request.continue()
        if (url.origin !== BASE.origin) throw new Error(`禁止外部网络：${url.href}`)
        if (url.pathname === FIXTURE_PATH) return request.continue()
        if (['/favicon.ico', '/favicon-32.png', '/favicon-48.png', '/apple-touch-icon.png'].includes(url.pathname)) {
          return request.respond({ status: 204 })
        }
        if (url.pathname === '/src/main.tsx') return request.respond({
          status: 200, contentType: 'application/javascript; charset=utf-8', body: fixture,
        })
        if (url.pathname === '/api/auth/status' && request.method() === 'GET') return request.respond({
          status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: true, csrfToken: 'fixture' }),
        })
        if (url.pathname === '/api/books/content' && request.method() === 'POST') {
          contentRequestCount += 1
          const body = JSON.parse(request.postData() || '{}')
          assert.equal(body.sourceId, BOOK_A.details.sourceId)
          assert.equal(body.bookUrl, BOOK_A.bookUrl)
          assert.equal(body.chapterUrl, SHARED_CHAPTER)
          return await new Promise(resolve => {
            heldResponse = () => resolve(request.respond({
              status: 200, contentType: 'application/json',
              body: JSON.stringify({ title: '旧书章节', content: OLD_CONTENT }),
            }))
          })
        }
        if (url.pathname === '/healthz' && request.method() === 'GET') return request.respond({
          status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok' }),
        })
        const viteModule = url.pathname === '/@vite/client' || url.pathname === '/@react-refresh'
          || ((url.pathname.startsWith('/src/') || url.pathname.startsWith('/node_modules/'))
            && /\.(?:tsx?|jsx?|mjs|css)$/.test(url.pathname))
        if (request.method() === 'GET' && viteModule && !url.pathname.split('/').includes('..')) return request.continue()
        throw new Error(`未列入白名单：${request.method()} ${url.pathname}`)
      })().catch(error => {
        failures += 1
        console.error(`FAIL request: ${error.message}`)
        if (!request.isInterceptResolutionHandled()) void request.abort()
      })
    })
    await page.goto(new URL(FIXTURE_PATH, BASE.origin).href, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForFunction(() => Boolean(window.__race), { timeout: 20000 })
    await page.evaluate(() => window.__race.refresh())
    await page.waitForFunction(() => document.querySelector('main')?.dataset.tailCount === '1')
    console.log('CHECK initial flow window rendered')
    assert.equal(contentRequestCount, 1, '刷新必须发出且只发出一次旧书正文请求')
    await page.evaluate(() => window.__race.switchBook())
    await page.waitForFunction(bookUrl => document.querySelector('main')?.dataset.book === bookUrl
      && document.querySelector('main')?.dataset.tailCount === '0', {}, BOOK_B.bookUrl)
    console.log('CHECK switched to book B and cleared flow window')
    assert.ok(heldResponse, '旧书正文请求应保持挂起，确保换书先发生')
    await heldResponse()
    heldResponse = null
    await new Promise(resolve => setTimeout(resolve, 250))
    const state = await page.$eval('main', node => ({
      book: node.dataset.book,
      tailCount: node.dataset.tailCount,
      text: node.textContent,
    }))
    assert.equal(state.book, BOOK_B.bookUrl)
    assert.equal(state.tailCount, '0', `旧书迟到回包污染新书续接窗：${state.text}`)
    assert.ok(!state.text.includes(OLD_CONTENT), `新书界面出现旧书正文：${state.text}`)
    passed += 1
    console.log('PASS 刷新回包挂起后切书：旧回包不得重建新书续接窗')
    await context.close()
  }
} catch (error) {
  failures += 1
  console.error(`FAIL reader-toc-refresh-race-check: ${error.stack || error.message}`)
} finally {
  if (heldResponse) {
    try { await heldResponse() } catch { /* browser teardown */ }
  }
  if (browser) await browser.close().catch(() => {})
  console.log(`reader-toc-refresh-race-check: ${passed} pass, ${failures} fail`)
  if (failures) process.exitCode = 1
}
