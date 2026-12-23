// Requires an isolated Vite origin (LEGADO_WEB_URL); all API responses are intercepted.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { SHOTS as DEFAULT_SHOTS, chromePath, launchOptions } from './env.mjs'

const require = createRequire(path.join(import.meta.dirname, '../../web/package.json'))
const puppeteer = require('puppeteer-core')
const BASE = new URL(process.env.LEGADO_WEB_URL || 'http://127.0.0.1:5174')
const SHOTS = path.resolve(process.env.SHOTS || DEFAULT_SHOTS)
const FIXTURE_PATH = '/__reader-progress-check'
const THROTTLE = 1200
const TIMEOUT = 10000
/** 只跑名字以该前缀开头的场景（如 `LEGADO_ONLY=16`），调试单条时省掉整轮 4 分钟。 */
const ONLY = process.env.LEGADO_ONLY || ''
const SOURCE = 'reader-progress-check-source'
const BOOK = 'https://reader-progress-check.invalid/book'
const START = 1 // Nonzero chapter index catches accidental/default chapter-zero saves.
const chapters = Array.from({ length: 3 }, (_, index) => ({
  index, title: `第${index + 1}章 进度验证记录`, url: `${BOOK}/chapter/${index}`,
}))
const contents = chapters.map(chapter => Array.from({ length: 64 }, (_, paragraph) =>
  `〔验证${chapter.index + 1}-${paragraph + 1}〕这是专为浏览器回归编写的中文排版材料，不是小说摘录。`
  + '今天我们记录窗边的光线、纸张的位置和翻阅时的停留点。每段文字都有明确编号，便于检查画面确实移动。'
  + '即使保存请求暂时失败，读者仍应能够继续阅读；网络恢复以后，最后停下的位置应当被完整记住。',
).join('\n\n'))
const details = { sourceId: SOURCE, name: '阅读进度测试夹具', author: '回归脚本', tocUrl: `${BOOK}/toc`, sourceType: 0, coverUrl: '' }
const openBook = { details, bookUrl: BOOK, chapters }
const mangaContent = chapterIndex => Array.from(
  { length: 6 },
  (_, index) => `![页${index + 1}](/api/reader-progress-check-image/${chapterIndex}-${index}.svg)`,
).join('\n\n')
const mangaOffset = (chapterIndex, pageIndex) => {
  const content = mangaContent(chapterIndex)
  const needle = `![页${pageIndex + 1}]`
  return content.indexOf(needle)
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * 切模式首段漂移的基线钉（只缩不放）。
 * 2026-12-08 上午：实测 9 段（滚动 14 -> 分页 5），原因是滚动→分页方向没人接落点；
 * 同日修复后实测 2 段（滚动 14 -> 分页 16，页边界吸附），连跑 3 次稳定，故从 12 收紧到 4。
 *
 * 2026-12-08 下午（A4-2 字号锚定完成后复测）：**这一条已经到头了，不再往下收**。
 * A4-2 治的是「改排版丢位置」（判据 12/13：分页改字号原首段仍在屏内、滚动改字号漂移 ≤1），
 * 不是切模式。切模式剩下那 2 段不是 bug 而是模型：分页按整页吸附，落点只能落在
 * 「包含该字符位置的那一页」的首段，与上游 MD3 `ReaderPageNavigator.locateOrNull` 一致；
 * 实测两轮都是 2 段（14 -> 16）。想收到 1 段就得给分页加「页内偏移」，那会改变分页的视觉模型
 * （页首不再对齐段首），属于产品取舍，留给用户决定，详见 docs/refactor/A4-2-字号锚定.md §6。
 * 在那之前这里保持 4：继续往下钉只会把门禁钉成一个永远红的假红。
 */
const MODE_DRIFT_MAX = 4

async function eventually(predicate, message, timeout = TIMEOUT) {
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

function validateProgress(body, chapterIndex = START) {
  validateIdentity(body)
  assert.equal(body.chapterIndex, chapterIndex, '保存的章节 index 错误')
  assert.equal(body.chapterUrl, chapters[chapterIndex]?.url, '保存的章节 URL 错误')
  assert.equal(typeof body.scrollPosition, 'number')
  assert.ok(Number.isFinite(body.scrollPosition) && body.scrollPosition >= 0 && body.scrollPosition <= 1)
  assert.ok(body.updatedAt > 0, '保存时间不能为空')
  if (body.charOffset != null) {
    assert.ok(Number.isInteger(body.charOffset) && body.charOffset >= 0)
    assert.equal(body.positionVersion, 1)
  }
}

function validateProgressForChapter(body) {
  assert.ok(Number.isInteger(body.chapterIndex) && body.chapterIndex >= 0 && body.chapterIndex < chapters.length,
    '保存的章节 index 不在夹具章节范围')
  validateProgress(body, body.chapterIndex)
}

function assertPosition(row, snapshot) {
  assert.ok(row, '必须实际收到 PUT，不能把空请求列表当成功')
  validateProgress(row.body, snapshot.chapterIndex)
  assert.ok(row.body.scrollPosition > 0, '必须保存非零位置')
  assert.ok(Math.abs(row.body.scrollPosition - snapshot.fraction) < 0.008,
    `不是最新 DOM 位置：saved=${row.body.scrollPosition}, visible=${snapshot.fraction}`)
}

function fixtureModule(mode, progress) {
  return `const policy = document.createElement('meta');
policy.httpEquiv = 'Content-Security-Policy';
policy.content = "worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'";
document.head.appendChild(policy);
const readerScrollElement = () =>
  document.querySelector('.reader-main[data-reader-scroll-root]') || document.querySelector('.reader-main');
window.__readerProgressScrollMetrics = () => {
  const candidate = readerScrollElement();
  const overflowY = candidate ? getComputedStyle(candidate).overflowY : null;
  const root = candidate && (overflowY === 'auto' || overflowY === 'scroll') ? candidate : null;
  const rect = root?.getBoundingClientRect();
  const viewport = root?.clientHeight ?? innerHeight;
  const height = root?.scrollHeight ?? document.documentElement.scrollHeight;
  const top = root?.scrollTop ?? scrollY;
  return {
    root, top, viewport, height, max: Math.max(0, height - viewport),
    rootTop: rect?.top ?? 0, rootBottom: rect?.bottom ?? innerHeight,
    left: rect?.left ?? 0, right: rect?.right ?? innerWidth,
  };
};
// H4 only: pause the real 120ms correction timer after the test arms the gate.
// clearTimeout still sees the exact handle returned to ReaderScreen, so browser input
// exercises the production cancellation path rather than a test-only shortcut.
const nativeSetTimeout = window.setTimeout.bind(window);
const nativeClearTimeout = window.clearTimeout.bind(window);
let restoreCorrectionArmed = false;
let restoreCorrectionGate = null;
window.setTimeout = (callback, delay, ...args) => {
  const caller = new Error().stack || '';
  if (restoreCorrectionArmed && delay === 120 && /ReaderScreen\.tsx/.test(caller)) {
    restoreCorrectionArmed = false;
    restoreCorrectionGate = { __readerCorrectionGate: true, callback, args, cancelled: false };
    return restoreCorrectionGate;
  }
  return nativeSetTimeout(callback, delay, ...args);
};
window.clearTimeout = handle => {
  if (handle && handle.__readerCorrectionGate) { handle.cancelled = true; return; }
  return nativeClearTimeout(handle);
};
const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
  constructor(url, protocols) {
    const target = new URL(url, location.href);
    const expected = new URL(location.origin); expected.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Request interception does not cover websocket frames: allow Vite HMR only, no API sockets.
    if (target.origin !== expected.origin || target.pathname !== '/' || protocols !== 'vite-hmr') {
      console.error('Fixture blocked websocket: ' + target.href);
      throw new Error('Unexpected websocket');
    }
    super(url, protocols);
  }
};
const { ReaderScreen } = await import('/src/features/reader/ReaderScreen.tsx');
const { defaultReaderSettings } = await import('/src/features/reader/settingsPanel/readerSettings.ts');
const { applyUiVersion } = await import('/src/lib/uiVersion.ts');
const { default: React } = await import('/node_modules/.vite/deps/react.js');
const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
// 右键菜单层必须与 ReaderScreen 内部 import 到的是**同一个模块实例**（Vite 可能带 ?t= 时间戳，
// 直接 import '/src/components/ContextMenu.tsx' 会拿到第二份、publish 永远指向空函数）。
const contextMenuUrl = performance.getEntriesByType('resource')
  .map(entry => entry.name)
  .find(name => /\\/src\\/components\\/ContextMenu\\.tsx/.test(name)) || '/src/components/ContextMenu.tsx';
const { ContextMenuLayer } = await import(contextMenuUrl);
await import('/src/styles.css');
await import('/src/features/reader/reader.css');
await import('/src/ui/material/glass.css');
await import('/src/styles/ui-v5.css');
applyUiVersion('v5');
document.documentElement.style.height = '100%';
document.body.style.height = '100%';
document.body.style.margin = '0';
document.getElementById('root').style.height = '100%';
const initialBook = ${JSON.stringify({ ...openBook, details: { ...details, sourceType: mode === 'manga' ? 2 : 0 } })};
if (window.__injectProgress) initialBook.progress = window.__injectProgress;
function Fixture() {
  const [book, setBook] = React.useState(initialBook);
  const [open, setOpen] = React.useState(true);
  const [settings, setSettings] = React.useState({ ...defaultReaderSettings,
    pageMode: ${JSON.stringify(mode === 'manga' ? 'scroll' : mode)}, pageAnim: 'none', columnMode: 'single',
    mangaSinglePage: true, mangaSpread: false, ttsEngine: 'webSpeech', scriptMode: 'off' });
  React.useLayoutEffect(() => {
    window.__readerProgressCheck = {
      pageMode: settings.pageMode, fontSize: settings.fontSize, scriptMode: settings.scriptMode, isOpen: open,
      setPageMode: pageMode => setSettings(previous => ({ ...previous, pageMode })),
      setFontSize: fontSize => setSettings(previous => ({ ...previous, fontSize })),
      setScriptMode: scriptMode => setSettings(previous => ({ ...previous, scriptMode })),
      armRestoreCorrection: () => { restoreCorrectionGate = null; restoreCorrectionArmed = true; },
      restoreCorrectionState: () => restoreCorrectionGate
        ? { armed: restoreCorrectionArmed, held: true, cancelled: restoreCorrectionGate.cancelled }
        : { armed: restoreCorrectionArmed, held: false, cancelled: false },
      releaseRestoreCorrection: () => {
        if (!restoreCorrectionGate) return 'missing';
        if (restoreCorrectionGate.cancelled) return 'cancelled';
        restoreCorrectionGate.cancelled = true;
        restoreCorrectionGate.callback(...restoreCorrectionGate.args);
        return 'fired';
      },
      close: () => setOpen(false),
      /** 关掉再开（不整页 reload）：验证"重新打开阅读器"时的首屏恢复，避开浏览器滚动还原的干扰。 */
      reopen: progress => {
        setOpen(false);
        setTimeout(() => { setBook(previous => ({ ...previous, progress })); setOpen(true); }, 60);
      },
    };
  }, [open, settings.pageMode, settings.fontSize, settings.scriptMode]);
  return React.createElement(React.Fragment, null,
    React.createElement(ContextMenuLayer),
    open ? React.createElement(ReaderScreen, { openBook: book, startIndex: ${START}, settings,
      onSettingsChange: setSettings, onClose: () => setOpen(false), sources: [] })
      : React.createElement('p', { id: 'reader-closed' }, '阅读器已关闭'));
}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));`
}

class FixtureBrowser {
  constructor(page, mode) {
    this.page = page
    this.mode = mode
    this.saves = []
    /** 笔记创建请求体（场景 24 断言偏移口径）。 */
    this.notePosts = []
    this.active = new Map()
    this.peak = 0
    this.replyStatus = 200
    this.nextGate = null
    this.gates = new Set()
    this.tasks = new Set()
    this.violations = []
    this.errors = []
    this.consoleErrors = []
    /** 恢复落点日志（`reader-restore {json}`），场景 19 用它断言「真到位」而不是只看段号。 */
    this.restoreLogs = []
    this.contentRequests = new Set()
    /** 下一次挂载要用的进度（null = 从章首开）。场景 19 用它注入"口径变了的存档"。 */
    this.progress = null
    /** 服务端写入版本号（模拟 position_epoch）；场景 22 用它验证 409 重试。 */
    this.epoch = 0
    this.conflicts = 0
    this.nextConflict = false
    /** 漫画跳转场景跨章后会合法保存目标章节；其余场景仍钉死 START。 */
    this.allowChapterChange = false
  }

  holdNext() {
    assert.equal(this.nextGate, null, '不能覆盖尚未使用的延迟响应')
    let release
    const gate = { promise: new Promise(resolve => { release = resolve }), release: () => release(), row: null }
    this.nextGate = gate
    this.gates.add(gate)
    return gate
  }

  async install() {
    const page = this.page
    await page.setBypassServiceWorker(true)
    await page.setCacheEnabled(false)
    await page.setRequestInterception(true)
    page.on('pageerror', error => this.errors.push(String(error.stack || error)))
    page.on('console', message => {
      if (message.type() === 'error') this.consoleErrors.push({
        text: message.text(), url: message.location().url, args: message.args().length, at: Date.now(),
      })
      if (message.type() === 'info' && message.text().startsWith('reader-restore ')) {
        this.restoreLogs.push(message.text().slice('reader-restore '.length))
      }
    })
    const finish = req => {
      const row = this.active.get(req)
      if (row) { row.finishedAt = Date.now(); this.active.delete(req) }
    }
    page.on('requestfinished', finish)
    page.on('requestfailed', req => {
      finish(req)
      // 图片的 ERR_ABORTED 是**取消**不是失败：翻页/重渲染会掐掉还没 decode 完的 img 请求。
      // 这张图到底有没有出现，由场景自己断言（turn() 里等 complete && naturalWidth > 0），
      // 所以这里只放行这一种，别的 requestfailed 照样计违规。
      const abortedImage = req.method() === 'GET' && req.failure()?.errorText === 'net::ERR_ABORTED'
        && req.url().includes('/api/reader-progress-check-image/')
      if (abortedImage) return
      this.violations.push(`requestfailed ${req.method()} ${req.url()}: ${req.failure()?.errorText}`)
    })
    page.on('request', req => {
      const task = this.route(req).catch(async error => {
        this.violations.push(`${req.method()} ${req.url()}: ${error.message}`)
        if (!req.isInterceptResolutionHandled()) await req.abort().catch(() => {})
      })
      this.tasks.add(task)
      void task.then(() => this.tasks.delete(task))
    })
  }

  async route(req) {
    const url = new URL(req.url())
    const method = req.method()
    const pathname = decodeURIComponent(url.pathname)
    const json = (body, status = 200) => req.respond({
      status, contentType: 'application/json; charset=utf-8',
      headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body),
    })
    // data: and blob: contain no network data. Everything else must use the Vite origin.
    if (url.protocol === 'data:' || url.protocol === 'blob:') return req.continue()
    if (url.origin !== BASE.origin) throw new Error('禁止外部网络')
    // Keep Vite's real document response so local-network classification and React refresh stay intact.
    if (pathname === FIXTURE_PATH && method === 'GET') return req.continue()
    if (pathname === '/src/main.tsx' && method === 'GET') return req.respond({
      status: 200, contentType: 'application/javascript; charset=utf-8', body: fixtureModule(this.mode, this.progress),
      headers: { 'Cache-Control': 'no-store' },
    })
    if (['/favicon.ico', '/favicon-32.png', '/favicon-48.png', '/apple-touch-icon.png'].includes(pathname)
      && method === 'GET') return req.respond({ status: 204 })
    const body = req.postData() ? JSON.parse(req.postData()) : {}
    const queryIdentity = () => validateIdentity(Object.fromEntries(url.searchParams))
    if (pathname === '/healthz' && method === 'GET') return json({ status: 'ok', version: 'fixture', rev: 0, sha: 'fixture' })
    if (pathname === '/api/auth/status' && method === 'GET') return json({ authenticated: true, csrfToken: 'fixture-only' })
    if (pathname === '/api/reading-progress' && method === 'PUT') {
      if (this.allowChapterChange) validateProgressForChapter(body)
      else validateProgress(body)
      const ifMatch = req.headers()['if-match'] ?? null
      if (this.nextConflict) {
        this.nextConflict = false
        this.conflicts += 1
        ;(this.conflictTimes ??= []).push(Date.now())
        const current = { ...(this.progress ?? body), positionEpoch: this.epoch }
        return json({ code: 'progress_conflict', message: 'fixture: simulated conflict', current }, 409)
      }
      body.positionEpoch = (this.epoch = (this.epoch ?? 0) + 1)
      const gate = this.nextGate
      this.nextGate = null
      const row = { body, status: this.replyStatus, at: Date.now(), url: req.url(), ifMatch, replyAt: null, finishedAt: null }
      this.saves.push(row)
      this.active.set(req, row)
      this.peak = Math.max(this.peak, this.active.size)
      if (gate) {
        gate.row = row
        await gate.promise
        this.gates.delete(gate)
      }
      row.replyAt = Date.now()
      return json(row.status === 503 ? { message: 'fixture: intentional progress PUT failure' } : body, row.status)
    }
    if (pathname === '/api/reading-progress' && method === 'GET') {
      queryIdentity()
      // GET 也要回注入口径变了的存档：ReaderScreen 会再用这个响应刷新一次 currentBook.progress，
      // 只改挂载入参而 GET 仍回旧值，会被这次刷新覆盖回"口径一致"。
      return json(this.progress ?? this.saves.findLast(row => row.status === 200 && row.replyAt)?.body ?? null)
    }
    if (pathname === '/api/books/content' && method === 'POST') {
      validateIdentity(body)
      const chapter = chapters.find(item => item.url === body.chapterUrl)
      assert.ok(chapter, '不允许读取夹具以外的正文')
      this.contentRequests.add(chapter.index)
      return json({
        title: chapter.title,
        content: this.mode === 'manga' ? mangaContent(chapter.index) : contents[chapter.index],
      })
    }
    if (/^\/api\/reader-progress-check-image\/\d+-[0-5]\.svg$/.test(pathname) && method === 'GET') return req.respond({
      status: 200, contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#ddd"/></svg>',
    })
    if (pathname === '/api/book-search' && method === 'GET') {
      queryIdentity()
      const query = url.searchParams.get('q') ?? ''
      const targets = {
        'MANGA-SAME': { chapterIndex: START, pageIndex: 4 },
        'MANGA-CROSS': { chapterIndex: 0, pageIndex: 2 },
      }
      const target = targets[query]
      return json(target ? [{
        chapterUrl: chapters[target.chapterIndex].url,
        chapterIndex: target.chapterIndex,
        title: chapters[target.chapterIndex].title,
        snippet: `${query} 图片目标`,
        offset: mangaOffset(target.chapterIndex, target.pageIndex),
      }] : [])
    }
    if (pathname === '/api/books/details' && method === 'POST') {
      validateIdentity(body)
      return json({ ...details, sourceType: this.mode === 'manga' ? 2 : 0 })
    }
    if (pathname === '/api/books/chapters' && method === 'POST') {
      assert.equal(body.sourceId, SOURCE)
      assert.ok([BOOK, details.tocUrl].includes(body.bookUrl))
      return json(chapters)
    }
    if (pathname === '/api/bookshelf' && method === 'GET') return json([{
      sourceId: SOURCE, bookUrl: BOOK, name: details.name, author: details.author, tocUrl: details.tocUrl,
      chapterIndex: START, scrollPosition: 0, lastReadAt: 1, cachedChapters: 0,
      totalChapters: chapters.length, cacheState: 'idle', completed: false,
    }])
    if (pathname === '/api/bookshelf/cached-chapters' && method === 'GET') {
      queryIdentity()
      return json({ cachedChapterUrls: [], cachedWordCounts: [] })
    }
    if (pathname === '/api/notes' && method === 'GET') { queryIdentity(); return json([]) }
    // 场景 24：划线创建。夹具只回写记录，`id` 递增即可 —— 读者侧只拿它当 key。
    if (pathname === '/api/notes' && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}')
      this.notePosts.push(body)
      return json({ ...body, id: this.notePosts.length, createdAt: Date.now() })
    }
    if (['/api/replace-rules', '/api/tts/voices'].includes(pathname) && method === 'GET') return json([])
    if (pathname === '/api/reading-log' && method === 'POST') {
      validateIdentity(body)
      assert.ok(body.seconds > 0)
      return json({ ...body, id: 1, createdAt: Date.now() })
    }
    // Fail closed even for API methods/endpoints we did not anticipate. No proxy fallback.
    if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/healthz')) {
      throw new Error('未列入 stub 的 API')
    }
    const viteModule = ['/@vite/client', '/@react-refresh'].includes(pathname)
      || ((pathname.startsWith('/src/') || pathname.startsWith('/node_modules/'))
        && /\.(?:tsx?|jsx?|mjs|css|svg|png|woff2?|ttf)$/.test(pathname))
    if (method === 'GET' && viteModule && !pathname.split('/').includes('..')) return req.continue()
    throw new Error('未列入白名单的开发资源')
  }

  async ready() {
    await this.page.waitForFunction(mode => {
      if (mode === 'manga') {
        const image = document.querySelector('.manga-page-image')
        return window.__readerProgressCheck?.isOpen && image?.complete && image.naturalWidth > 0
          && document.querySelector('.manga-page-count')?.textContent === '1 / 6'
      }
      const root = document.querySelector('.reading-content, .reader-paginated-column-body')
      const pages = document.querySelector('.reader-paginated-pagecount')?.textContent.match(/\d+/g)?.map(Number)
      return window.__readerProgressCheck?.isOpen && root?.querySelectorAll('p').length >= 30
        && root.textContent.includes('〔验证2-1〕') && !document.querySelector('.reader-error')
        && (mode !== 'paginate' || (pages?.length === 2 && pages[1] > 4))
    }, { timeout: 45000 }, this.mode)
    assert.ok(this.contentRequests.has(START), '必须真实请求 stub 正文，不能依赖缓存空跑')
    await this.quiet()
  }

  async quiet() {
    let count = this.saves.length
    let since = Date.now()
    await eventually(() => {
      if (count !== this.saves.length || this.active.size) { count = this.saves.length; since = Date.now() }
      return Date.now() - since >= THROTTLE + 180
    }, '等待节流保存结束')
  }

  async scroll(fraction) {
    return this.page.evaluate(async fraction => {
      const metrics = window.__readerProgressScrollMetrics();
      const root = metrics.root;
      const section = document.querySelector('.reading-content .reader-flow-chapter')
      if (!section || section.offsetHeight < metrics.viewport * 4) {
        const shell = document.querySelector('.reader-shell-v5')
        const shellStyle = shell ? getComputedStyle(shell) : null
        const shellRect = shell?.getBoundingClientRect()
        const ancestors = ['html', 'body', '#root', '.app-shell', '.app-frame', '.app-frame-body', '.app-main']
          .map(selector => {
            const el = document.querySelector(selector)
            const style = el ? getComputedStyle(el) : null
            const rect = el?.getBoundingClientRect()
            return {
              selector,
              display: style?.display ?? null,
              height: rect?.height ?? null,
              cssHeight: style?.height ?? null,
              minHeight: style?.minHeight ?? null,
            }
          })
        throw new Error(`滚动夹具必须超过四屏 ${JSON.stringify({
          hasRoot: !!root,
          hasSection: !!section,
          sectionHeight: section?.offsetHeight ?? null,
          viewport: metrics.viewport,
          max: metrics.max,
          scrollHeight: metrics.height,
          shell: {
            height: shellRect?.height ?? null,
            position: shellStyle?.position ?? null,
            cssHeight: shellStyle?.height ?? null,
            minHeight: shellStyle?.minHeight ?? null,
          },
          ancestors,
        })}`)
      }
      const movedAt = Date.now()
      const top = metrics.top + section.getBoundingClientRect().top - metrics.rootTop
      const targetTop = top + fraction * (section.offsetHeight - metrics.viewport)
      if (root) root.scrollTo({ top: targetTop, behavior: 'instant' })
      else scrollTo({ top: targetTop, behavior: 'instant' })
      // The real scroll listener schedules rAF. Do not call any product progress internals.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const current = document.querySelector('.reading-content .reader-flow-chapter')
      const currentMetrics = window.__readerProgressScrollMetrics()
      const currentTop = currentMetrics.top + current.getBoundingClientRect().top - currentMetrics.rootTop
      return {
        chapterIndex: Number(current.dataset.chapterIndex), movedAt, y: currentMetrics.top,
        fraction: Math.max(0, Math.min(1,
          (currentMetrics.top - currentTop) / (current.offsetHeight - currentMetrics.viewport))),
      }
    }, fraction)
  }

  async savedAfter(count, snapshot) {
    const row = await eventually(() => this.saves.slice(count).findLast(item => item.status === 200
      && item.finishedAt && Math.abs(item.body.scrollPosition - snapshot.fraction) < 0.008), '最新位置保存成功')
    assert.ok(this.saves.length > count)
    assertPosition(row, snapshot)
    return row
  }

  async setMode(mode) {
    await this.page.evaluate(mode => window.__readerProgressCheck.setPageMode(mode), mode)
    await this.page.waitForFunction(mode => window.__readerProgressCheck.pageMode === mode
      && !!document.querySelector(mode === 'scroll' ? '.reading-content' : '.reader-paginated-viewport'), {}, mode)
    if (mode === 'paginate') await this.page.waitForFunction(() => {
      const numbers = document.querySelector('.reader-paginated-pagecount')?.textContent.match(/\d+/g)?.map(Number)
      return numbers?.length === 2 && numbers[1] > 4
    })
  }

  /**
   * 视口内最靠上的那一段的段号。滚动模式与分页模式都同一份实现：
   * 分页模式下所有页都横排在 track 里，只有 rect.left 落在视口内的那页才算「看得见」。
   * 段号用 data-paragraph-index（渲染时就写死了），不靠文本比对。
   */
  async firstVisibleParagraphIndex() {
    return this.page.evaluate(() => {
      const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
      const metrics = window.__readerProgressScrollMetrics()
      const bounds = viewport ?? {
        top: metrics.rootTop + 4, left: metrics.left + 4, right: metrics.right - 4, bottom: metrics.rootBottom - 4,
      }
      /*
        多栏排版里一个段落可以横跨几个栏位，element.getBoundingClientRect() 会把外框并从上一栏
        开始算，不能代表「这一段在当前页有没有字」。逐条文本碎片判断，既要可见，也保留真实行位。
      */
      const visibleRects = el => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [...range.getClientRects()].filter(r => {
          return r.width > 1 && r.height > 0
            && r.top < bounds.bottom - 4 && r.bottom > bounds.top + 4
            && r.left >= bounds.left - 4 && r.left < bounds.right - 4
        })
      }
      const rows = [...document.querySelectorAll('.reader-paragraph[data-paragraph-index]')]
        .map(el => ({ el, rects: visibleRects(el) }))
        .filter(row => row.rects.length > 0)
      if (!rows.length) return null
      rows.sort((a, b) => a.rects[0].top - b.rects[0].top)
      return Number(rows[0].el.dataset.paragraphIndex)
    })
  }

  /**
   * 按分栏布局读某一页的第一段，不依赖 track 当前滑到哪一帧。
   * 用于在翻页动画进行中就捕获目标页锚点，随后立刻改窗口，稳定覆盖「动画未结束就重排」竞争。
   */
  async firstParagraphOnPaginatedPage(pageIndex) {
    return this.page.evaluate(page => {
      const body = document.querySelector('.reader-paginated-column-body')
      const viewport = document.querySelector('.reader-paginated-viewport')
      const track = document.querySelector('.reader-paginated-track')
      if (!body || !viewport || !track) return null
      const style = getComputedStyle(body)
      const stride = Number.parseFloat(getComputedStyle(track).getPropertyValue('--reader-stride'))
      if (!Number.isFinite(stride) || stride <= 0) return null
      const bodyLeft = body.getBoundingClientRect().left
        + (Number.parseFloat(style.borderLeftWidth) || 0)
        + (Number.parseFloat(style.paddingLeft) || 0)
      const targetColumn = page * (viewport.classList.contains('is-double-column') ? 2 : 1)
      const rows = [...body.querySelectorAll('.reader-paragraph[data-paragraph-index]')].flatMap(el => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [...range.getClientRects()]
          .filter(rect => rect.width > 1 && rect.height > 0)
          .filter(rect => Math.round((rect.left - bodyLeft) / stride) === targetColumn)
          .map(rect => ({ index: Number(el.dataset.paragraphIndex), top: rect.top }))
      })
      rows.sort((a, b) => a.top - b.top)
      return rows[0]?.index ?? null
    }, pageIndex)
  }

  /**
   * 某个段号此刻是否还在视口里（与 firstVisibleParagraphIndex 同一套可见判定）。
   * 分页模式下只看落在当前这一页的那一份：rect.left 在视口内才算「用户看得见」。
   */
  async paragraphVisible(index) {
    return this.page.evaluate(target => {
      const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
      const metrics = window.__readerProgressScrollMetrics()
      const bounds = viewport ?? {
        top: metrics.rootTop + 4, left: metrics.left + 4, right: metrics.right - 4, bottom: metrics.rootBottom - 4,
      }
      return [...document.querySelectorAll(`.reader-paragraph[data-paragraph-index="${target}"]`)].some(el => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [...range.getClientRects()].some(r => {
          return r.width > 1 && r.height > 0
            && r.top < bounds.bottom - 4 && r.bottom > bounds.top + 4
            && r.left >= bounds.left - 4 && r.left < bounds.right - 4
        })
      })
    }, index)
  }

  /**
   * 在**同一个会话里**改字号（走 props → onSettingsChange，与设置抽屉同一条路），
   * 并等排版真的落下来：computed font-size 变了再留一拍给重量与落页。
   */
  async setFontSize(size) {
    await this.page.evaluate(value => window.__readerProgressCheck.setFontSize(value), size)
    await this.page.waitForFunction(value => {
      const el = document.querySelector('.reader-paragraph')
      return window.__readerProgressCheck.fontSize === value
        && !!el && Math.round(parseFloat(getComputedStyle(el).fontSize)) === value
    }, {}, size)
    await pause(400)
  }
  /**
   * 改窗口宽度（拖窗口 / 转屏的等价动作），并等 ResizeObserver 重量与落页跑完。
   * 与 setFontSize 同一条路：都走真实布局，不直接调 hook。
   */
  async resizeTo(width, height = 844) {
    await this.page.setViewport({ width, height, deviceScaleFactor: 1 })
    await this.quiet()
    await pause(500)
  }

  /**
   * A3-1 镜像读数：外壳把「模型里的当前章」渲染成 main[data-session-index]，
   * 与屏幕上第一个段落所在 section 的 data-chapter-index 比。
   * 返回 null 表示没读到（判据据此报错，而不是把"没渲染"当成"一致"）。
   */
  async sessionMirror() {
    return this.page.evaluate(() => {
      const main = document.querySelector('main.reader-workspace')
      const sessionIndex = main?.getAttribute('data-session-index')
      const paragraph = document.querySelector('.reader-paragraph[data-paragraph-index]')
      const section = paragraph?.closest('section[data-chapter-index]')
        || Array.from(document.querySelectorAll('section[data-chapter-index]'))
          .find(el => { const r = el.getBoundingClientRect(); return r.top <= 4 && r.bottom > 4 })
      const shellIndex = section?.getAttribute('data-chapter-index')
      const num = value => (value === null || value === undefined || value === '' ? null : Number(value))
      return { hasMain: Boolean(main), sessionIndex: num(sessionIndex), shellIndex: num(shellIndex) }
    })
  }

  async pageNumber() {
    return this.page.$eval('.reader-paginated-pagecount', el => Number(el.textContent.match(/\d+/)?.[0]))
  }

  async turnPage() {
    const before = await this.pageNumber()
    // 页码位移自 2026-12-08 的「连续自动翻页」起由 CSS 变量表达
    // （`--reader-page`/`--reader-stride`/`--reader-auto-offset`，见 styles.css 的
    // `.reader-paginated-track`），不再写内联 `style.transform`。原来拿 `el.style.transform`
    // 比对，翻页后它永远是空串，于是一条翻页都认不出来 —— 判据 3/6/11/12/14 全 10s 超时，
    // 红的是探针读数，不是产品。这里改读**计算样式**，两种写法都跟得上。
    const transform = await this.page.$eval('.reader-paginated-track', el => getComputedStyle(el).transform)
    await this.page.keyboard.press('PageDown')
    await this.page.waitForFunction(({ before, transform }) => {
      const current = Number(document.querySelector('.reader-paginated-pagecount')?.textContent.match(/\d+/)?.[0])
      const track = document.querySelector('.reader-paginated-track')
      return current === before + 1 && !!track && getComputedStyle(track).transform !== transform
    }, {}, { before, transform })
    return before + 1
  }

  async status() {
    return this.page.evaluate(() => {
      const nodes = [...document.querySelectorAll('.reader-progress-save')]
      const el = nodes[0]
      const rect = el?.getBoundingClientRect()
      const button = el?.querySelector('button')
      return { count: nodes.length, role: el?.getAttribute('role'), text: el?.textContent ?? '',
        visible: !!rect?.height && !!rect?.width && getComputedStyle(el).visibility !== 'hidden'
          && getComputedStyle(el).display !== 'none' && Number(getComputedStyle(el).opacity) !== 0,
        disabled: button?.disabled ?? false }
    })
  }

  async failedStatus() {
    await eventually(async () => {
      const state = await this.status()
      return state.visible && state.text.includes('阅读进度未保存')
    }, '出现未保存状态条')
    const state = await this.status()
    assert.equal(state.count, 1, '错误提示不得重复堆叠')
    assert.equal(state.role, 'status')
    assert.equal(state.disabled, false)
    const button = await this.page.$('aria/[name="重试保存"][role="button"]')
    assert.ok(button, '重试按钮必须具有正确 accessible name')
    await button.dispose()
  }

  async failScroll(fraction = 0.32) {
    const count = this.saves.length
    this.replyStatus = 503
    const snapshot = await this.scroll(fraction)
    const row = await eventually(() => this.saves.slice(count).find(item => item.status === 503 && item.finishedAt), '刻意失败的 PUT')
    assertPosition(row, snapshot)
    await this.failedStatus()
    return { snapshot, row }
  }

  async retryHeld() {
    const count = this.saves.length
    this.replyStatus = 200
    const gate = this.holdNext()
    const button = await this.page.$('aria/[name="重试保存"][role="button"]')
    assert.ok(button)
    try { await button.click() } finally { await button.dispose() }
    await eventually(() => gate.row, '真实点击触发重试 PUT')
    // Keep the response pending beyond a complete throttle interval: optimistic hiding fails.
    await pause(THROTTLE + 100)
    const state = await this.status()
    assert.ok(state.visible && state.text.includes('正在重试'), '响应未返回时必须仍显示重试提示')
    assert.equal(state.role, 'status')
    assert.equal(state.disabled, true, '重试期间按钮必须 disabled')
    assert.equal(this.saves.length, count + 1, '等待重试期间不能重复提交')
    assert.equal(this.active.size, 1)
    gate.release()
    await eventually(() => gate.row.finishedAt, '重试响应结束')
    await eventually(async () => !(await this.status()).visible, '成功后隐藏状态条')
    assert.ok(await this.page.$eval('.reading-content', el => el.querySelectorAll('p').length >= 30
      && el.textContent.includes('〔验证2-1〕')), '恢复后真实正文仍应存在')
    validateProgress(gate.row.body)
    return gate.row
  }

  async closeReader() {
    await this.page.evaluate(() => window.__readerProgressCheck?.close())
    await this.page.waitForSelector('#reader-closed', { timeout: 5000 })
  }

  audit() {
    // Chromium resource errors are not application console.error calls (zero JS arguments).
    // Permit exactly one exact 503 message per deliberately failed PUT, at its exact URL and
    // response time. No blanket filtering of console errors or unrelated HTTP failures.
    const available = this.saves.filter(row => row.status === 503 && row.replyAt)
    const conflicts = [...(this.conflictTimes ?? [])]
    const unexpected = []
    for (const error of this.consoleErrors) {
      const index = available.findIndex(row => error.args === 0 && error.url === row.url
        && error.text === 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)'
        && error.at >= row.replyAt && error.at - row.replyAt < 3000)
      if (index >= 0) { available.splice(index, 1); continue }
      // 场景 22 故意制造一次 409，浏览器会为这个失败响应记一条资源错误；只放行这一条。
      const conflictIndex = conflicts.findIndex(at => error.args === 0
        && error.text === 'Failed to load resource: the server responded with a status of 409 (Conflict)'
        && error.at >= at && error.at - at < 3000)
      if (conflictIndex >= 0) conflicts.splice(conflictIndex, 1)
      else unexpected.push(`${error.url || '(console)'} ${error.text}`)
    }
    assert.deepEqual(this.violations, [], '网络白名单或拦截器错误')
    assert.deepEqual(this.errors, [], 'pageerror / unhandled rejection')
    assert.deepEqual(unexpected, [], '不允许非预期 console.error')
    assert.ok(this.saves.length > 0, '本项没有任何进度请求')
    for (const row of this.saves) {
      if (this.allowChapterChange) validateProgressForChapter(row.body)
      else validateProgress(row.body)
    }
    assert.ok(this.peak <= 1, `PUT 最大并发为 ${this.peak}`)
  }

  async cleanup() {
    this.replyStatus = 200
    for (const gate of this.gates) gate.release()
    if (await this.page.evaluate(() => !!window.__readerProgressCheck?.isOpen)) await this.closeReader()
    await this.quiet()
    await Promise.all([...this.tasks])
    this.audit()
  }
}

async function screenshot(page, filename) {
  const destination = path.join(SHOTS, filename)
  await page.screenshot({ path: destination, fullPage: false })
  console.log(`SHOT ${destination}`)
}

let browser
let failures = 0
let passed = 0
async function scenario(name, run, { mode = 'scroll', width = 1100 } = {}) {
  if (ONLY && !name.startsWith(ONLY)) return
  let context
  let harness
  const errors = []
  try {
    context = await browser.createBrowserContext() // Also isolates IndexedDB/offline chapter caches.
    const page = await context.newPage()
    page.setDefaultTimeout(TIMEOUT)
    await page.setViewport({ width, height: 844, deviceScaleFactor: 1 })
    harness = new FixtureBrowser(page, mode)
    await harness.install()
    await page.goto(new URL(FIXTURE_PATH, BASE.origin).href, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await harness.ready()
    await run(harness)
  } catch (error) {
    errors.push(error.message)
  } finally {
    if (harness) {
      try { await harness.cleanup() } catch (error) { errors.push(error.message) }
    }
    if (context) {
      try { await context.close() } catch (error) { errors.push(`context.close: ${error.message}`) }
    }
  }
  if (errors.length) {
    failures += 1
    console.error(`FAIL ${name}: ${[...new Set(errors)].join(' | ')}`)
  } else {
    passed += 1
    console.log(`PASS ${name}`)
  }
}

/**
 * 取某章**最后一条** reader-restore 落点日志。
 * 首屏第一次跑恢复 effect 时正文段落还没挂出来，会先记一条 proportion；真正定住位置的是后面那次，
 * 所以断言一律看最后一条（与 landed 断言同一时刻）。只看第一条会把正常的早退当失败。
 */
function lastRestore(harness, chapterIndex) {
  return harness.restoreLogs
    .map(line => { try { return JSON.parse(line) } catch { return null } })
    .filter(Boolean)
    .filter(entry => entry.chapterIndex === chapterIndex)
    .at(-1)
}

try {
  assert.ok(['http:', 'https:'].includes(BASE.protocol) && BASE.pathname === '/' && !BASE.search && !BASE.hash,
    'LEGADO_WEB_URL 必须是 Vite 服务 origin，不含路径、查询或 hash')
  assert.ok(chromePath(), '请通过 LEGADO_CHROME 指定 Chrome/Edge')
  fs.mkdirSync(SHOTS, { recursive: true })
  browser = await puppeteer.launch(launchOptions())

  await scenario('1 滚动：非零位置、书源/书籍/章节身份', async h => {
    const count = h.saves.length
    const snapshot = await h.scroll(0.21)
    assert.equal(snapshot.chapterIndex, START)
    await h.savedAfter(count, snapshot)
  })

  await scenario('2 延迟首个 PUT：串行、连续移动后保存最新快照', async h => {
    const count = h.saves.length
    const gate = h.holdNext()
    const first = await h.scroll(0.14)
    await eventually(() => gate.row, '首个 PUT 已进入延迟响应')
    assertPosition(gate.row, first)
    let latest
    for (const fraction of [0.23, 0.31, 0.39, 0.47, 0.55, 0.61]) {
      latest = await h.scroll(fraction)
      await pause(270) // More than one throttle interval while the first response is held.
    }
    assert.equal(h.peak, 1)
    assert.equal(h.saves.length, count + 1, '在途 PUT 未结束前不得并发发送')
    gate.release()
    await h.savedAfter(count + 1, latest)
    await h.quiet()
    assert.ok(h.saves.length >= count + 2)
    assertPosition(h.saves.at(-1), latest)
    assert.ok(h.saves.at(-1).body.scrollPosition > gate.row.body.scrollPosition)
    assert.equal(h.peak, 1)
  })

  await scenario('3 保存 503：单一状态条、不刷屏、错误态仍可实际翻页', async h => {
    const count = h.saves.length
    h.replyStatus = 503
    await h.turnPage()
    const failure = await eventually(() => h.saves.slice(count).find(row => row.status === 503 && row.finishedAt), '翻页产生失败 PUT')
    validateProgress(failure.body)
    assert.ok(failure.body.scrollPosition > 0)
    await h.failedStatus()
    const idleCount = h.saves.length
    await pause(THROTTLE * 2 + 150) // Negative assertion: an idle error must not retry-loop.
    assert.equal(h.saves.length, idleCount, '错误空闲期不能刷请求')
    await h.turnPage()
    await pause(THROTTLE + 150)
    await h.failedStatus()
    assert.ok(h.saves.length <= idleCount + 1, '一次移动不能触发多次失败请求')
  }, { mode: 'paginate' })

  await scenario('4 手动重试：在途提示不消失、按钮禁用、成功才隐藏', async h => {
    const { snapshot } = await h.failScroll()
    assertPosition(await h.retryHeld(), snapshot)
  })

  await scenario('5 online：不再移动也能补存失败快照', async h => {
    const { snapshot, row: failed } = await h.failScroll(0.38)
    const count = h.saves.length
    h.replyStatus = 200
    await h.page.evaluate(() => window.dispatchEvent(new Event('online')))
    const saved = await h.savedAfter(count, snapshot)
    for (const key of ['sourceId', 'bookUrl', 'chapterIndex', 'chapterUrl', 'scrollPosition', 'charOffset', 'paragraphAnchor', 'positionChecksum']) {
      assert.deepEqual(saved.body[key], failed.body[key], `online 重试丢失快照字段 ${key}`)
    }
    await eventually(async () => !(await h.status()).visible, 'online 成功隐藏状态条')
  })

  await scenario('6 待保存时切换模式：实际翻页保存，切回滚动定时器仍工作', async h => {
    const firstCount = h.saves.length
    const pending = await h.scroll(0.24)
    assert.equal(h.saves.length, firstCount, '切模式前必须仍有尚未触发的节流快照')
    await h.setMode('paginate')
    assert.ok(Date.now() - pending.movedAt < THROTTLE, '必须在旧滚动 timer 到期前切换')
    await h.quiet()
    const count = h.saves.length
    const before = h.saves.at(-1)?.body.scrollPosition ?? 0
    await h.turnPage()
    const saved = await eventually(() => h.saves.slice(count).find(row => row.status === 200
      && row.finishedAt && row.body.scrollPosition > before), '真实翻页后有新进度')
    validateProgress(saved.body)
    await h.quiet()
    const pendingCount = h.saves.length
    await h.turnPage()
    assert.equal(h.saves.length, pendingCount, '第二次翻页必须仍处于节流期')
    await h.setMode('scroll')
    await h.quiet()
    const scrollCount = h.saves.length
    const snapshot = await h.scroll(0.46)
    await h.savedAfter(scrollCount, snapshot)
  })

  await scenario('7 关闭 reader：未到定时立即 flush 最新位置、无未处理异常', async h => {
    const count = h.saves.length
    const snapshot = await h.scroll(0.43)
    assert.equal(h.saves.length, count, '卸载前不能已经保存这次位置')
    await h.closeReader()
    const saved = await h.savedAfter(count, snapshot)
    assert.ok(saved.at - snapshot.movedAt < THROTTLE - 100, '应由卸载 flush，不是等待 1200ms timer')
    await h.quiet() // Also catches delayed rejections after unmount.
    assertPosition(h.saves.at(-1), snapshot)
  })

  await scenario('8 390px：错误条不溢出、重试按钮可点、失败/恢复截图', async h => {
    const { snapshot } = await h.failScroll(0.29)
    await screenshot(h.page, 'reader-progress-390-failed.png')
    const geometry = await h.page.evaluate(() => {
      const bar = document.querySelector('.reader-progress-save')
      const button = bar.querySelector('button')
      const rect = bar.getBoundingClientRect()
      const b = button.getBoundingClientRect()
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return { width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        left: rect.left, right: rect.right, barWidth: bar.clientWidth, barScroll: bar.scrollWidth,
        buttonLeft: b.left, buttonRight: b.right, buttonTop: b.top, buttonBottom: b.bottom,
        height: innerHeight, hit: !!hit && (hit === button || button.contains(hit)) }
    })
    assert.equal(geometry.width, 390)
    assert.ok(geometry.documentWidth <= 391 && geometry.left >= -1 && geometry.right <= 391,
      `页面或状态条横向溢出：${JSON.stringify(geometry)}`)
    assert.ok(geometry.barScroll <= geometry.barWidth + 1, '状态条内部横向溢出')
    assert.ok(geometry.buttonLeft >= 0 && geometry.buttonRight <= 390
      && geometry.buttonTop >= 0 && geometry.buttonBottom <= geometry.height && geometry.hit, '按钮必须在视口内且未被遮挡')
    assertPosition(await h.retryHeld(), snapshot)
    await screenshot(h.page, 'reader-progress-390-recovered.png')
  }, { width: 390 })

  await scenario('9 漫画：实际翻图保存位置，失败后保存最新图片及逻辑锚点', async h => {
    const turn = async index => {
      await h.page.keyboard.press('PageDown')
      await h.page.waitForFunction(index => {
        const page = document.querySelector('.manga-page')
        const image = page?.querySelector('img')
        return Number(page?.dataset.mangaIndex) === index && image?.complete && image.naturalWidth > 0
      }, {}, index)
    }
    const count = h.saves.length
    await turn(1)
    const first = await h.savedAfter(count, { chapterIndex: START, fraction: 0.2 })
    assert.ok(first.body.charOffset > 0 && first.body.positionChecksum)
    await h.quiet()
    h.replyStatus = 503
    await turn(2)
    await h.failedStatus()
    await turn(3)
    await h.quiet()
    assert.equal(h.saves.at(-1).status, 503)
    assertPosition(h.saves.at(-1), { chapterIndex: START, fraction: 0.6 })
    h.replyStatus = 200
    const retryCount = h.saves.length
    await h.page.click('.reader-progress-save button')
    const saved = await h.savedAfter(retryCount, { chapterIndex: START, fraction: 0.6 })
    assert.ok(saved.body.charOffset > first.body.charOffset)
    assert.equal(saved.body.positionChecksum, first.body.positionChecksum)
    assert.ok(saved.body.paragraphAnchor)
    await eventually(async () => !(await h.status()).visible, '漫画保存成功隐藏错误条')
    assert.equal(await h.page.$eval('.manga-page-count', el => el.textContent), '4 / 6')

    const snapshot = () => h.page.evaluate(() => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      const main = document.querySelector('main.reader-workspace')
      return {
        index: Number(page?.dataset.mangaIndex),
        count: document.querySelector('.manga-page-count')?.textContent ?? '',
        src: image?.getAttribute('src') ?? '',
        chapterIndex: Number(main?.getAttribute('data-session-index')),
        returnVisible: Boolean(document.querySelector('[data-testid="reader-return-position"]')),
      }
    })
    const source = await snapshot()
    assert.equal(source.index, 3)
    assert.ok(source.src.includes(`/api/reader-progress-check-image/${START}-3.svg`))
    h.allowChapterChange = true

    const searchAndJump = async query => {
      await h.page.evaluate(() => document.querySelector('.md3-topbar-search')?.click())
      await h.page.waitForSelector('.reader-book-search', { timeout: 10000 })
      await h.page.type('.reader-book-search-input input', query, { delay: 5 })
      await h.page.waitForFunction(() => document.querySelectorAll('.reader-book-search-item').length === 1)
      await h.page.click('.reader-book-search-main')
    }

    await searchAndJump('MANGA-SAME')
    await h.page.waitForFunction(() => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      return Number(page?.dataset.mangaIndex) === 4
        && image?.getAttribute('src')?.includes('/api/reader-progress-check-image/1-4.svg')
        && Boolean(document.querySelector('[data-testid="reader-return-position"]'))
    }, { timeout: 10000 })
    const sameTarget = await snapshot()
    assert.equal(sameTarget.chapterIndex, START)
    assert.equal(sameTarget.index, 4)
    assert.ok(sameTarget.returnVisible)
    await h.page.click('.reader-return-position-main')
    await h.page.waitForFunction(expected => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      return Number(page?.dataset.mangaIndex) === expected.index
        && image?.getAttribute('src') === expected.src
        && !document.querySelector('[data-testid="reader-return-position"]')
    }, { timeout: 10000 }, source)
    assert.deepEqual(await snapshot(), source, '同章跳转返回原图片与原角标')

    await searchAndJump('MANGA-CROSS')
    await h.page.waitForFunction(() => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      const main = document.querySelector('main.reader-workspace')
      return Number(page?.dataset.mangaIndex) === 2
        && image?.getAttribute('src')?.includes('/api/reader-progress-check-image/0-2.svg')
        && Number(main?.getAttribute('data-session-index')) === 0
        && Boolean(document.querySelector('[data-testid="reader-return-position"]'))
    }, { timeout: 10000 })
    const crossTarget = await snapshot()
    assert.equal(crossTarget.chapterIndex, 0)
    assert.equal(crossTarget.index, 2)
    assert.ok(crossTarget.returnVisible)
    await h.page.click('.reader-return-position-main')
    await h.page.waitForFunction(expected => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      const main = document.querySelector('main.reader-workspace')
      return Number(page?.dataset.mangaIndex) === expected.index
        && image?.getAttribute('src') === expected.src
        && Number(main?.getAttribute('data-session-index')) === expected.chapterIndex
        && !document.querySelector('[data-testid="reader-return-position"]')
    }, { timeout: 10000 }, source)
    assert.deepEqual(await snapshot(), source, '跨章搜索跳转返回原章节与原图片')

    await h.page.keyboard.press('d')
    await h.page.waitForSelector('.reader-chapter-item', { timeout: 10000 })
    await h.page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[2]?.click())
    await h.page.waitForFunction(() => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      const main = document.querySelector('main.reader-workspace')
      return Number(page?.dataset.mangaIndex) === 0
        && image?.getAttribute('src')?.includes('/api/reader-progress-check-image/2-0.svg')
        && Number(main?.getAttribute('data-session-index')) === 2
        && Boolean(document.querySelector('[data-testid="reader-return-position"]'))
    }, { timeout: 10000 })
    await h.page.click('.reader-return-position-main')
    await h.page.waitForFunction(expected => {
      const page = document.querySelector('.manga-page')
      const image = page?.querySelector('.manga-page-image')
      const main = document.querySelector('main.reader-workspace')
      return Number(page?.dataset.mangaIndex) === expected.index
        && image?.getAttribute('src') === expected.src
        && Number(main?.getAttribute('data-session-index')) === expected.chapterIndex
        && !document.querySelector('[data-testid="reader-return-position"]')
    }, { timeout: 10000 }, source)
    assert.deepEqual(await snapshot(), source, '目录跳转返回原漫画图片屏')
  }, { mode: 'manga' })
  await scenario('10 切模式：滚动 -> 分页后视口首段不许漂', async h => {
    await h.scroll(0.35)
    await h.quiet()
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '滚动模式应能找到视口内首段')
    await h.setMode('paginate')
    await pause(300)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '分页模式应能找到视口内首段')
    const drift = Math.abs(after - before)
    console.log(`  · 切模式首段漂移 ${drift} 段（滚动 ${before} -> 分页 ${after}）`)
    // 旧版实测会漂（字号锚定缺陷同一根因）。这里是**基线钉**：先钉住当前上限，
    // A4 字号锚定改完后必须收紧到 1，届时本行注释与常量一起改。
    assert.ok(drift <= MODE_DRIFT_MAX, `切模式后首段漂了 ${drift} 段（基线钉 ${MODE_DRIFT_MAX}，A4 目标 <= 1）`)
  })
  await scenario('11 镜像：模型里的当前章始终等于屏幕上看到的章', async h => {
    const check = async label => {
      const { hasMain, sessionIndex, shellIndex } = await h.sessionMirror()
      assert.ok(hasMain, `${label}：main[data-session-index] 没渲染（A3-1 镜像没接上）`)
      assert.notEqual(shellIndex, null, `${label}：读不到当前 section 的 data-chapter-index`)
      assert.notEqual(sessionIndex, null, `${label}：读不到 data-session-index`)
      assert.equal(sessionIndex, shellIndex, `${label}：镜像第 ${sessionIndex} 章，屏幕上是第 ${shellIndex} 章`)
    }
    await check('初始')
    await h.scroll(0.55)
    await h.quiet()
    await check('滚动后')
    await h.setMode('paginate')
    await pause(300)
    await check('切分页后')
    for (let i = 0; i < 3; i += 1) await h.turnPage()
    await pause(200)
    await check('分页连翻三页后')
  })

  /**
   * A4-2 字号锚定。旧实现改字号后分页只「原地不动」（沿用旧页码）、滚动只留 window.scrollY，
   * 两边都会把读者甩到别处。判据分两条：
   * - 分页：改前那一页的首段必须**仍在屏内**（落进包含它的那一页，上游 MD3 的
   *   `ReaderPageNavigator.locateOrNull` 同一语义：整页吸附，不做页内偏移）；
   * - 滚动：锚点段必须回到视口顶部（滚动能精确到段，漂移上界钉 1）。
   */
  await scenario('12 分页：改字号后原首段不许丢', async h => {
    for (let i = 0; i < 3; i += 1) await h.turnPage()
    await pause(300)
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '分页模式应能找到视口内首段')
    await h.setFontSize(26)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改字号后仍应能找到视口内首段')
    const kept = await h.paragraphVisible(before)
    console.log(`  · 分页改字号首段 ${before} -> ${after}（原首段${kept ? '仍在屏内' : '已丢失'}）`)
    assert.ok(kept, `改字号后原首段 ${before} 不在屏内（现在首段是 ${after}）`)
  }, { mode: 'paginate' })

  await scenario('13 滚动：改字号后屏首段不许漂', async h => {
    await h.scroll(0.4)
    await h.quiet()
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '滚动模式应能找到视口内首段')
    await h.setFontSize(26)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改字号后仍应能找到视口内首段')
    const drift = Math.abs(after - before)
    console.log(`  · 滚动改字号首段漂移 ${drift} 段（${before} -> ${after}）`)
    assert.ok(drift <= 1, `改字号后首段漂了 ${drift} 段（${before} -> ${after}）`)
  })

  /**
   * A4-3 窗口尺寸锚定。拖窗口 / 转屏会重排正文，旧实现分页沿用旧页码（夹取）、滚动留着
   * window.scrollY —— 两边的读者位置都跟着排版漂走。判据与 12/13 同口径：
   * 分页看「改之前那一页的首段是否仍在屏内」，滚动看「屏首段漂移 ≤ 1」。
   */
  await scenario('14 分页：改窗口宽度后原首段不许丢', async h => {
    for (let i = 0; i < 3; i += 1) await h.turnPage()
    await pause(300)
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '分页模式应能找到视口内首段')
    await h.resizeTo(760)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改窗口后仍应能找到视口内首段')
    const kept = await h.paragraphVisible(before)
    console.log(`  · 分页改窗口首段 ${before} -> ${after}（原首段${kept ? '仍在屏内' : '已丢失'}）`)
    assert.ok(kept, `改窗口后原首段 ${before} 不在屏内（现在首段是 ${after}）`)
  }, { mode: 'paginate' })

  await scenario('15 滚动：改窗口宽度后屏首段不许漂', async h => {
    await h.scroll(0.45)
    await h.quiet()
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '滚动模式应能找到视口内首段')
    await h.resizeTo(760)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改窗口后仍应能找到视口内首段')
    const drift = Math.abs(after - before)
    console.log(`  · 滚动改窗口首段漂移 ${drift} 段（${before} -> ${after}）`)
    assert.ok(drift <= 1, `改窗口后首段漂了 ${drift} 段（${before} -> ${after}）`)
  })

  await scenario('16 划词：松手弹快捷条、点笔记换编辑器、取消后全部收起', async h => {
    const page = h.page
    // 先动一下位置，让本场景也带上一条进度请求（夹具对每个场景都要求有真实进度落库）。
    const snapshot = await h.scroll(0.3)
    await h.savedAfter(0, snapshot)
    // 真选一段正文（由 DOM 选区驱动，不是直接调组件）：左键松手才该出现快捷条。
    const picked = await page.evaluate(() => {
      // 只挑视口内的段落：真实划词不会发生在屏外，屏外段落的 rect 会把浮层带到视口上方。
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      const walker = paragraph ? document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT) : null
      const first = walker?.nextNode()
      if (!first || !first.textContent || !first.textContent.trim()) return null
      const range = document.createRange()
      range.setStart(first, 0)
      range.setEnd(first, Math.min(8, first.textContent.length))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.querySelector('.reader-main')?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      return { excerpt: selection.toString().trim(), rectTop: range.getBoundingClientRect().top }
    })
    assert.ok(picked?.excerpt, '正文要有可选中的文字，才能验证划词浮层')

    const menu = await page.waitForSelector('.reader-marking-menu', { visible: true })
    const labels = await page.$$eval('.reader-marking-btn', buttons => buttons.map(button => button.getAttribute('aria-label')))
    assert.deepEqual(labels, ['划线', '笔记', '复制', '复制为引用', '段评', '关闭'], '快捷条动作清单被改动')

    // 快捷条不许露在视口外（placeMarkingMenu 的夹取必须生效）。
    const box = await menu.boundingBox()
    const viewport = page.viewport()
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
      `快捷条越出视口：${JSON.stringify(box)} vs ${JSON.stringify(viewport)}`)
    // 快捷条的 left/top 就是自身左上角（placeMarkingMenu 的契约）：不许再被 CSS 平移半个身位，
    // 否则收了边距也还是露在视口外（6c288c0 起 CSS 的 translate(-50%,-100%-10px) 与夹取重复偏移）。
    assert.ok(Math.abs(box.y - (picked.rectTop - box.height - 8)) <= 1.5,
      `快捷条应贴在选区上方 8px：top=${box.y}，选区 top=${picked.rectTop}，高=${box.height}`)

    await page.click('.reader-marking-btn[aria-label="笔记"]')
    await page.waitForSelector('.reader-note-toolbar', { visible: true })
    assert.equal(await page.$('.reader-marking-menu'), null, '打开笔记编辑器后快捷条应让位')

    await page.click('.reader-note-toolbar .subtle-button:not(.is-danger)')
    await eventually(async () => {
      const toolbar = await page.$('.reader-note-toolbar')
      const marking = await page.$('.reader-marking-menu')
      return toolbar === null && marking === null
    }, '取消后笔记编辑器与快捷条都应消失')
  })

  // S6：`paragraphStarts` 是**转写前**空间，正文是转写后空间（AUD-07）。旧算法把 DOM 的
  // 段内偏移直接加到段首偏移上，非 off 模式下从第二段起整体跑偏；现在只存段首，高亮仍按摘录画。
  await scenario('24 s2t 划词：笔记偏移收敛到段首，高亮仍落在原句', async h => {
    const page = h.page
    const snapshot = await h.scroll(0.3)
    await h.savedAfter(0, snapshot)

    const firstText = () => page.$eval('.reader-paragraph', node => node.textContent)
    const offText = await firstText()
    await page.evaluate(() => window.__readerProgressCheck.setScriptMode('s2t'))
    // 字典是动态 chunk：等正文真换了字形再选，否则测的还是 off 路径。
    await eventually(async () => {
      const now = await firstText().catch(() => offText)
      return now !== offText
    }, 's2t 应把正文换成转写字形（字典 chunk 加载完成后）')

    // 从段内第 2 个字选起：选在段首时新旧算法结果相同，分不出对错。
    const picked = await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      const walker = paragraph ? document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT) : null
      const first = walker?.nextNode()
      if (!first || !first.textContent || first.textContent.length < 12) return null
      const range = document.createRange()
      range.setStart(first, 2)
      range.setEnd(first, 10)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.querySelector('.reader-main')?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      return {
        excerpt: selection.toString().trim(),
        paragraphIndex: Number(paragraph.getAttribute('data-paragraph-index')),
      }
    })
    assert.ok(picked?.excerpt, '正文要有可划的词，才能验证笔记偏移')
    assert.ok(picked.paragraphIndex > 0, '要挑非首段：首段的段首偏移是 0，新旧算法分不出来')

    await page.waitForSelector('.reader-marking-menu', { visible: true })
    await page.click('.reader-marking-btn[aria-label="划线"]')
    await eventually(async () => h.notePosts.length > 0, '划线应发出一次笔记创建请求')
    const note = h.notePosts.at(-1)

    // 期望值用产品自己的拆段规则算，不在夹具里复刻一份：
    // `paragraphStarts[i]` = 前 i 段原文长度之和 + 每段一个换行（`ReaderScreen` 的算法）。
    const expected = await page.evaluate(async (raw, index) => {
      const { splitParagraphs } = await import('/src/features/reader/content/paragraphs.ts')
      const lines = splitParagraphs(raw)
      let running = 0
      for (let i = 0; i < index; i += 1) running += (lines[i] ?? '').length + 1
      return { start: running, count: lines.length }
    }, contents[START], picked.paragraphIndex)
    assert.ok(picked.paragraphIndex < expected.count, `段号越界：${picked.paragraphIndex} / ${expected.count}`)

    assert.equal(note.startOffset, expected.start,
      `s2t 下笔记应落在段首 ${expected.start}（旧算法会写成段首+段内偏移）：${JSON.stringify(note)}`)
    assert.equal(note.endOffset - note.startOffset, picked.excerpt.length,
      '终点按摘录长度收口，不把两种空间的长度差带进来')

    // 高亮按摘录定位（`text.indexOf(excerpt)`），偏移收敛到段首不该让划线画错位置。
    const highlighted = await page.evaluate(() => {
      const mark = document.querySelector('.reader-note-highlight')
      return mark ? mark.textContent : null
    })
    assert.equal(highlighted, picked.excerpt, '高亮应仍落在原句上')
  })

  await scenario('17 右键：无选区只给目录，有选区先给选段动作', async h => {
    const page = h.page
    const snapshot = await h.scroll(0.3)
    await h.savedAfter(0, snapshot)

    const labelsOf = selector => page.$$eval(selector, nodes => nodes.map(node => node.textContent.trim()))
    const fireContextMenu = () => page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      if (!paragraph) return { dispatched: false, paragraphs: document.querySelectorAll('.reader-paragraph').length }
      paragraph.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 220 }))
      return { dispatched: true, paragraphs: document.querySelectorAll('.reader-paragraph').length }
    })
    const drawerOpen = async () => (await page.$('.reader-drawer.open')) !== null
    const tocChrome = () => page.$eval('.reader-workspace', node => {
      const backdrop = node.querySelector('.reader-drawer-backdrop')
      return {
        docked: node.classList.contains('is-toc-docked'),
        overlay: node.classList.contains('is-toc-overlay'),
        backdrop: backdrop ? getComputedStyle(backdrop).display : null,
      }
    })

    // 一：手上没选字 → 菜单只该有「章节目录」（上游长按菜单在没有选区时的退化形态）。
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    const fired = await fireContextMenu()
    assert.ok(fired.dispatched, `视口内要有段落可右键（共 ${fired.paragraphs} 个）`)
    await page.waitForSelector('.context-menu[role="menu"]', { visible: true })
    assert.deepEqual(await labelsOf('.context-menu [role="menuitem"]'), ['章节目录'], '无选区时菜单不该有选段动作')

    // 点它应真的打开目录抽屉，菜单自己收起。
    await page.click('.context-menu [role="menuitem"]')
    await eventually(drawerOpen, '点「章节目录」应打开目录抽屉')
    assert.equal(await page.$('.context-menu'), null, '选完菜单项后菜单应收起')
    const docked = await tocChrome()
    assert.equal(docked.docked, true, `宽屏目录应停靠在正文左侧：${JSON.stringify(docked)}`)
    assert.equal(docked.backdrop, 'none', '停靠目录不是覆盖层，不应压暗正文')
    await page.keyboard.press('Escape')
    await pause(100)
    assert.ok(await drawerOpen(), '停靠目录不归 Esc 关闭')

    // 同一入口在窄屏是覆盖式目录：有遮罩，Esc 也只关掉这一层覆盖面板。
    await h.resizeTo(760, 844)
    await eventually(async () => !(await drawerOpen()) && !(await tocChrome()).docked,
      '缩到窄屏后应退出停靠目录')
    await fireContextMenu()
    await page.waitForSelector('.context-menu[role="menu"]', { visible: true })
    await page.click('.context-menu [role="menuitem"]')
    await eventually(async () => (await drawerOpen()) && (await tocChrome()).overlay,
      '窄屏点「章节目录」应打开覆盖式目录')
    const overlay = await tocChrome()
    assert.notEqual(overlay.backdrop, 'none', `覆盖式目录应有遮罩：${JSON.stringify(overlay)}`)
    await page.keyboard.press('Escape')
    await eventually(async () => !(await drawerOpen()), 'Esc 应关掉覆盖式目录')

    // 二：手上选着字 → 先给选段动作（复制/引用/划线/笔记/段评），目录排最后。
    const picked = await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      const walker = paragraph ? document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT) : null
      const first = walker?.nextNode()
      if (!first || !first.textContent) return null
      const range = document.createRange()
      range.setStart(first, 0)
      range.setEnd(first, Math.min(8, first.textContent.length))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return selection.toString().trim()
    })
    assert.ok(picked, '正文要有可选中的文字，才能验证右键菜单的选段分支')
    await fireContextMenu()
    await page.waitForSelector('.context-menu[role="menu"]', { visible: true })
    assert.deepEqual(await labelsOf('.context-menu [role="menuitem"]'),
      ['复制', '复制为引用', '划线', '笔记', '段评', '章节目录'], '有选区时的右键动作清单被改动')

    await page.keyboard.press('Escape')
    await eventually(async () => (await page.$('.context-menu')) === null, 'Esc 应收起右键菜单')
  })

  await scenario('19 简繁/口径变化：checksum 不匹配时恢复到同一段的段首', async h => {
    const count = h.saves.length
    const snapshot = await h.scroll(0.45)
    assert.equal(snapshot.chapterIndex, START)
    const row = await h.savedAfter(count, snapshot)
    const anchor = row.body.paragraphAnchor
    const index = Number(String(anchor).replace(/^p/, ''))
    assert.ok(Number.isInteger(index) && index > 4 && index < 60, `锚点必须落在章节中段：${anchor}`)
    assert.match(String(row.body.positionChecksum), /^v2:sha256-128:[0-9a-f]{32}:[0-9a-f]{32}$/,
      `P3 起存档应写 v2 双指纹：${row.body.positionChecksum}`)

    // 等价于简繁切换：content 指纹不变，只把 transform 指纹换成另一枚（模拟换词表/模式）。
    const stale = {
      ...row.body,
      positionChecksum: String(row.body.positionChecksum).replace(/:([0-9a-f]{32})$/, `:${'0'.repeat(32)}`),
    }
    h.progress = stale
    // 新导航 = 「带着存档重新打开这本书」：文档从 0 开始，不触发 reload/返回时的浏览器滚动还原。
    await h.page.evaluateOnNewDocument(progress => {
      window.__injectProgress = progress
      history.scrollRestoration = 'manual'
    }, stale)
    await h.page.goto(new URL(FIXTURE_PATH, BASE).href, { waitUntil: 'domcontentloaded' })
    // 导航会中断上一个文档里在飞的 PUT：夹具的 active 计数不会自己清，quiet() 会永远等下去。
    h.active.clear()
    await h.page.waitForFunction(() => {
      const root = document.querySelector('.reading-content')
      return window.__readerProgressCheck?.isOpen && root?.querySelectorAll('p').length >= 30
        && !document.querySelector('.reader-error')
    }, { timeout: 45000 })
    // 落点在 layout effect：等两帧 + 一拍，别把恢复前的首帧当结果。
    await h.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await pause(400)


    const landed = await h.page.evaluate(target => {
      const section = document.querySelector(`.reading-content section[data-chapter-index="${target.chapter}"]`)
      const el = section?.querySelector(`[data-paragraph-index="${target.index}"]`)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const metrics = window.__readerProgressScrollMetrics()
      return { top: Math.round(rect.top - metrics.rootTop), scrollY: Math.round(metrics.top) }
    }, { chapter: row.body.chapterIndex, index })
    assert.ok(landed, `重新打开后第 ${row.body.chapterIndex} 章应有第 ${index} 段`)
    assert.ok(Math.abs(landed.top) <= 80, `目标段应贴视口上沿（top=${landed.top}px）`)
    assert.ok(landed.scrollY > 200, '不允许停在章首附近')
    // S3b/S5：恢复要自己声明「真到位」。段号对上但 grade 是 anchor/none，就是报告里说的假成功 ——
    // 只看 DOM 位置会把「滚到章首也算落点」放过，所以两种证据都要。
    const restore = lastRestore(h, row.body.chapterIndex)
    assert.ok(restore, `应有 reader-restore 落点日志：${JSON.stringify(h.restoreLogs)}`)
    assert.equal(restore.grade, 'exact', `落点等级应为 exact：${JSON.stringify(restore)}`)
  })

  await scenario('20 简繁往返：字形换算变了也只认同一段', async h => {
    const count = h.saves.length
    const snapshot = await h.scroll(0.45)
    const row = await h.savedAfter(count, snapshot)
    const index = Number(String(row.body.paragraphAnchor).replace(/^p/, ''))
    assert.ok(Number.isInteger(index) && index > 4, `锚点应落在中段：${row.body.paragraphAnchor}`)
    assert.match(String(row.body.positionChecksum), /^v2:/, '新写存档必须是 v2 双指纹')
    h.progress = row.body

    const land = async mode => {
      await h.page.evaluate(m => window.__readerProgressCheck.setScriptMode(m), mode)
      await h.page.evaluate(progress => window.__readerProgressCheck.reopen(progress), row.body)
      await h.page.waitForFunction(() => {
        const root = document.querySelector('.reading-content')
        return window.__readerProgressCheck?.isOpen && root?.querySelectorAll('p').length >= 30
          && !document.querySelector('.reader-error')
      }, { timeout: 45000 })
      /*
        完整套件里的首次切换会和其他场景的 Chromium/Vite 工作挤在一起。固定 500ms
        在单跑时够，连跑时会读到恢复中的中间位置（约 1.9k px），随后才落到段首。
        等 DOM 真正满足断言再读数；后面的 exact 日志仍单独校验，不能靠比例蒙混。
      */
      try {
        await h.page.waitForFunction(({ chapter, index }) => {
          const section = document.querySelector(`.reading-content section[data-chapter-index="${chapter}"]`)
          const el = section?.querySelector(`[data-paragraph-index="${index}"]`)
          if (!el) return false
          const metrics = window.__readerProgressScrollMetrics()
          return Math.abs(el.getBoundingClientRect().top - metrics.rootTop) <= 80 && metrics.top > 200
        }, { timeout: TIMEOUT }, { chapter: row.body.chapterIndex, index })
      } catch (error) {
        const debug = await h.page.evaluate(({ chapter, index }) => {
          const section = document.querySelector(`.reading-content section[data-chapter-index="${chapter}"]`)
          const el = section?.querySelector(`[data-paragraph-index="${index}"]`)
          const metrics = window.__readerProgressScrollMetrics()
          return {
            chapter: document.querySelector('.reading-content')?.querySelector('[data-chapter-index]')?.getAttribute('data-chapter-index'),
            index,
            exists: !!el,
            top: el ? Math.round(el.getBoundingClientRect().top - metrics.rootTop) : null,
            scrollY: Math.round(metrics.top),
            sections: document.querySelectorAll('.reading-content section[data-chapter-index]').length,
            visible: section ? [...section.querySelectorAll('[data-paragraph-index]')].map(node => {
              const rect = node.getBoundingClientRect()
              return {
                index: Number(node.getAttribute('data-paragraph-index')),
                top: Math.round(rect.top - metrics.rootTop),
                bottom: Math.round(rect.bottom - metrics.rootTop),
              }
            }).filter(row => row.bottom > 0 && row.top < metrics.viewport).slice(0, 3) : [],
            firstText: section?.querySelector('[data-paragraph-index]')?.textContent?.slice(0, 20) ?? null,
          }
        }, { chapter: row.body.chapterIndex, index })
        throw new Error(`${error.message}; ${mode} landed=${JSON.stringify(debug)}`)
      }
      return h.page.evaluate(({ chapter, index }) => {
        const section = document.querySelector(`.reading-content section[data-chapter-index="${chapter}"]`)
        const el = section?.querySelector(`[data-paragraph-index="${index}"]`)
        if (!el) return null
        const metrics = window.__readerProgressScrollMetrics()
        return {
          top: Math.round(el.getBoundingClientRect().top - metrics.rootTop),
          scrollY: Math.round(metrics.top),
          contentVisibility: getComputedStyle(el).contentVisibility,
        }
      }, { chapter: row.body.chapterIndex, index })
    }

    for (const mode of ['s2t', 't2s', 'off']) {
      const landed = await land(mode)
      assert.ok(landed, `${mode} 后第 ${row.body.chapterIndex} 章第 ${index} 段应存在`)
      assert.ok(Math.abs(landed.top) <= 80, `${mode} 后应贴回第 ${index} 段段首（top=${landed.top}px）`)
      assert.ok(landed.scrollY > 200, `${mode} 后不允许停在章首附近`)
      assert.equal(landed.contentVisibility, 'auto', `${mode} 后应恢复离屏段落优化`)
      const grade = lastRestore(h, row.body.chapterIndex)
      assert.ok(grade, `${mode} 后应有落点日志：${JSON.stringify(h.restoreLogs)}`)
      assert.equal(grade.grade, 'exact', `${mode} 后应是精确落点，不许靠比例蒙对：${JSON.stringify(grade)}`)
    }
  })

  await scenario('21 旧客户端后写 legacy：不崩、按比例、不回写 -1', async h => {
    const count = h.saves.length
    const snapshot = await h.scroll(0.5)
    const row = await h.savedAfter(count, snapshot)
    assert.match(String(row.body.positionChecksum), /^v2:/)

    // 老客户端不认识 v2，用 legacy 行覆盖同一本书（字段都在，只是没有双指纹）。
    const legacy = {
      chapterUrl: row.body.chapterUrl,
      chapterIndex: row.body.chapterIndex,
      scrollPosition: 0.25,
      charOffset: 12000,
      paragraphAnchor: null,
      positionVersion: 1,
      positionChecksum: 'a1b2c3d4',
    }
    h.progress = legacy
    await h.page.evaluateOnNewDocument(progress => {
      window.__injectProgress = progress
      history.scrollRestoration = 'manual'
    }, legacy)
    await h.page.goto(new URL(FIXTURE_PATH, BASE).href, { waitUntil: 'domcontentloaded' })
    h.active.clear()
    await h.page.waitForFunction(() => {
      const root = document.querySelector('.reading-content')
      return window.__readerProgressCheck?.isOpen && root?.querySelectorAll('p').length >= 30
        && !document.querySelector('.reader-error')
    }, { timeout: 45000 })
    // 比例是按**恢复那一刻**的容量算的；随后续载把文档拉长，比例会显得偏小，
    // 所以拿刚打开时的 max 作分母，而不是 700ms 后的。
    const early = await h.page.evaluate(() => {
      const metrics = window.__readerProgressScrollMetrics()
      return {
        y: Math.round(metrics.top),
        max: Math.round(metrics.max),
        sections: [...document.querySelectorAll('.reading-content .reader-flow-chapter')]
          .map(node => ({ chapter: node.dataset.chapterIndex, height: Math.round(node.getBoundingClientRect().height) })),
      }
    })
    await pause(700)

    const view = await h.page.evaluate(() => {
      const metrics = window.__readerProgressScrollMetrics()
      return {
        y: Math.round(metrics.top),
        max: Math.round(metrics.max),
        sections: [...document.querySelectorAll('.reading-content .reader-flow-chapter')]
          .map(node => ({ chapter: node.dataset.chapterIndex, height: Math.round(node.getBoundingClientRect().height) })),
      }
    })
    assert.ok(view.max > 1000 && early.max > 1000, '夹具正文应足够长')
    assert.ok(Math.abs(view.y - early.max * 0.25) <= early.max * 0.1,
      `legacy 行应按 scrollPosition=0.25 落点（y=${view.y}, earlyMax=${early.max}, lateMax=${view.max}）`)
    assert.ok(view.y > 200, '不能停在章首')
    // legacy 行没有双指纹，恢复链只能走比例：等级必须是 proportion，而不是假装 exact。
    const grade = lastRestore(h, row.body.chapterIndex)
    assert.ok(grade, `legacy 恢复应有落点日志：${JSON.stringify(h.restoreLogs)}`)
    assert.equal(grade.grade, 'proportion', `legacy 行只能按比例落点：${JSON.stringify(grade)}`)

    await pause(900)
    for (const saved of h.saves) {
      const offset = saved.body?.charOffset
      if (typeof offset === 'number') {
        assert.ok(Number.isSafeInteger(offset) && offset >= 0, `存档不许出现 charOffset=${offset}`)
      }
    }
  })

  await scenario('22 旧快照写入遇 409：带服务端 epoch 重试一次并成功', async h => {
    const first = await h.scroll(0.2)
    await h.savedAfter(0, first)
    const before = h.epoch
    h.nextConflict = true
    const count = h.saves.length
    const snapshot = await h.scroll(0.7)
    const row = await h.savedAfter(count, snapshot)
    assert.equal(h.conflicts, 1, '应只冲突一次')
    assert.equal(row.ifMatch, `"${before}"`, '重试必须带服务端当前 epoch')
    assert.equal(row.body.positionEpoch, before + 1, '重试成功后版本推进')
    assert.equal(await h.page.$('.reader-progress-save'), null, '不得出现保存失败')
  })

  await scenario('18 复制为引用：正文 + 一行《书名》·章节名', async h => {
    const page = h.page
    const snapshot = await h.scroll(0.3)
    await h.savedAfter(0, snapshot)

    // 剪贴板不可用于断言，换成能记下来的桩：写入什么，就断言什么。
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.__copiedText = text; (window.__copiedAll = window.__copiedAll || []).push(text) } },
      })
    })

    const picked = await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      const walker = paragraph ? document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT) : null
      const first = walker?.nextNode()
      if (!first || !first.textContent) return null
      const range = document.createRange()
      range.setStart(first, 0)
      range.setEnd(first, Math.min(8, first.textContent.length))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return {
        excerpt: selection.toString().trim(),
        chapterIndex: paragraph.closest('[data-chapter-index]')?.dataset.chapterIndex ?? null,
      }
    })
    assert.ok(picked?.excerpt && picked.chapterIndex != null, '正文要有可选中文字，且段落要带章节号')

    await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.top > 120 && rect.bottom < window.innerHeight - 120
      })
      paragraph.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 220 }))
    })
    await page.waitForSelector('.context-menu[role="menu"]', { visible: true })
    // Playwright 的 hasText 会连父节点一起算，`复制` 那一项也能匹配到「复制为引用」；按精确文本点。
    await page.evaluate(() => {
      const item = [...document.querySelectorAll('.context-menu [role="menuitem"]')]
        .find(node => node.textContent.trim() === '复制为引用')
      if (!item) throw new Error('菜单里没有「复制为引用」')
      item.click()
    })
    await eventually(async () => typeof (await page.evaluate(() => window.__copiedText)) === 'string',
      '点「复制为引用」应真的写入剪贴板')

    const copied = await page.evaluate(() => window.__copiedText)
    // 连续滚动时视口里的段落可能已经属于第 2 章，章节号从段落容器上取（data-chapter-index）。
    const expected = `${picked.excerpt}\n—— 《阅读进度测试夹具》 · ${chapters[Number(picked.chapterIndex)].title}`
    assert.equal(copied, expected, `引用格式/入参不对：${JSON.stringify(await page.evaluate(() => window.__copiedAll))}`)
  })

  await scenario('23 深段 + 指纹过期：靠段落锚点落到 exact，不靠比例', async h => {
    // 场景 19 的段落在中段、指纹只坏一半。这一条把手感最差的一类存档钉住：两枚指纹都对不上
    // （换源/重排），只剩段落锚点可用；同时 scrollPosition 给个会明显跑偏的比例 0.6。
    // 判据是段落锚点 p40 —— 回退链一旦坏掉，grade 会降级成 proportion/anchor 而不是 exact。
    // 注意夹具 reopen 始终从 START 章开，所以这里只换章内深度，不换章。
    const count = h.saves.length
    const snapshot = await h.scroll(0.2)
    const base = (await h.savedAfter(count, snapshot)).body
    const chapter = base.chapterIndex
    const target = 40
    const seed = {
      ...base,
      scrollPosition: 0.6,
      charOffset: -1,
      paragraphAnchor: `p${target}`,
      positionChecksum: 'v2:sha256-128:00000000000000000000000000000000:11111111111111111111111111111111',
    }
    await h.page.evaluate(progress => window.__readerProgressCheck.reopen(progress), seed)
    // puppeteer 的 waitForFunction 是 (fn, options, ...args)，选项在参数前面；
    // 写成 (fn, arg, options) 会静默退化成默认 10s 超时。
    await h.page.waitForFunction(index => document.querySelector(
      `.reading-content section[data-chapter-index="${index.chapter}"] [data-paragraph-index="${index.target}"]`),
    { timeout: 45000 }, { chapter, target })
    // 落点在 layout effect：等两帧 + 一拍，别把恢复前的首帧当结果。
    await h.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await pause(500)

    const landed = await h.page.evaluate(index => {
      const el = document.querySelector(`.reading-content section[data-chapter-index="${index.chapter}"] [data-paragraph-index="${index.target}"]`)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const metrics = window.__readerProgressScrollMetrics()
      return { top: Math.round(rect.top - metrics.rootTop), y: Math.round(metrics.top) }
    }, { chapter, target })
    assert.ok(landed, `第 ${chapter} 章应有第 ${target} 段`)
    assert.ok(Math.abs(landed.top) <= 80, `段落锚点应贴视口上沿（top=${landed.top}px）`)
    assert.ok(landed.y > 200, '不允许停在章首附近')
    const grade = lastRestore(h, chapter)
    assert.ok(grade, `深段恢复应有落点日志：${JSON.stringify(h.restoreLogs)}`)
    assert.equal(grade.grade, 'exact', `深段落点等级应为 exact：${JSON.stringify(grade)}`)
  })

  /**
   * H4 公共前置：滚到 0.34 存档并成功落库，挂起生产那一次 120ms 恢复校正，
   * 重新打开阅读器并确认恢复到精确落点。返回输入前的位置与保存游标。
   */
  async function reopenWithHeldRestoreCorrection(h) {
    const count = h.saves.length
    const initialSnapshot = await h.scroll(0.34)
    const saved = (await h.savedAfter(count, initialSnapshot)).body
    const chapter = saved.chapterIndex

    await h.page.evaluate(() => window.__readerProgressCheck.armRestoreCorrection())
    await h.page.evaluate(progress => window.__readerProgressCheck.reopen(progress), saved)
    await h.page.waitForFunction(() => {
      const root = document.querySelector('.reading-content')
      return window.__readerProgressCheck?.isOpen && root?.querySelectorAll('p').length >= 30
    }, { timeout: 45000 })
    await eventually(async () => {
      const state = await h.page.evaluate(() => window.__readerProgressCheck.restoreCorrectionState())
      return state.held ? state : null
    }, '精确恢复后的真实 120ms 校正已挂起')
    const grade = lastRestore(h, chapter)
    assert.equal(grade?.grade, 'exact', `恢复必须先到精确落点：${JSON.stringify(grade)}`)
    return {
      chapter,
      saveCountBeforeInput: h.saves.length,
      before: await h.page.evaluate(() => window.__readerProgressScrollMetrics().top),
    }
  }

  async function expectRestoreCorrectionCancelled(h, label) {
    await eventually(async () => {
      const state = await h.page.evaluate(() => window.__readerProgressCheck.restoreCorrectionState())
      return state.cancelled ? state : null
    }, `${label} 输入已取消恢复校正`)
  }

  async function waitReaderScrollSettled(h) {
    await h.page.evaluate(() => new Promise(resolve => {
      const root = window.__readerProgressScrollMetrics().root || window
      let settled
      const finish = () => {
        root.removeEventListener('scroll', reset)
        resolve()
      }
      const reset = () => {
        clearTimeout(settled)
        settled = setTimeout(finish, 250)
      }
      root.addEventListener('scroll', reset, { passive: true })
      reset()
      setTimeout(finish, 3000)
    }))
  }

  async function currentScrollSnapshot(h) {
    return h.page.evaluate(() => {
      const section = document.querySelector('.reading-content .reader-flow-chapter')
      const metrics = window.__readerProgressScrollMetrics()
      const currentTop = metrics.top + section.getBoundingClientRect().top - metrics.rootTop
      return {
        chapterIndex: Number(section.dataset.chapterIndex),
        movedAt: Date.now(),
        fraction: Math.max(0, Math.min(1,
          (metrics.top - currentTop) / (section.offsetHeight - metrics.viewport))),
      }
    })
  }

  /** 用户滚动结束后：位置按用户输入的方向保留，且最新位置真实保存成功。 */
  async function expectUserScrollKeptAndSaved(h, context, direction) {
    await waitReaderScrollSettled(h)
    const after = await h.page.evaluate(() => window.__readerProgressScrollMetrics().top)
    if (direction === 'down') {
      assert.ok(after > context.before + 80, `用户向下滚动应保留（before=${context.before}, after=${after}）`)
    } else if (direction === 'up') {
      assert.ok(after < context.before - 80, `用户向上滚动应保留（before=${context.before}, after=${after}）`)
    }
    const snapshot = await currentScrollSnapshot(h)
    await h.savedAfter(context.saveCountBeforeInput, snapshot)
    return after
  }

  /** 没有滚动意图的输入（点击/触摸）：校正已被取消、释放也不会触发，位置不被拽回。 */
  async function expectCancelledCorrectionDoesNotMove(h, context) {
    const released = await h.page.evaluate(() => window.__readerProgressCheck.releaseRestoreCorrection())
    assert.equal(released, 'cancelled', '已取消的校正不得再被释放执行')
    await pause(300)
    const after = await h.page.evaluate(() => window.__readerProgressScrollMetrics().top)
    assert.ok(Math.abs(after - context.before) <= 1,
      `取消后位置不应被拽回（before=${context.before}, after=${after}）`)
  }

  await scenario('25 H4：PageDown 用户滚动取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    await h.page.keyboard.press('PageDown')
    await expectRestoreCorrectionCancelled(h, 'PageDown')
    await expectUserScrollKeptAndSaved(h, context, 'down')
  })

  await scenario('26 H4：空格键翻屏取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    await h.page.keyboard.press('Space')
    await expectRestoreCorrectionCancelled(h, 'Space')
    await expectUserScrollKeptAndSaved(h, context, 'down')
  })

  await scenario('27 H4：PageUp 反向翻屏取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    await h.page.keyboard.press('PageUp')
    await expectRestoreCorrectionCancelled(h, 'PageUp')
    await expectUserScrollKeptAndSaved(h, context, 'up')
  })

  await scenario('28 H4：滚轮取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    await h.page.mouse.move(640, 420)
    await h.page.mouse.wheel({ deltaY: 600 })
    await expectRestoreCorrectionCancelled(h, 'wheel')
    await expectUserScrollKeptAndSaved(h, context, 'down')
  })

  await scenario('29 H4：指针按下取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    await h.page.mouse.click(640, 420)
    await expectRestoreCorrectionCancelled(h, 'pointerdown')
    await expectCancelledCorrectionDoesNotMove(h, context)
  })

  await scenario('30 H4：触摸取消迟到的恢复校正', async h => {
    const context = await reopenWithHeldRestoreCorrection(h)
    const client = await h.page.createCDPSession()
    try {
      await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: 640, y: 420, radiusX: 2, radiusY: 2, force: 1, id: 1 }],
      })
      await expectRestoreCorrectionCancelled(h, 'touchstart')
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally {
      await client.detach().catch(() => {})
    }
    await expectCancelledCorrectionDoesNotMove(h, context)
  })

  /**
   * AUD-10：分页的列高等于正文盒高度。窗口只改高度（不动宽度）时正文同样重排，
   * 沿用旧页码会把读者甩到别的段落。判据与场景 14 宽度变化同口径：改前那一页首段仍在屏内。
   * 连续翻三页后不等待采样定时器，趁 track 仍在滑动就改高度：这是实际可发生的竞争窗口。
   */
  await scenario('31 分页：改窗口高度后原首段不许丢', async h => {
    for (let i = 0; i < 3; i += 1) await h.turnPage()
    const before = await h.firstParagraphOnPaginatedPage(await h.pageNumber() - 1)
    assert.notEqual(before, null, '分页模式应能找到视口内首段')
    await h.resizeTo(1100, 620)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改窗口高度后仍应能找到视口内首段')
    const kept = await h.paragraphVisible(before)
    console.log(`  · 分页改高度首段 ${before} -> ${after}（原首段${kept ? '仍在屏内' : '已丢失'}）`)
    assert.ok(kept, `改窗口高度后原首段 ${before} 不在屏内（现在首段是 ${after}）`)
  }, { mode: 'paginate' })

  /** 滚动模式只改高度不重排正文：不重锚是既定行为，屏首段不应跳章。 */
  await scenario('32 滚动：改窗口高度后屏首段不许跳', async h => {
    await h.scroll(0.45)
    await h.quiet()
    const before = await h.firstVisibleParagraphIndex()
    assert.notEqual(before, null, '滚动模式应能找到视口内首段')
    await h.resizeTo(1100, 620)
    const after = await h.firstVisibleParagraphIndex()
    assert.notEqual(after, null, '改窗口高度后仍应能找到视口内首段')
    const drift = Math.abs(after - before)
    console.log(`  · 滚动改窗口高度首段漂移 ${drift} 段（${before} -> ${after}）`)
    assert.ok(drift <= 1, `改窗口高度后屏首段漂了 ${drift} 段（${before} -> ${after}）`)
  })

} catch (error) {
  failures += 1
  console.error(`FAIL setup: ${error.message}`)
} finally {
  if (browser) {
    try { await browser.close() } catch (error) {
      failures += 1
      console.error(`FAIL browser.close: ${error.message}`)
    }
  }
  console.log(`reader-progress-check: ${passed} pass, ${failures} fail`)
  if (failures) process.exitCode = 1
}
