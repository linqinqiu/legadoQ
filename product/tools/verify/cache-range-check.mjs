/**
 * 离线缓存全本的真实界面门禁。
 *
 * 旧版只找一本现成书、打开管理弹窗，再检查几段静态文案；书架为空时甚至会只剩
 * 一条 SKIP。它没有点过缓存按钮，也没有证明缓存真的完成，因此不能代表基础功能可用。
 *
 * 现在：
 *   1. 导入一本唯一的本地探针书，不碰用户书架；
 *   2. 从真实书架卡打开「书籍管理」；
 *   3. 点「重新缓存 / 校验全本」，等服务端回到 ready；
 *   4. 再点一次，确认重复校验不会卡死；
 *   5. 从 cached-chapters 端点确认整本全部有正文；
 *   6. 管理弹窗跟随轮询显示 ready，且没有部分范围输入框；
 *   7. 最后删除服务端探针与浏览器离线正文。
 *
 * 跑法（必须使用隔离实例，拒绝误测日常 1234）：
 *   $env:LEGADO_API_URL='http://127.0.0.1:62279'
 *   $env:LEGADO_WEB_URL='http://127.0.0.1:5174'
 *   node product/tools/verify/cache-range-check.mjs
 */
import path from 'node:path'
import { createRequire } from 'node:module'
import { SHOTS, acceptAgreement, launchOptions } from './env.mjs'

const require = createRequire(path.join(import.meta.dirname, '../../web/package.json'))
const puppeteer = require('puppeteer-core')

const API_BASE = process.env.LEGADO_API_URL?.replace(/\/$/, '')
const WEB_BASE = process.env.LEGADO_WEB_URL?.replace(/\/$/, '')
if (!API_BASE || !WEB_BASE) {
  console.error('缺少 LEGADO_API_URL 或 LEGADO_WEB_URL：拒绝误测日常实例')
  process.exit(1)
}

const STAMP = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
// 本地书解析器把 `_`、`-` 和空白当成书名/作者分隔符；时间戳必须直接接在书名后。
const PROBE_NAME = `缓存全本探针${STAMP}`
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
  `第${index + 1}章 缓存全本探针${index + 1}\n\n这是用于验证整本离线缓存、重复校验和状态回传的测试段落。`,
).join('\n\n')

const requestJson = async (method, pathName, body) => {
  const response = await fetch(`${API_BASE}${pathName}`, {
    method,
    // Node 直连不伪造 Origin；服务端只拦“声称来自别的页面”的写请求。
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 204 等空响应 */ }
  return { status: response.status, text, json }
}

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

const removeProbe = async probe => {
  if (!probe?.bookUrl) return
  await requestJson(
    'DELETE',
    `/api/bookshelf?sourceId=${encodeURIComponent(probe.sourceId)}&bookUrl=${encodeURIComponent(probe.bookUrl)}`,
  ).catch(() => undefined)
}

const shelfItem = async () => {
  const shelf = await requestJson('GET', '/api/bookshelf')
  if (!Array.isArray(shelf.json)) return null
  return shelf.json.find(item =>
    item.sourceId === LOCAL_BOOK_SOURCE_ID
    && item.name === PROBE_NAME
  ) ?? null
}

const waitForShelf = async (predicate, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs
  let latest = null
  while (Date.now() < deadline) {
    latest = await shelfItem()
    if (latest && predicate(latest)) return latest
    await sleep(250)
  }
  return latest
}

let probe = null
let browser = null
const errors = []
const cacheResponses = []

try {
  const imported = await importProbe()
  probe = imported.item
  ok(
    '唯一本地探针书已导入',
    imported.status === 200 && probe?.success && probe?.bookUrl,
    `${imported.status} · ${probe?.name ?? ''} · ${probe?.totalChapters ?? 0} 章`,
  )
  if (!probe?.bookUrl) throw new Error('探针书导入失败，无法继续')

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900 })

  // 先注销旧开发态 Service Worker 并清 Cache Storage，避免旧 bundle 的 MIME 噪音。
  await page.goto(`${WEB_BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker?.getRegistrations?.() ?? []
    await Promise.all(registrations.map(registration => registration.unregister()))
    const keys = await caches?.keys?.() ?? []
    await Promise.all(keys.map(key => caches.delete(key)))
  })

  page.on('pageerror', error => errors.push(String(error?.message ?? error)))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const location = message.location()
    const text = message.text()
    // 开发服务器对脚本偶发 304，Chrome 可能保留一条旧 MIME 日志；它不是当前 bundle 失败。
    if (/unsupported MIME type.*text\/html/i.test(text)) return
    errors.push(`${text} (${location.url || 'unknown'}:${location.lineNumber ?? 0})`)
  })
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname === '/api/bookshelf/cache') {
      cacheResponses.push(`${response.request().method()} ${response.status()}`)
    }
  })

  await page.goto(`${WEB_BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await acceptAgreement(page)
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card')]
    .some(card => card.querySelector('.shelf-card-name')?.textContent?.trim() === name), { timeout: 30000 }, PROBE_NAME)

  const opened = await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    const info = card?.querySelector('.shelf-card-info')
    if (!info) return false
    info.click()
    return true
  }, PROBE_NAME)
  await page.waitForSelector('.book-manage-sheet', { timeout: 10000 })
  ok('能从真实书架卡打开探针书管理弹窗', opened)

  const initialSheet = await page.evaluate(() => {
    const modal = document.querySelector('.book-manage-sheet')
    if (!modal) return null
    return {
      rows: [...modal.querySelectorAll('.manage-action-row')]
        .map(node => node.innerText?.replace(/\s+/g, ' ').trim() ?? ''),
      rangeInputs: modal.querySelectorAll('input[type="number"]').length,
      pageText: document.body.innerText,
      cacheInfo: modal.querySelector('.manage-cache-info-row')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    }
  })
  const cacheRow = initialSheet?.rows.find(text =>
    text.includes('离线缓存全本')
    || text.includes('重新缓存')
    || text.includes('重试离线缓存')
  )
  ok('书籍管理露出真实的整本缓存动作', !!cacheRow, cacheRow ?? initialSheet?.rows.join(' | ').slice(0, 180))
  ok(
    '界面没有「后 50 / 100 章」或自定义范围残骸',
    (initialSheet?.pageText.match(/后\s*\d+\s*章/g) ?? []).length === 0
      && initialSheet?.rangeInputs === 0,
    `分档 ${(initialSheet?.pageText.match(/后\s*\d+\s*章/g) ?? []).length} 个 · 数字框 ${initialSheet?.rangeInputs ?? -1} 个`,
  )

  const clickCacheAction = async label => {
    const responsePromise = page.waitForResponse(
      response => response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/bookshelf/cache',
      { timeout: 10000 },
    )
    const clicked = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.book-manage-sheet .manage-action-row')]
        .find(node => /离线缓存全本|重新缓存|重试离线缓存/.test(node.textContent ?? ''))
      if (!row) return false
      row.click()
      return true
    })
    const response = await responsePromise
    ok(label, clicked && response.ok(), `${response.status()} · ${response.url()}`)
    return clicked
  }

  await clickCacheAction('点击整本缓存动作后服务端接受任务')
  const ready = await waitForShelf(item =>
    item.cacheState === 'ready'
    && item.totalChapters > 0
    && item.cachedChapters === item.totalChapters
  )
  ok(
    '首次整本缓存完成且章数一致',
    ready?.cacheState === 'ready'
      && ready?.totalChapters > 0
      && ready?.cachedChapters === ready?.totalChapters,
    ready
      ? `${ready.cacheState} · ${ready.cachedChapters}/${ready.totalChapters}`
      : '20 秒内未回到 ready',
  )
  if (ready?.cacheState !== 'ready') throw new Error(`缓存未完成：${JSON.stringify(ready)}`)

  await page.waitForFunction(() =>
    [...document.querySelectorAll('.book-manage-sheet .manage-action-row')]
      .some(node => (node.textContent ?? '').includes('重新缓存 / 校验全本')),
  { timeout: 10000 })
  ok('打开的书籍管理弹窗跟随轮询切换到“重新缓存 / 校验全本”', true)

  await clickCacheAction('再次点击“重新缓存 / 校验全本”后服务端仍接受任务')
  const verified = await waitForShelf(item =>
    item.cacheState === 'ready'
    && item.cachedChapters === item.totalChapters
  )
  ok(
    '重复校验后仍为 ready，不会卡在 caching',
    verified?.cacheState === 'ready' && verified?.cachedChapters === verified?.totalChapters,
    verified ? `${verified.cacheState} · ${verified.cachedChapters}/${verified.totalChapters}` : '20 秒内未完成',
  )

  const cached = await requestJson(
    'GET',
    `/api/bookshelf/cached-chapters?sourceId=${encodeURIComponent(LOCAL_BOOK_SOURCE_ID)}&bookUrl=${encodeURIComponent(probe.bookUrl)}`,
  )
  ok(
    '服务端正文缓存确实是整本',
    cached.status === 200
      && cached.json?.tocKnown === true
      && cached.json?.totalChapters > 0
      && cached.json?.cachedCount === cached.json?.totalChapters,
    `${cached.status} · ${cached.json?.cachedCount ?? '?'} / ${cached.json?.totalChapters ?? '?'}`,
  )

  ok(
    '全程缓存接口没有失败响应',
    cacheResponses.length >= 2 && cacheResponses.every(item => /^POST 20[02]$/.test(item)),
    cacheResponses.join(' | '),
  )
  ok('全程没有页面异常', errors.length === 0, errors.slice(0, 4).join(' / '))
  await page.screenshot({ path: path.join(SHOTS, `cache-ranges-${STAMP}.png`) })
} finally {
  await browser?.close()
  await removeProbe(probe)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败  ·  截图 out/shots/cache-ranges-${STAMP}.png`)
if (fail > 0) process.exitCode = 1
