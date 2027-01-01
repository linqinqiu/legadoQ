import path from 'node:path'
import { createRequire } from 'node:module'
import { BASE, launchOptions } from './env.mjs'

/**
 * 跨章位置元数据门禁。
 *
 * 分页窗口同时挂 head/current/tail 时，当前实现只保留锚点章一份
 * starts/checksum/identity。页首实际属于前接章、且前接章段数多于锚点章时，
 * 重排会拿锚点章的 starts 去解析前接章段号，越界后跳回前接章第 1 段。
 *
 * 这里用真实 TXT 导入、真实键盘翻页和前接章，再改变浏览器视口触发重排；
 * 不调用测试专用产品入口，也不检查内部状态。
 */
const puppeteer = createRequire(path.join(import.meta.dirname, '../../web/package.json'))('puppeteer-core')
const STAMP = Date.now().toString(36)
const BOOK_NAME = `跨章位置探针-${STAMP}`
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const syntheticBook = () => {
  const chapter = (index, count) => Array.from({ length: count }, (_, part) =>
    `归属第${index + 1}章的第${part + 1}段。${'这里的内容用来区分不同章节里的同段号，跨章时不能拿错位置表。'.repeat(2)}`).join('\n\n')
  return `${BOOK_NAME}\n作者：门禁探针\n\n`
    + `第1章 跨章前接\n\n${chapter(0, 30)}\n\n`
    + `第2章 跨章锚点\n\n${chapter(1, 8)}\n\n`
    + `第3章 跨章后续\n\n${chapter(2, 12)}\n`
}

const upload = async () => {
  const form = new FormData()
  form.append('file', new Blob([syntheticBook()], { type: 'text/plain; charset=utf-8' }), `${BOOK_NAME}.txt`)
  const response = await fetch(`${BASE}/api/bookshelf/import-local?tocRule=builtin`, { method: 'POST', body: form })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}

const removeProbe = async bookUrl => {
  if (!bookUrl) return false
  await fetch(`${BASE}/api/bookshelf?sourceId=loc_book&bookUrl=${encodeURIComponent(bookUrl)}`, { method: 'DELETE' })
  const after = await (await fetch(`${BASE}/api/bookshelf`)).json().catch(() => [])
  return !after.some(entry => entry.bookUrl === bookUrl)
}

const pageAnchor = page => page.evaluate(() => {
  const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
  if (!viewport) return { chapterIndex: -1, paragraphIndex: -1, chapterTitle: '', text: '' }
  for (const section of document.querySelectorAll('.reader-page-chapter')) {
    for (const node of section.querySelectorAll('[data-paragraph-index]')) {
      const rect = node.getBoundingClientRect()
      const visible = rect.width > 1 && rect.height > 1
        && rect.right > viewport.left + 1 && rect.left < viewport.right - 1
        && rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1
      const startsHere = rect.left >= viewport.left - 1
      if (visible && startsHere) {
        return {
          chapterIndex: Number(section.dataset.chapterIndex ?? -1),
          paragraphIndex: Number(node.dataset.paragraphIndex ?? -1),
          chapterTitle: section.querySelector('h1')?.textContent?.trim() ?? '',
          text: (node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24),
        }
      }
    }
  }
  return { chapterIndex: -1, paragraphIndex: -1, chapterTitle: '', text: '' }
})

const paragraphVisible = (page, target) => page.evaluate(({ chapterIndex, paragraphIndex }) => {
  const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
  if (!viewport) return false
  const section = [...document.querySelectorAll('.reader-page-chapter')]
    .find(node => Number(node.dataset.chapterIndex ?? -1) === chapterIndex)
  const paragraph = section?.querySelector(`[data-paragraph-index="${paragraphIndex}"]`)
  if (!paragraph) return false
  const range = document.createRange()
  range.selectNodeContents(paragraph)
  return [...range.getClientRects()].some(rect => rect.width > 1 && rect.height > 1
    && rect.left >= viewport.left - 4 && rect.left < viewport.right - 4
    && rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1)
}, target)

let probeBookUrl = ''
let browser
try {
  const imported = await upload()
  const first = imported.body?.results?.[0]
  probeBookUrl = first?.bookUrl ?? ''
  check('跨章探针书已导入（前接章 30 段，锚点章 8 段）',
    imported.status === 200 && !!first?.success && !!probeBookUrl,
    `${imported.status} ${first?.name ?? ''} · ${first?.totalChapters ?? 0} 章`)
  if (!first?.success) throw new Error('导入失败，门禁无法继续')

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', event => errors.push(String(event.message)))
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker?.getRegistrations?.() ?? []
    await Promise.all(registrations.map(entry => entry.unregister()))
    const keys = await caches?.keys?.() ?? []
    await Promise.all(keys.map(key => caches.delete(key)))
  })
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    theme: 'light', pageMode: 'paginate', columnMode: 'double',
  })), 'legado-reader-settings-v2')
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')]
      .find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, first.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 1800))

  const reached = await page.evaluate(async () => {
    const footer = () => [...document.querySelectorAll('.reader-paginated-footer span')]
      .map(node => node.textContent?.trim())
    const pageNumber = () => Number(/(\d+) \//.exec(footer()[1] ?? '')?.[1] ?? -1)
    const oldestTitle = () => document.querySelector('.reader-page-chapter h1')?.textContent?.trim() ?? ''
    const settle = async () => {
      for (let frame = 0; frame < 16; frame += 1) await new Promise(resolve => requestAnimationFrame(resolve))
      await new Promise(resolve => setTimeout(resolve, 80))
    }
    const press = async key => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await settle()
    }
    for (let guard = 0; guard < 50 && !oldestTitle().includes('第2章'); guard += 1) await press('ArrowRight')
    for (let guard = 0; guard < 30 && pageNumber() > 1; guard += 1) await press('PageUp')
    return {
      oldestTitle: oldestTitle(),
      page: pageNumber(),
      sections: document.querySelectorAll('.reader-page-chapter').length,
    }
  })
  check('走到第2章窗口第一页，此时窗口里没有前接章',
    reached.oldestTitle.includes('第2章') && reached.page === 1,
    `${reached.oldestTitle} · ${reached.page} 页 · ${reached.sections} 章`)

  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
  })
  await page.waitForFunction(previousSections => {
    const sections = [...document.querySelectorAll('.reader-page-chapter')]
    const oldest = sections[0]?.querySelector('h1')?.textContent?.trim() ?? ''
    return sections.length > previousSections && oldest.includes('第1章')
  }, { timeout: 10000 }, reached.sections)
  await new Promise(resolve => setTimeout(resolve, 700))

  const beforeResize = await pageAnchor(page)
  check('前接第1章后，页首落在超过锚点章 8 段范围的真实段落',
    beforeResize.chapterTitle.includes('第1章') && beforeResize.paragraphIndex > 8,
    `${beforeResize.chapterTitle} p${beforeResize.paragraphIndex}「${beforeResize.text}」`)

  await page.setViewport({ width: 1120, height: 620, deviceScaleFactor: 1 })
  await new Promise(resolve => setTimeout(resolve, 900))
  const afterResize = await pageAnchor(page)
  const kept = await paragraphVisible(page, beforeResize)
  check('跨章重排后原锚点段落仍在当前页可见',
    kept,
    `原锚点 ${beforeResize.chapterTitle} p${beforeResize.paragraphIndex}「${beforeResize.text}」 · `
      + `重排后页首 ${afterResize.chapterTitle} p${afterResize.paragraphIndex}「${afterResize.text}」`)
  check('全程没有页面异常', errors.length === 0, errors.slice(0, 2).join(' | '))
} catch (error) {
  check(`门禁自身出错：${error.message}`, false)
} finally {
  if (browser) await browser.close()
  const removed = await removeProbe(probeBookUrl)
  check('探针书已删除（不留残留在用户书架上）', removed, removed ? '已清' : '没删掉，需要手工清')
}

const failed = results.filter(item => !item.ok)
console.log(`\nreader-cross-chapter-position-check: PASS ${results.length - failed.length} / FAIL ${failed.length}`)
if (failed.length) process.exitCode = 1
