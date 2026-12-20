/**
 * 移出书架的端到端边界：服务端记录、章节/正文入口和浏览器 IndexedDB 必须一起清。
 *
 * 用唯一的本地探针书，不碰用户书架；从真实书架卡的「书籍管理 → 移出书架」触发，
 * 删除前手工在浏览器缓存一条正文，删除后确认这条记录真的不见了。
 *
 * 跑法（推荐让隔离后端同时托管已构建前端，保证真实同源）：
 *   $env:LEGADO_API_URL='http://127.0.0.1:62279'
 *   $env:LEGADO_WEB_URL='http://127.0.0.1:62279'
 *   node tools/verify/shelf-remove-offline-check.mjs
 */
import path from 'node:path'
import { createRequire } from 'node:module'
import { SHOTS, launchOptions, acceptAgreement } from './env.mjs'

const require = createRequire(path.join(import.meta.dirname, '../../web/package.json'))
const puppeteer = require('puppeteer-core')

const API_BASE = process.env.LEGADO_API_URL?.replace(/\/$/, '')
const WEB_BASE = process.env.LEGADO_WEB_URL?.replace(/\/$/, '')
if (!API_BASE || !WEB_BASE) {
  console.error('缺少 LEGADO_API_URL 或 LEGADO_WEB_URL：拒绝误测日常实例')
  process.exit(1)
}

const STAMP = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
// 本地书解析器会把 `_`、`-` 和空白当成书名/作者分隔符，因此探针名必须把
// 时间戳直接接在书名后，才能让每次运行的书名都可唯一命中。
const PROBE_NAME = `移架离线探针${STAMP}`
const LOCAL_BOOK_SOURCE_ID = 'loc_book'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

let pass = 0
let fail = 0
const ok = (label, condition, detail = '') => {
  if (condition) {
    pass++
    console.log(`  PASS ${label}${detail ? `  — ${detail}` : ''}`)
  } else {
    fail++
    console.log(`  FAIL ${label}  — ${detail || '断言不成立'}`)
  }
}

const bookText = Array.from({ length: 4 }, (_, index) =>
  `第${index + 1}章 移架探针${index + 1}\n\n这是用于验证移出书架后正文入口失效的测试段落。`,
).join('\n\n')

const importProbe = async () => {
  const form = new FormData()
  form.append('file', new Blob([bookText], { type: 'text/plain; charset=utf-8' }), `${PROBE_NAME}.txt`)
  const response = await fetch(`${API_BASE}/api/bookshelf/import-local?tocRule=builtin`, {
    method: 'POST',
    body: form,
  })
  const body = await response.json().catch(() => null)
  const item = body?.results?.[0] ?? null
  // 导入响应只描述文件处理结果，不重复回传固定本地书源 id。
  return { status: response.status, item: item ? { ...item, sourceId: LOCAL_BOOK_SOURCE_ID } : null }
}

const requestJson = async (method, p, body) => {
  const response = await fetch(`${API_BASE}${p}`, {
    method,
    // 本机直连不伪造 Origin：服务端只拦“声称来自别的页面”的写请求，
    // 这里不是浏览器页面，正确做法是让同源守卫看到它没有 Origin。
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 空响应即可 */ }
  return { status: response.status, text, json }
}

const removeProbe = async probe => {
  if (!probe?.bookUrl) return
  await requestJson(
    'DELETE',
    `/api/bookshelf?sourceId=${encodeURIComponent(probe.sourceId)}&bookUrl=${encodeURIComponent(probe.bookUrl)}`,
  ).catch(() => undefined)
}

let probe = null
let browser = null
const errors = []
const httpErrors = []
const scriptContentErrors = []
const failedRequests = []
const successfulResponses = new Set()

try {
  const imported = await importProbe()
  probe = imported.item
  ok('唯一本地探针书已导入', imported.status === 200 && probe?.success && probe?.bookUrl,
    `${imported.status} · ${probe?.name ?? ''} · ${probe?.totalChapters ?? 0} 章`)
  if (!probe?.bookUrl) throw new Error('探针书导入失败，无法继续')

  const toc = await requestJson('POST', '/api/books/chapters', {
    sourceId: probe.sourceId,
    bookUrl: probe.bookUrl,
  })
  const firstChapter = Array.isArray(toc.json) ? toc.json[0] : null
  ok('删除前目录可读', toc.status === 200 && !!firstChapter, `${toc.status} · ${firstChapter?.title ?? '无章节'}`)
  if (!firstChapter?.url) throw new Error('探针书没有可缓存的章节')

  await requestJson('PUT', '/api/reading-progress', {
    sourceId: probe.sourceId,
    bookUrl: probe.bookUrl,
    chapterUrl: firstChapter.url,
    chapterIndex: 0,
    scrollPosition: 0,
  })

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900 })
  await page.setBypassServiceWorker(true)
  await page.setCacheEnabled(false)

  page.on('pageerror', error => {
    errors.push(String(error?.stack || error))
  })
  page.on('console', message => {
    if (message.type() !== 'error') return
    const location = message.location()
    errors.push(`${message.text()} (${location.url || 'unknown'}:${location.lineNumber ?? 0})`)
  })
  page.on('response', response => {
    if (response.ok()) successfulResponses.add(response.url())
    if (response.url().includes('/api/bookshelf') && response.request().method() === 'DELETE' && !response.ok()) {
      httpErrors.push(`${response.status()} ${response.url()}`)
    }
    if (response.request().resourceType() === 'script') {
      const contentType = response.headers()['content-type'] ?? ''
      const isNotModified = response.status() === 304
      const hasWrongType = !isNotModified
        && !contentType.includes('javascript')
        && !contentType.includes('ecmascript')
      if (response.status() >= 400 || hasWrongType) {
        scriptContentErrors.push(`${response.status()} ${contentType} ${response.url()}`)
      }
    }
  })
  page.on('requestfailed', request => {
    failedRequests.push({
      url: request.url(),
      type: request.resourceType(),
      error: request.failure()?.errorText ?? '',
    })
  })

  await page.goto(`${WEB_BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await acceptAgreement(page)
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card')]
    .some(card => card.querySelector('.shelf-card-name')?.textContent?.trim() === name), { timeout: 30000 }, probe.name)

  const opened = await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    const info = card?.querySelector('.shelf-card-info')
    if (!info) return false
    info.click()
    return true
  }, probe.name)
  await page.waitForSelector('.book-manage-sheet', { timeout: 10000 })
  ok('能从书架打开探针书管理弹窗', opened)

  await page.evaluate(() => {
    window.__verifyOfflineDb = () => new Promise((resolve, reject) => {
      const request = indexedDB.open('legado_offline_db', 2)
      request.onupgradeneeded = () => {
        const db = request.result
        const created = !db.objectStoreNames.contains('chapters')
        const store = created
          ? db.createObjectStore('chapters', { keyPath: 'key' })
          : request.transaction.objectStore('chapters')
        if (created) {
          store.createIndex('by_book', ['sourceId', 'bookUrl'], { unique: false })
          store.createIndex('by_cached_at', 'cachedAt', { unique: false })
        }
        if (!store.indexNames.contains('by_book_totals')) {
          store.createIndex('by_book_totals', ['sourceId', 'bookUrl', 'byteSize', 'cachedAt'], { unique: false })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('IndexedDB 升级被占用，无法播种探针正文'))
    })
  })

  const seeded = await page.evaluate(async ({ sourceId, bookUrl, chapterUrl }) => {
    const db = await window.__verifyOfflineDb()
    const content = '浏览器离线正文'
    const record = {
      key: `${sourceId}::${bookUrl}::${chapterUrl}`,
      sourceId,
      bookUrl,
      chapterUrl,
      title: '第1章 移架探针1',
      content,
      cachedAt: Date.now(),
      byteSize: new Blob([content]).size,
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction('chapters', 'readwrite')
      tx.objectStore('chapters').put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    const count = await new Promise((resolve, reject) => {
      const tx = db.transaction('chapters', 'readonly')
      const req = tx.objectStore('chapters').index('by_book').count(IDBKeyRange.only([sourceId, bookUrl]))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return count
  }, { sourceId: probe.sourceId, bookUrl: probe.bookUrl, chapterUrl: firstChapter.url })
  ok('删除前浏览器 IndexedDB 确有正文', seeded === 1, `${seeded} 章`)

  await page.evaluate(() => { window.confirm = () => true })
  const clicked = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.book-manage-sheet .manage-action-row.danger')]
      .find(node => node.textContent?.includes('移出书架'))
    if (!row) return false
    row.click()
    return true
  })
  ok('通过真实“移出书架”入口触发删除', clicked)

  let removalTimedOut = false
  try {
    await page.waitForFunction(name => ![...document.querySelectorAll('.shelf-card')]
      .some(card => card.querySelector('.shelf-card-name')?.textContent?.trim() === name), { timeout: 15000 }, probe.name)
  } catch {
    removalTimedOut = true
  }
  if (removalTimedOut) {
    const ui = await page.evaluate(name => ({
      shelfStillShows: [...document.querySelectorAll('.shelf-card-name')].some(node => node.textContent?.trim() === name),
      manageSheetOpen: !!document.querySelector('.book-manage-sheet'),
      toasts: [...document.querySelectorAll('[role="status"], .toast, [class*="toast"]')]
        .map(node => node.textContent?.trim()).filter(Boolean).slice(0, 6),
      bodyText: document.body.innerText.slice(0, 1200),
    }), probe.name)
    console.log(`  DEBUG 删除等待超时  — ${JSON.stringify(ui)}`)
  }
  ok('真实移出入口后书架卡消失', !removalTimedOut)
  await sleep(500)

  const shelf = await requestJson('GET', '/api/bookshelf')
  const stillOnShelf = Array.isArray(shelf.json)
    && shelf.json.some(item => item.sourceId === probe.sourceId && item.bookUrl === probe.bookUrl)
  ok('服务端书架记录已删除', !stillOnShelf)

  const offlineAfter = await page.evaluate(async ({ sourceId, bookUrl }) => {
    const db = await window.__verifyOfflineDb()
    const count = await new Promise((resolve, reject) => {
      const tx = db.transaction('chapters', 'readonly')
      const req = tx.objectStore('chapters').index('by_book').count(IDBKeyRange.only([sourceId, bookUrl]))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return {
      count,
      logo: [...document.querySelectorAll('img[src="/brand-logo-96.png"]')]
        .map(image => ({ complete: image.complete, naturalWidth: image.naturalWidth })),
    }
  }, { sourceId: probe.sourceId, bookUrl: probe.bookUrl })
  ok('浏览器 IndexedDB 正文同步清空', offlineAfter.count === 0, `${offlineAfter.count} 章`)
  ok('品牌图真实加载完成',
    offlineAfter.logo.length > 0 && offlineAfter.logo.every(image => image.complete && image.naturalWidth > 0),
    JSON.stringify(offlineAfter.logo))

  const chaptersAfter = await requestJson('POST', '/api/books/chapters', {
    sourceId: probe.sourceId,
    bookUrl: probe.bookUrl,
  })
  ok('删除后目录入口不再成功', chaptersAfter.status >= 400 || chaptersAfter.text.trim() === '' || chaptersAfter.text.trim() === '[]',
    `${chaptersAfter.status} · ${chaptersAfter.text.slice(0, 120)}`)

  const contentAfter = await requestJson('POST', '/api/books/content', {
    sourceId: probe.sourceId,
    bookUrl: probe.bookUrl,
    chapterUrl: firstChapter.url,
  })
  ok('删除后正文入口不再伪装成功', contentAfter.status >= 400,
    `${contentAfter.status} · ${contentAfter.text.slice(0, 120)}`)

  const progressAfter = await requestJson(
    'GET',
    `/api/reading-progress?sourceId=${encodeURIComponent(probe.sourceId)}&bookUrl=${encodeURIComponent(probe.bookUrl)}`,
  )
  ok('删除后阅读进度不会复活',
    progressAfter.status === 204 || progressAfter.status === 404 || !progressAfter.text.trim() || progressAfter.json == null,
    `${progressAfter.status} · ${progressAfter.text.slice(0, 120)}`)

  // 同一 URL 并发加载时，浏览器可能取消重复的图片请求，只要该 URL 同时有成功响应且图片已解码，
  // 就不算资源故障；脚本、接口失败和其它请求失败仍然一律判红。
  const realRequestFailures = failedRequests.filter(item => !(
    item.error === 'net::ERR_ABORTED' && item.type === 'image' && successfulResponses.has(item.url)
  ))
  ok('全程没有页面或资源异常',
    errors.length === 0
      && httpErrors.length === 0
      && scriptContentErrors.length === 0
      && realRequestFailures.length === 0,
    [
      ...scriptContentErrors,
      ...httpErrors,
      ...realRequestFailures.map(item => `requestfailed ${item.type} ${item.url}: ${item.error}`),
      ...errors,
    ].slice(0, 5).join(' / '))
  await page.screenshot({ path: path.join(SHOTS, `shelf-remove-offline-${STAMP}.png`) })
} finally {
  await browser?.close()
  await removeProbe(probe)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败  ·  截图 out/shots/shelf-remove-offline-${STAMP}.png`)
if (fail > 0) process.exitCode = 1
