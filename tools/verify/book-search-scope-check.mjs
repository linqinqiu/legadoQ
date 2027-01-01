import path from 'node:path'
import { createRequire } from 'node:module'
import { BASE, launchOptions, requireService, acceptAgreement } from './env.mjs'

const puppeteer = createRequire(path.join(import.meta.dirname, '../../web/package.json'))('puppeteer-core')
const SCOPE_KEY = 'legado.reader.bookSearchScope'
const QUERY = '跨章检索锚点'
const STAMP = Date.now().toString(36)
const BOOK_NAME = `搜书范围探针-${STAMP}`

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const probeText = () => {
  const body = marker => Array.from({ length: 8 }, (_, index) =>
    `${marker}-${index + 1}。跨章检索锚点${index === 0 ? '甲' : '乙'}，这是用于验证检索范围筛选的正文。`)
    .join('\n\n')
  return `第1章 起点\n\n${body('BEGIN-BODY-ONE')}\n\n第2章 中段\n\n${body('BEGIN-BODY-TWO')}\n\n第3章 终点\n\n${body('BEGIN-BODY-THREE')}\n`
}

const importProbe = async () => {
  const form = new FormData()
  form.append('file', new Blob([probeText()], { type: 'text/plain; charset=utf-8' }), `${BOOK_NAME}.txt`)
  const response = await fetch(`${BASE}/api/bookshelf/import-local?tocRule=builtin`, { method: 'POST', body: form })
  const body = await response.json().catch(() => null)
  return { status: response.status, entry: body?.results?.[0] }
}

const fetchHits = async (sourceId, bookUrl) => {
  const response = await fetch(
    `${BASE}/api/book-search?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}&q=${encodeURIComponent(QUERY)}`,
  )
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`/api/book-search HTTP ${response.status}${body ? ` · ${body.slice(0, 220)}` : ''}`)
  }
  return response.json()
}

const waitForCachedHits = async (sourceId, bookUrl) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const hits = await fetchHits(sourceId, bookUrl)
    if (new Set(hits.map(hit => hit.chapterIndex)).size >= 3) return hits
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  return []
}

await requireService('book-search-scope-check')

let bookUrl = ''
let sourceId = 'loc_book'
let browser
let debugPage
let stage = '准备'
const pageErrors = []

try {
  const imported = await importProbe()
  const entry = imported.entry
  bookUrl = entry?.bookUrl ?? ''
  sourceId = entry?.sourceId ?? sourceId
  check(
    '导入三章探针书',
    imported.status === 200 && entry?.success === true && entry?.totalChapters === 3 && Boolean(bookUrl),
    `${imported.status} · ${entry?.name ?? ''} · ${entry?.totalChapters ?? 0} 章`,
  )
  if (!entry?.success || !bookUrl) throw new Error('探针书导入失败，无法继续')

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  debugPage = page
  await page.setViewport({ width: 1280, height: 860 })
  page.setDefaultNavigationTimeout(90000)
  page.on('pageerror', error => pageErrors.push(String(error.message)))
  const searchRequests = []
  page.on('request', request => {
    if (request.url().includes('/api/book-search')) searchRequests.push(request.url())
  })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await acceptAgreement(page)
  await page.evaluate(key => localStorage.removeItem(key), SCOPE_KEY)
  stage = '等待书架探针卡'
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    name => [...document.querySelectorAll('.shelf-card-name')].some(node => node.textContent?.trim() === name),
    { timeout: 60000 },
    entry.name,
  )
  stage = '打开探针书'
  await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, entry.name)
  await page.waitForSelector('.reading-content, .reader-paginated-column-body', { timeout: 60000 })
  stage = '等待首章正文'
  await page.waitForFunction(() => document.body.innerText.includes('BEGIN-BODY-ONE'), { timeout: 30000 })

  const openChapter = async (index, marker) => {
    stage = `打开第 ${index + 1} 章`
    await page.keyboard.press('d')
    await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
    await page.evaluate(position => document.querySelectorAll('.reader-chapter-item')[position]?.click(), index)
    await page.waitForFunction(() => !document.querySelector('.reader-drawer-left.open'), { timeout: 15000 })
    await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 30000 }, marker)
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  await openChapter(1, 'BEGIN-BODY-TWO')
  await openChapter(2, 'BEGIN-BODY-THREE')

  const cachedHits = await waitForCachedHits(sourceId, bookUrl)
  const cachedChapters = new Set(cachedHits.map(hit => hit.chapterIndex))
  const currentChapterIndex = 2
  const currentChapterHitCount = cachedHits.filter(hit => hit.chapterIndex === currentChapterIndex).length
  check('后端已缓存三章命中', cachedHits.length >= 6 && cachedChapters.size === 3,
    `${cachedHits.length} 处 · ${cachedChapters.size} 章`)
  check('当前章存在可验证命中', currentChapterHitCount > 0,
    `第 ${currentChapterIndex + 1} 章 ${currentChapterHitCount} 处`)

  const openSearch = async () => {
    await page.waitForSelector('.md3-topbar-search', { timeout: 15000 })
    await page.evaluate(() => document.querySelector('.md3-topbar-search')?.click())
    await page.waitForSelector('.reader-book-search', { timeout: 15000 })
  }

  await openSearch()
  stage = '等待首次检索结果'
  const requestsBeforeQuery = searchRequests.length
  await page.type('.reader-book-search-input input', QUERY, { delay: 10 })
  await page.waitForFunction(expected => document.querySelectorAll('.reader-book-search-item').length === expected,
    { timeout: 20000 }, cachedHits.length)
  const allState = await page.evaluate(() => ({
    count: document.querySelectorAll('.reader-book-search-item').length,
    chapters: [...document.querySelectorAll('.reader-book-search-chapter')].map(node => node.textContent?.trim() ?? ''),
    active: [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.getAttribute('aria-pressed') === 'true')?.textContent?.trim() ?? '',
  }))
  check('首次打开默认全书并列出多章命中',
    allState.active === '全书' && allState.count === cachedHits.length
      && new Set(allState.chapters.map(label => label.match(/第\s*(?:\d+)\s*章/)?.[0]).filter(Boolean)).size === 3,
    `${allState.count} 处 · 默认「${allState.active}」`)

  const requestsAfterQuery = searchRequests.length
  await page.evaluate(() => {
    [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.textContent?.trim() === '当前章')?.click()
  })
  await page.waitForFunction(
    expected => document.querySelectorAll('.reader-book-search-item').length === expected,
    { timeout: 5000 },
    currentChapterHitCount,
  )
  await new Promise(resolve => setTimeout(resolve, 450))
  const chapterState = await page.evaluate((key) => ({
    count: document.querySelectorAll('.reader-book-search-item').length,
    chapters: [...document.querySelectorAll('.reader-book-search-chapter')].map(node => node.textContent?.trim() ?? ''),
    active: [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.getAttribute('aria-pressed') === 'true')?.textContent?.trim() ?? '',
    stored: localStorage.getItem(key),
  }), SCOPE_KEY)
  check('切到当前章沿用关键词即时重筛',
    chapterState.active === '当前章' && chapterState.count === currentChapterHitCount
      && new Set(chapterState.chapters.map(label => label.match(/第\s*\d+\s*章/)?.[0]).filter(Boolean)).size === 1,
    `${allState.count} → ${chapterState.count} 处 · ${chapterState.chapters[0]?.slice(0, 16)}`)
  check('切换范围不重新请求后端', searchRequests.length === requestsAfterQuery,
    `${requestsAfterQuery} → ${searchRequests.length} 次`)
  check('范围选择写入本地记忆', chapterState.stored === 'chapter', `stored=${chapterState.stored}`)

  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.reader-book-search'), { timeout: 10000 })
  await openSearch()
  const remembered = await page.evaluate(() => [...document.querySelectorAll('.reader-book-search-scope')]
    .find(node => node.getAttribute('aria-pressed') === 'true')?.textContent?.trim() ?? '')
  check('关闭重开后仍记住当前章', remembered === '当前章', `当前「${remembered}」`)

  await page.type('.reader-book-search-input input', QUERY, { delay: 10 })
  await page.waitForFunction(
    expected => document.querySelectorAll('.reader-book-search-item').length === expected,
    { timeout: 20000 },
    currentChapterHitCount,
  )
  const requestsBeforeAll = searchRequests.length
  await page.evaluate(() => {
    [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.textContent?.trim() === '全书')?.click()
  })
  await page.waitForFunction(expected => document.querySelectorAll('.reader-book-search-item').length === expected,
    { timeout: 5000 }, cachedHits.length)
  check('切回全书恢复多章结果且不重查', searchRequests.length === requestsBeforeAll,
    `${requestsBeforeAll} → ${searchRequests.length} 次`)

  await page.evaluate(() => document.querySelector('.reader-book-search-main')?.click())
  await page.waitForFunction(() => !document.querySelector('.reader-book-search'), { timeout: 15000 })
  await page.waitForFunction(() => !!document.querySelector('.reader-search-hit'), { timeout: 20000 })
  const highlighted = await page.evaluate(() => document.querySelector('.reader-search-hit')?.textContent ?? '')
  check('点击命中后关闭弹窗并高亮正文', highlighted.includes(QUERY), `高亮「${highlighted}」`)
  check('浏览器无未捕获异常', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 220))
} catch (error) {
  let context = ''
  if (debugPage) {
    context = await debugPage.evaluate(() => ({
      url: location.href,
      text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 240),
    })).then(value => `${value.url} · ${value.text}`).catch(() => '')
  }
  const errors = pageErrors.length ? ` · pageerror: ${pageErrors.join(' | ').slice(0, 180)}` : ''
  check('门禁执行完成', false, `${stage}：${error instanceof Error ? error.message : String(error)}${context ? ` · ${context}` : ''}${errors}`)
} finally {
  if (browser) {
    try {
      const pages = await browser.pages()
      for (const page of pages) await page.evaluate(key => localStorage.removeItem(key), SCOPE_KEY).catch(() => {})
    } catch {
      // 浏览器可能已因启动失败关闭
    }
    await browser.close().catch(() => {})
  }
  if (bookUrl) {
    await fetch(`${BASE}/api/bookshelf?sourceId=${encodeURIComponent(sourceId)}&bookUrl=${encodeURIComponent(bookUrl)}`, {
      method: 'DELETE',
    }).catch(() => {})
    const bookshelf = await fetch(`${BASE}/api/bookshelf`).then(response => response.json()).catch(() => [])
    check('清理探针书', !bookshelf.some(book => book.bookUrl === bookUrl))
  }
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exitCode = failures === 0 ? 0 : 1
