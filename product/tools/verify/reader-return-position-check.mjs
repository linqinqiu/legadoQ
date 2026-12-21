import path from 'node:path'
import { createRequire } from 'node:module'
import { BASE, launchOptions, requireService, acceptAgreement } from './env.mjs'

const puppeteer = createRequire(path.join(import.meta.dirname, '../../web/package.json'))('puppeteer-core')
const SETTINGS_KEY = 'legado-reader-settings-v2'
const STAMP = Date.now().toString(36)
const BOOK_NAME = `返回原处探针-${STAMP}`
const CROSS_QUERY = 'CROSS-RETURN-TARGET'
const SAME_QUERY = 'SAME-RETURN-TARGET'

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

const probeText = () => {
  const chapter = (ordinal, marker, extra = () => '') => Array.from({ length: 30 }, (_, index) =>
    `${marker}-P${String(index).padStart(2, '0')}。这是用于验证返回原阅读位置的长段落，` +
    '窗口变化后仍应回到同一段附近，而不是只回到同一章。' +
    extra(index),
  ).join('\n\n')
  return [
    `第1章 起点\n\n${chapter(1, 'ONE', index => index === 18 ? `${SAME_QUERY}。` : '')}`,
    `第2章 中段\n\n${chapter(2, 'TWO')}`,
    `第3章 终点\n\n${chapter(3, 'THREE', index => index === 12 ? `${CROSS_QUERY}。` : '')}`,
  ].join('\n\n') + '\n'
}

const importProbe = async () => {
  const form = new FormData()
  form.append('file', new Blob([probeText()], { type: 'text/plain; charset=utf-8' }), `${BOOK_NAME}.txt`)
  const response = await fetch(`${BASE}/api/bookshelf/import-local?tocRule=builtin`, { method: 'POST', body: form })
  const body = await response.json().catch(() => null)
  return { status: response.status, entry: body?.results?.[0] }
}

const fetchHits = async (sourceId, bookUrl, query) => {
  const response = await fetch(
    `${BASE}/api/book-search?sourceId=${encodeURIComponent(sourceId)}` +
    `&bookUrl=${encodeURIComponent(bookUrl)}&q=${encodeURIComponent(query)}`,
  )
  if (!response.ok) throw new Error(`/api/book-search HTTP ${response.status}`)
  return response.json()
}

const waitForHits = async (sourceId, bookUrl, query) => {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const hits = await fetchHits(sourceId, bookUrl, query)
    if (hits.length === 1) return hits
    await delay(300)
  }
  return []
}

await requireService('reader-return-position-check')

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

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await acceptAgreement(page)
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      theme: 'light',
      pageMode: 'scroll',
      pageAnim: 'none',
      scriptMode: 'off',
    }))
  }, SETTINGS_KEY)
  stage = '等待书架探针卡'
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    name => [...document.querySelectorAll('.shelf-card-name')].some(node => node.textContent?.trim() === name),
    { timeout: 60000 },
    entry.name,
  )
  stage = '打开探针书'
  await page.evaluate((name) => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, entry.name)
  await page.waitForSelector('.reading-content', { timeout: 60000 })
  await page.waitForFunction(() => document.body.innerText.includes('ONE-P00'), { timeout: 30000 })

  const openChapter = async (index, marker) => {
    stage = `通过目录预热第 ${index + 1} 章`
    await page.keyboard.press('d')
    await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
    await page.evaluate(position => document.querySelectorAll('.reader-chapter-item')[position]?.click(), index)
    await page.waitForFunction(text => document.body.innerText.includes(text), { timeout: 30000 }, marker)
    await delay(900)
  }

  await openChapter(1, 'TWO-P00')
  await openChapter(2, 'THREE-P00')
  await openChapter(0, 'ONE-P00')
  const dismissButton = await page.$('[data-testid="reader-return-position-dismiss"]')
  if (dismissButton) {
    await dismissButton.click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="reader-return-position"]'), { timeout: 5000 })
  }

  const crossHits = await waitForHits(sourceId, bookUrl, CROSS_QUERY)
  const sameHits = await waitForHits(sourceId, bookUrl, SAME_QUERY)
  check(
    '三章正文可被本书搜索命中',
    crossHits.length === 1 && crossHits[0].chapterIndex === 2
      && sameHits.length === 1 && sameHits[0].chapterIndex === 0,
    `跨章 ${crossHits.length} 处 · 同章 ${sameHits.length} 处`,
  )

  const alignParagraph = async (chapterIndex, paragraphIndex) => {
    stage = `滚动到第 ${chapterIndex + 1} 章第 ${paragraphIndex} 段`
    const moved = await page.evaluate(({ chapterIndex, paragraphIndex }) => {
      const root = document.querySelector('.reader-main')
      const el = document.querySelector(
        `.reading-content section[data-chapter-index="${chapterIndex}"] [data-paragraph-index="${paragraphIndex}"]`,
      )
      if (!root || !el) return false
      root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top - 8
      return true
    }, { chapterIndex, paragraphIndex })
    if (!moved) throw new Error('找不到待对齐的正文段落')
    await delay(650)
    return paragraphPlacement(chapterIndex, paragraphIndex)
  }

  const paragraphPlacement = async (chapterIndex, paragraphIndex) => page.evaluate(({ chapterIndex, paragraphIndex }) => {
    const root = document.querySelector('.reader-main')
    const el = document.querySelector(
      `.reading-content section[data-chapter-index="${chapterIndex}"] [data-paragraph-index="${paragraphIndex}"]`,
    )
    if (!root || !el) return null
    const rootRect = root.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    return {
      top: Math.round(rect.top - rootRect.top),
      bottom: Math.round(rect.bottom - rootRect.top),
      height: Math.round(rect.height),
      visible: rect.bottom > rootRect.top + 4 && rect.top < rootRect.bottom - 4,
      text: el.textContent?.slice(0, 80) ?? '',
    }
  }, { chapterIndex, paragraphIndex })

  const openSearch = async (query) => {
    stage = '打开本书搜索'
    await page.evaluate(() => document.querySelector('.md3-topbar-search')?.click())
    await page.waitForSelector('.reader-book-search', { timeout: 15000 })
    await page.evaluate(() => {
      [...document.querySelectorAll('.reader-book-search-scope')]
        .find(node => node.textContent?.trim() === '全书')?.click()
    })
    await page.type('.reader-book-search-input input', query, { delay: 8 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reader-book-search-item').length === 1,
      { timeout: 20000 },
    )
  }

  stage = '验证跨章搜索跳转'
  const crossSourceTitle = await (async () => {
    const before = await alignParagraph(0, 10)
    check('跨章测试起点位于第一章第 10 段', Boolean(before?.visible) && before.text.includes('ONE-P10'),
      `${before?.top ?? '?'}px · ${before?.text.slice(0, 20) ?? ''}`)
    await openSearch(CROSS_QUERY)
    await page.evaluate(() => document.querySelector('.reader-book-search-main')?.click())
    await page.waitForFunction(() => !document.querySelector('.reader-book-search'), { timeout: 15000 })
    await page.waitForFunction((query) => {
      const target = document.querySelector(
        '.reading-content section[data-chapter-index="2"] [data-paragraph-index="12"]',
      )
      return target?.textContent?.includes(query)
        && Boolean(document.querySelector('.reader-search-hit'))
    }, { timeout: 30000 }, CROSS_QUERY)
    await delay(500)
    const jumped = await paragraphPlacement(2, 12)
    const pill = await page.$eval('[data-testid="reader-return-position"]', node => ({
      text: node.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      label: node.querySelector('.reader-return-position-main')?.getAttribute('aria-label') ?? '',
    })).catch(() => null)
    check('跨章搜索命中仍精确跳到第三段正文', Boolean(jumped?.visible) && jumped.text.includes('THREE-P12'),
      `${jumped?.top ?? '?'}px · ${jumped?.text.slice(0, 24) ?? ''}`)
    check('跨章跳转后出现可访问的返回原处入口',
      Boolean(pill) && pill.label === '返回跳转前的阅读位置' && pill.text.includes('返回原处')
        && pill.text.includes('第1章'),
      pill?.text ?? '未出现')
    return before
  })()

  await page.click('.reader-return-position-main')
  await page.waitForFunction(() => {
    const target = document.querySelector(
      '.reading-content section[data-chapter-index="0"] [data-paragraph-index="10"]',
    )
    const root = document.querySelector('.reader-main')
    if (!target || !root) return false
    const rect = target.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    return rect.bottom > rootRect.top + 4 && rect.top < rootRect.bottom - 4
      && !document.querySelector('[data-testid="reader-return-position"]')
  }, { timeout: 30000 })
  await delay(350)
  const crossRestored = await paragraphPlacement(0, 10)
  check(
    '点击返回后恢复原章节、原段落与原视口位置',
    Boolean(crossRestored?.visible) && crossRestored.text.includes('ONE-P10')
      && Math.abs(crossRestored.top - crossSourceTitle.top) <= 24,
    `${crossSourceTitle.top}px → ${crossRestored?.top ?? '?'}px`,
  )
  check('返回成功后胶囊自动消失', !(await page.$('[data-testid="reader-return-position"]')))

  stage = '验证同章搜索跳转'
  const sameSource = await alignParagraph(0, 4)
  await openSearch(SAME_QUERY)
  await page.evaluate(() => document.querySelector('.reader-book-search-main')?.click())
  await page.waitForFunction((query) => {
    const target = document.querySelector(
      '.reading-content section[data-chapter-index="0"] [data-paragraph-index="18"]',
    )
    return target?.textContent?.includes(query)
  }, { timeout: 30000 }, SAME_QUERY)
  await delay(450)
  const sameJumped = await paragraphPlacement(0, 18)
  const sameHitPlacement = await page.evaluate(() => {
    const root = document.querySelector('.reader-main')
    const hit = document.querySelector(
      '.reading-content section[data-chapter-index="0"] [data-paragraph-index="18"] .reader-search-hit',
    )
    if (!root || !hit) return null
    const rootRect = root.getBoundingClientRect()
    const rect = hit.getBoundingClientRect()
    return {
      top: Math.round(rect.top - rootRect.top),
      visible: rect.bottom > rootRect.top + 4 && rect.top < rootRect.bottom - 4,
      text: hit.textContent ?? '',
    }
  })
  check('同章搜索跳转离开原段后提供返回入口',
    Boolean(sameHitPlacement?.visible) && sameHitPlacement.text === SAME_QUERY
      && Boolean(await page.$('[data-testid="reader-return-position"]')),
    `高亮 ${sameHitPlacement?.top ?? '?'}px · 段顶 ${sameJumped?.top ?? '?'}px`)
  await page.click('.reader-return-position-main')
  await page.waitForFunction(() => {
    const target = document.querySelector(
      '.reading-content section[data-chapter-index="0"] [data-paragraph-index="4"]',
    )
    const root = document.querySelector('.reader-main')
    if (!target || !root) return false
    const rect = target.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    return rect.bottom > rootRect.top + 4 && rect.top < rootRect.bottom - 4
      && !document.querySelector('[data-testid="reader-return-position"]')
  }, { timeout: 15000 })
  const sameRestored = await paragraphPlacement(0, 4)
  check(
    '同章跳转也能返回原段而非章首',
    Boolean(sameRestored?.visible) && sameRestored.text.includes('ONE-P04')
      && Math.abs(sameRestored.top - sameSource.top) <= 24,
    `${sameSource.top}px → ${sameRestored?.top ?? '?'}px`,
  )

  stage = '验证目录跳转'
  const tocSource = await alignParagraph(0, 6)
  await page.keyboard.press('d')
  await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[1]?.click())
  await page.waitForFunction(() => document.body.innerText.includes('TWO-P00'), { timeout: 30000 })
  await delay(600)
  check('目录换章后提供返回入口', Boolean(await page.$('[data-testid="reader-return-position"]')))
  await page.click('.reader-return-position-main')
  await page.waitForFunction(() => {
    const target = document.querySelector(
      '.reading-content section[data-chapter-index="0"] [data-paragraph-index="6"]',
    )
    const root = document.querySelector('.reader-main')
    if (!target || !root) return false
    const rect = target.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    return rect.bottom > rootRect.top + 4 && rect.top < rootRect.bottom - 4
      && !document.querySelector('[data-testid="reader-return-position"]')
  }, { timeout: 30000 })
  const tocRestored = await paragraphPlacement(0, 6)
  check(
    '目录跳转返回原章节原段',
    Boolean(tocRestored?.visible) && tocRestored.text.includes('ONE-P06')
      && Math.abs(tocRestored.top - tocSource.top) <= 24,
    `${tocSource.top}px → ${tocRestored?.top ?? '?'}px`,
  )

  stage = '验证关闭入口'
  await page.keyboard.press('d')
  await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[2]?.click())
  await page.waitForFunction(() => document.body.innerText.includes('THREE-P00'), { timeout: 30000 })
  await page.waitForSelector('[data-testid="reader-return-position-dismiss"]', { timeout: 10000 })
  await page.click('[data-testid="reader-return-position-dismiss"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-return-position"]'), { timeout: 5000 })
  check('关闭返回入口后不残留浮层', !(await page.$('[data-testid="reader-return-position"]')))

  stage = '切换分页模式复验'
  await page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    localStorage.setItem(key, JSON.stringify({
      ...saved,
      pageMode: 'paginate',
      pageAnim: 'none',
      columnMode: 'single',
      scriptMode: 'off',
    }))
  }, SETTINGS_KEY)
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    name => [...document.querySelectorAll('.shelf-card-name')].some(node => node.textContent?.trim() === name),
    { timeout: 60000 },
    entry.name,
  )
  await page.evaluate((name) => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, entry.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await page.keyboard.press('d')
  await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[0]?.click())
  await page.waitForFunction(() => Boolean(document.querySelector(
    '.reader-paginated-pagecount',
  )), { timeout: 30000 })
  await delay(900)

  const turnPage = async () => {
    const before = await page.$eval('.reader-paginated-pagecount', node => node.textContent?.trim() ?? '')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(
      previous => (document.querySelector('.reader-paginated-pagecount')?.textContent?.trim() ?? '') !== previous,
      { timeout: 10000 },
      before,
    )
    await delay(450)
  }
  await turnPage()
  await turnPage()

  const paginateAnchor = async () => page.evaluate(() => {
    const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    if (!viewport) return null
    const paragraphs = [...document.querySelectorAll('.reader-paginated-column-body [data-paragraph-index]')]
    const el = paragraphs.find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.right > viewport.left + 4 && rect.left < viewport.right - 4
        && rect.bottom > viewport.top + 4 && rect.top < viewport.bottom - 4
    })
    if (!el) return null
    const section = el.closest('section[data-chapter-index]')
    return {
      chapterIndex: Number(section?.dataset.chapterIndex ?? -1),
      paragraphIndex: Number(el.dataset.paragraphIndex ?? -1),
      text: el.textContent?.slice(0, 60) ?? '',
      page: document.querySelector('.reader-paginated-pagecount')?.textContent?.trim() ?? '',
    }
  })

  const pageSource = await paginateAnchor()
  check(
    '分页模式已翻到第一章中段的非章首页',
    Boolean(pageSource) && pageSource.chapterIndex === 0 && pageSource.paragraphIndex > 0
      && !pageSource.text.includes('ONE-P00'),
    `${pageSource?.page ?? '?'} · p${pageSource?.paragraphIndex ?? '?'} · ${pageSource?.text.slice(0, 20) ?? ''}`,
  )
  await openSearch(CROSS_QUERY)
  await page.evaluate(() => document.querySelector('.reader-book-search-main')?.click())
  await page.waitForFunction(() => {
    const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    const hit = document.querySelector('.reader-search-hit')?.getBoundingClientRect()
    return Boolean(viewport && hit && hit.right > viewport.left + 2 && hit.left < viewport.right - 2
      && hit.bottom > viewport.top + 2 && hit.top < viewport.bottom - 2)
  }, { timeout: 30000 })
  check('分页模式跨章搜索后显示返回入口', Boolean(await page.$('[data-testid="reader-return-position"]')))
  await page.click('.reader-return-position-main')
  await page.waitForFunction((source) => {
    const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    const target = document.querySelector(
      `.reader-paginated-column-body section[data-chapter-index="${source.chapterIndex}"] ` +
      `[data-paragraph-index="${source.paragraphIndex}"]`,
    )
    if (!viewport || !target) return false
    const rect = target.getBoundingClientRect()
    return rect.right > viewport.left + 4 && rect.left < viewport.right - 4
      && rect.bottom > viewport.top + 4 && rect.top < viewport.bottom - 4
      && !document.querySelector('[data-testid="reader-return-position"]')
  }, { timeout: 30000 }, pageSource)
  const pageRestored = await paginateAnchor()
  check(
    '分页模式返回原章节原页首段',
    Boolean(pageRestored) && pageRestored.chapterIndex === pageSource.chapterIndex
      && pageRestored.paragraphIndex === pageSource.paragraphIndex
      && pageRestored.text === pageSource.text
      && pageRestored.page === pageSource.page,
    `${pageSource.page} p${pageSource.paragraphIndex} → ${pageRestored?.page ?? '?'} p${pageRestored?.paragraphIndex ?? '?'}`,
  )

  stage = '验证窄屏返回入口避让'
  await page.setViewport({ width: 390, height: 844 })
  await page.waitForFunction(() => window.innerWidth === 390 && window.innerHeight === 844, { timeout: 5000 })
  await delay(400)
  await page.keyboard.press('d')
  await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[1]?.click())
  await page.waitForFunction(() => document.body.innerText.includes('TWO-P00'), { timeout: 30000 })
  await page.waitForSelector('[data-testid="reader-return-position"]', { timeout: 10000 })
  const narrowLayout = await page.evaluate(() => {
    const visibleRect = (node) => {
      if (!(node instanceof HTMLElement)) return null
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null
      const rect = node.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return null
      return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
    }
    const intersects = (left, right) => Boolean(
      left && right
      && left.left < right.right && left.right > right.left
      && left.top < right.bottom && left.bottom > right.top,
    )
    const pill = visibleRect(document.querySelector('[data-testid="reader-return-position"]'))
    const bar = visibleRect([
      ...document.querySelectorAll('.md3-bottombar-v5, .md3-bottombar, .mobile-reader-nav'),
    ].find(node => {
      const rect = node.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight
    }))
    const footerParts = [
      ...document.querySelectorAll('.reader-paginated-chapter, .reader-paginated-pagecount'),
    ].map(visibleRect).filter(Boolean)
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      pill,
      bar,
      footerParts,
      overlapBar: intersects(pill, bar),
      overlapFooterParts: footerParts.filter(part => intersects(pill, part)).length,
    }
  })
  check(
    '窄屏返回入口完整落在视口内',
    Boolean(narrowLayout.pill)
      && narrowLayout.pill.left >= 0 && narrowLayout.pill.right <= narrowLayout.viewport.width
      && narrowLayout.pill.top >= 0 && narrowLayout.pill.bottom <= narrowLayout.viewport.height,
    JSON.stringify(narrowLayout.pill),
  )
  check(
    '窄屏返回入口不压住底栏',
    Boolean(narrowLayout.bar) && !narrowLayout.overlapBar,
    JSON.stringify({ pill: narrowLayout.pill, bar: narrowLayout.bar }),
  )
  check(
    '窄屏分页章节名与页码实际位于视口内',
    narrowLayout.footerParts.length === 2
      && narrowLayout.footerParts.every(part => part.left >= 0 && part.right <= narrowLayout.viewport.width
        && part.top >= 0 && part.bottom <= narrowLayout.viewport.height),
    JSON.stringify({ viewport: narrowLayout.viewport, footerParts: narrowLayout.footerParts }),
  )
  check(
    '窄屏分页返回入口不压住章节名与页码',
    narrowLayout.footerParts.length === 2 && narrowLayout.overlapFooterParts === 0,
    JSON.stringify({ pill: narrowLayout.pill, footerParts: narrowLayout.footerParts }),
  )
  check('浏览器无未捕获异常', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 240))
} catch (error) {
  let context = ''
  if (debugPage) {
    context = await debugPage.evaluate(() => ({
      url: location.href,
      text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 260),
    })).then(value => `${value.url} · ${value.text}`).catch(() => '')
  }
  const errors = pageErrors.length ? ` · pageerror: ${pageErrors.join(' | ').slice(0, 200)}` : ''
  check('门禁执行完成', false, `${stage}：${error instanceof Error ? error.message : String(error)}${context ? ` · ${context}` : ''}${errors}`)
} finally {
  await browser?.close().catch(() => {})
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
