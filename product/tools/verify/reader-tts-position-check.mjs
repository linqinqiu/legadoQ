import path from 'node:path'
import { createRequire } from 'node:module'
import { BASE, launchOptions, requireService, acceptAgreement } from './env.mjs'

const puppeteer = createRequire(path.join(import.meta.dirname, '../../web/package.json'))('puppeteer-core')
const SETTINGS_KEY = 'legado-reader-settings-v2'
const STAMP = Date.now().toString(36)
const BOOK_NAME = `朗读定位探针-${STAMP}`

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

const probeText = () => [
  `第1章 上一章\n\n${Array.from({ length: 36 }, (_, index) =>
    `ONE-${String(index).padStart(2, '0')} 这是前置章节的一句较长正文，用来让分页产生多个屏幕。`).join('\n\n')}`,
  `第2章 当前章\n\n${Array.from({ length: 36 }, (_, index) =>
    `TWO-${String(index).padStart(2, '0')} 这是当前章节的一句较长正文，用来确认朗读从本章起读。`).join('\n\n')}`,
].join('\n\n') + '\n'

const importProbe = async () => {
  const form = new FormData()
  form.append('file', new Blob([probeText()], { type: 'text/plain; charset=utf-8' }), `${BOOK_NAME}.txt`)
  const response = await fetch(`${BASE}/api/bookshelf/import-local?tocRule=builtin`, { method: 'POST', body: form })
  const body = await response.json().catch(() => null)
  return { status: response.status, entry: body?.results?.[0] }
}

await requireService('reader-tts-position-check')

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
    '导入两章探针书',
    imported.status === 200 && entry?.success === true && entry?.totalChapters === 2 && Boolean(bookUrl),
    `${imported.status} · ${entry?.totalChapters ?? 0} 章`,
  )
  if (!entry?.success || !bookUrl) throw new Error('探针书导入失败，无法继续')

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  debugPage = page
  await page.evaluateOnNewDocument(() => {
    const calls = []
    const engine = {
      speak: (text, settings, onEnd) => {
        calls.push({ kind: 'speak', text })
        engine.onEnd = onEnd
      },
      pause: () => calls.push({ kind: 'pause' }),
      resume: () => calls.push({ kind: 'resume' }),
      stop: () => calls.push({ kind: 'stop' }),
      prefetch: () => {},
    }
    window.__ttsCalls = calls
    window.__ttsEngineFactoryForTest = () => engine
  })
  await page.setViewport({ width: 1280, height: 860 })
  page.setDefaultNavigationTimeout(90000)
  page.on('pageerror', error => pageErrors.push(String(error.message)))

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await acceptAgreement(page)
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      theme: 'light',
      pageMode: 'paginate',
      pageAnim: 'none',
      scriptMode: 'off',
    }))
  }, SETTINGS_KEY)
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    name => [...document.querySelectorAll('.shelf-card-name')].some(node => node.textContent?.trim() === name),
    { timeout: 60000 },
    entry.name,
  )
  stage = '打开探针书'
  await page.evaluate(() => document.querySelector('.shelf-resume .primary-button')?.click())
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await page.waitForFunction(() => document.body.innerText.includes('ONE-00'), { timeout: 30000 })

  stage = '切到第 2 章'
  await page.keyboard.press('d')
  await page.waitForSelector('.reader-chapter-item', { timeout: 15000 })
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[1]?.click())
  await page.waitForFunction(() => document.body.innerText.includes('TWO-00'), { timeout: 30000 })
  await delay(800)

  stage = '向前接回第 1 章，形成 head'
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => {
    const sections = [...document.querySelectorAll('.reader-paginated-column-body .reader-page-chapter')]
    return sections.length >= 2
      && sections[0]?.getAttribute('data-chapter-index') === '0'
      && sections[1]?.getAttribute('data-chapter-index') === '1'
  }, { timeout: 30000 })
  await delay(1000)
  stage = '翻到只露出上一章的分页'
  const inspectPagination = () => page.evaluate(() => {
    const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    const chapters = [...document.querySelectorAll('.reader-paginated-column-body .reader-page-chapter')]
    const first = chapters[0]
    const current = chapters.find(node => node.getAttribute('data-chapter-index') === '1')
    const headParagraphs = first && viewport
      ? [...first.querySelectorAll('[data-paragraph-index]')].map(node => ({
          index: Number(node.getAttribute('data-paragraph-index') ?? 0),
          rect: node.getBoundingClientRect(),
        }))
      : []
    const fullyVisible = headParagraphs.find(({ rect }) =>
      rect.top >= viewport.top - 2 && rect.bottom <= viewport.bottom + 2
      && rect.left >= viewport.left - 2 && rect.right <= viewport.right + 2)
    const intersecting = headParagraphs.find(({ rect }) =>
      Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top) > 2
      && Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left) > 2)
    const visibleParagraph = current && viewport
      ? [...current.querySelectorAll('[data-paragraph-index]')].find(node => {
          const rect = node.getBoundingClientRect()
          return rect.bottom > viewport.top + 2 && rect.top < viewport.bottom - 2
            && rect.right > viewport.left + 2 && rect.left < viewport.right - 2
        })
      : null
    return {
      order: chapters.map(node => node.getAttribute('data-chapter-index')),
      firstHead: first?.querySelector('h1')?.textContent?.trim() ?? '',
      currentVisible: Boolean(visibleParagraph),
      oldHeadIndex: fullyVisible?.index ?? intersecting?.index ?? 0,
    }
  })
  let before = await inspectPagination()
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (
      before.order[0] === '0'
      && before.order[1] === '1'
      && before.currentVisible === false
      && before.oldHeadIndex > 2
    ) break
    await page.keyboard.press('ArrowLeft')
    await delay(350)
    before = await inspectPagination()
  }
  check(
    '分页窗口已把上一章放在当前章前面',
    before.order[0] === '0' && before.order[1] === '1' && before.currentVisible === false
      && before.oldHeadIndex > 2,
    JSON.stringify(before),
  )

  const locate = await page.evaluate(() => {
    const viewport = document.querySelector('.reader-paginated-viewport')
    if (!viewport) return { error: 'missing viewport' }
    const viewportRect = viewport.getBoundingClientRect()
    const selector = '.reader-paginated-column-body .reader-page-chapter[data-chapter-index="1"]'
    const matches = [...viewport.querySelectorAll(selector)]
    const chapter = matches[0]
    const paragraph = index => chapter?.querySelector(`[data-paragraph-index="${index}"]`)
    const describe = node => {
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return {
        text: node.textContent?.trim().slice(0, 40) ?? '',
        rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
        clientRects: [...node.getClientRects()].map(value => ({
          top: value.top,
          bottom: value.bottom,
          left: value.left,
          right: value.right,
        })),
      }
    }
    return {
      viewport: {
        top: viewportRect.top,
        bottom: viewportRect.bottom,
        left: viewportRect.left,
        right: viewportRect.right,
      },
      matchCount: matches.length,
      parentClasses: matches.map(node => node.parentElement?.className ?? ''),
      chapter: describe(chapter),
      paragraph0: describe(paragraph(0)),
      paragraph18: describe(paragraph(18)),
      trackTransform: getComputedStyle(chapter?.closest('.reader-paginated-track') ?? viewport).transform,
    }
  })

  stage = '从 head 页开始朗读'
  await page.evaluate(() => document.querySelector('button[aria-label="朗读本章"]')?.click())
  await delay(800)
  const spoken = await page.evaluate(() => (window.__ttsCalls ?? [])
    .filter(call => call.kind === 'speak')
    .map(call => String(call.text)))
  const firstSpoken = spoken[0] ?? ''
  check(
    '朗读不从 head 章的段号起跳',
    spoken.length > 0 && !firstSpoken.includes(`TWO-${String(before.oldHeadIndex).padStart(2, '0')}`),
    `${firstSpoken.slice(0, 120)} · ${JSON.stringify(locate)}`,
  )
  check(
    '当前章不可见时回到本章开头',
    firstSpoken.includes('第2章 当前章') || firstSpoken.includes('TWO-00'),
    firstSpoken.slice(0, 120),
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
