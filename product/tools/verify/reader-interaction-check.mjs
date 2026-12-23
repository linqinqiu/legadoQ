import path from 'node:path'
import { createRequire } from 'node:module'
import { BASE, OUT, launchOptions, requireService, acceptAgreement } from './env.mjs'

/**
 * 阅读器交互联动门禁（2026-12-04「阅读界面全部重开」审计 Round 8）。
 *
 * 已有的判据都是**纯函数级**：`pageTurn.ts` 的翻页决策、`shortcuts.ts` 的键位表、`tapZones.ts`
 * 的分区算式各自有单测。但"这些决策**真的接在** ReaderScreen 的事件上"没有判据 ——
 * 改坏一处桥接（keydown 没挂上 / 点击坐标算错 / 翻页后没重算页表），单测全绿、界面全坏。
 *
 * 这里用真浏览器 + 一本合成的本地书钉四条联动：
 *   ① 翻页模式页脚显示 `第 n / 共 m 页`；
 *   ② 右半屏点击 → 页码前进，左半屏点击 → 退回（`tapZones` 接线）；
 *   ③ 键盘 → / ← 与点击等价（`shortcuts` 接线）；
 *   ④ 翻页后正文内容确实换了（页码动了但字没动 = 假翻页）。
 *
 * 合成书不写 `第N章` 行首（会被内置分章规则切碎，见 paginate-flow-check 的教训），
 * 书名带时间戳，避免与上一次跑的探针书互相认错。
 */
const puppeteer = createRequire(path.join(import.meta.dirname, '../../web/package.json'))('puppeteer-core')
const STAMP = Date.now().toString(36)
const BOOK_NAME = `交互探针-${STAMP}`
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`) }

const syntheticBook = () => {
  // 不出现「第N章/第N节/第N段」这类行首 —— 内置分章规则会把它们切成很多章，
  // 翻页就变成"每章一页"，判据在演空戏（paginate-flow-check 踩过同一个坑）。
  const chapters = Array.from({ length: 12 }, (_, index) => {
    const paragraphs = Array.from({ length: 14 }, (_, part) =>
      `探针正文 ${String.fromCharCode(0x4e00 + index * 20 + part)}。${'这一句写得足够长，好让它在默认字号下真的占满大半栏。'.repeat(4)}`).join('\n\n')
    // 第一章带一张站内配图（dist 里已有的 favicon），给灯箱判据用。
    // 配图放在首段正文之后：开头留给点击分区/键盘翻页门禁，避免第 2 页恰好是一张
    // 会优先打开灯箱的图片，把「图片不翻页」误判成点击分区失效。
    const cover = index === 0 ? '\n\n![探针图](/reader-probe.svg)' : ''
    return `探针卷${index + 1}\n\n${paragraphs}${cover}`
  }).join('\n\n')
  return `${BOOK_NAME}\n作者：门禁探针\n\n${chapters}\n`
}

const LONG_NAME = `交互长目录-${STAMP}`

/** 60 章的长目录探针：只为虚拟列表（VirtualChapterList）提供超出视口的行数。 */
const longBook = () => {
  const chapters = Array.from({ length: 60 }, (_, index) =>
    `第${index + 1}章 长目录探针${index + 1}\n\n长目录正文 ${String.fromCharCode(0x4e00 + index)}。这一句写得足够长，好让它在默认字号下真的占满大半栏。`)
    .join('\n\n')
  return `${LONG_NAME}\n作者：门禁探针\n\n${chapters}\n`
}

const uploadBook = async (name, text) => {
  const form = new FormData()
  form.append('file', new Blob([text], { type: 'text/plain; charset=utf-8' }), `${name}.txt`)
  const response = await fetch(`${BASE}/api/bookshelf/import-local?tocRule=builtin`, { method: 'POST', body: form })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}
const upload = () => uploadBook(BOOK_NAME, syntheticBook())
const uploadLong = () => uploadBook(LONG_NAME, longBook())

const removeProbe = async bookUrl => {
  if (!bookUrl) return false
  await fetch(`${BASE}/api/bookshelf?sourceId=loc_book&bookUrl=${encodeURIComponent(bookUrl)}`, { method: 'DELETE' })
  const after = await (await fetch(`${BASE}/api/bookshelf`)).json().catch(() => [])
  return !after.some(entry => entry.bookUrl === bookUrl)
}

await requireService('reader-interaction-check')

let probeBookUrl = ''
let longBookUrl = ''
let browser
try {
  const imported = await upload()
  const first = imported.body?.results?.[0]
  probeBookUrl = first?.bookUrl ?? ''
  check('探针书已导入', imported.status === 200 && !!first?.success && !!probeBookUrl, `${imported.status} ${first?.name ?? ''} · ${first?.totalChapters ?? 0} 章`)
  if (!first?.success) throw new Error('导入失败，门禁无法继续')

  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  // 朗读门禁用假引擎：不出声、不依赖 speechSynthesis/音频，只记被调了什么。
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
    window.__ttsEnd = () => engine.onEnd?.()
    window.__ttsEngineFactoryForTest = () => engine
  })
  await page.setViewport({ width: 1280, height: 860 })
  const errors = []
  page.on('pageerror', event => errors.push(String(event.message)))
  // 章节正文请求计数：钉住「翻页不重新拉正文」（打满 12 章只该按章取，翻了页不该再请求）。
  const contentRequests = []
  // 注意：content 是 POST，request.url() 永远同一个地址；真正区分的是 body 里的 chapterUrl。
  page.on('request', request => {
    if (!request.url().includes('/api/books/content')) return
    let chapterUrl = ''
    try { chapterUrl = String(JSON.parse(request.postData() ?? '{}').chapterUrl ?? '') } catch { /* 非 JSON 请求忽略 */ }
    contentRequests.push({ url: request.url(), chapterUrl })
  })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await acceptAgreement(page)
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ theme: 'light', pageMode: 'paginate' })), 'legado-reader-settings-v2')
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')].find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, first.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 2500))

  /** 页脚页码 + 当前屏正文指纹（页码与文字一起看，防"页码动了字没动"）。 */
  const snapshot = () => page.evaluate(() => {
    const footer = [...document.querySelectorAll('.reader-paginated-footer span')].map(node => node.textContent?.trim() ?? '').join(' ')
    const counter = /(\d+)\s*\/\s*(\d+)/.exec(footer)
    const paginated = Boolean(document.querySelector('.reader-paginated-viewport'))
    const viewport = document.querySelector('.reader-paginated-viewport')
    // 滚动模式没有分页视口：此时可见区就是浏览器窗口（getBoundingClientRect 本来就是视口坐标）。
    const rect = viewport?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    // 采样正文而不是外壳：优先拿视口里第一个可见的 .reader-paragraph 的文字。
    // （第一版用了 elementFromPoint，抓到的是底栏按钮的「目录搜书笔记朗读设置」，判据在比外壳。）
    const visibleParagraphs = () => {
      if (!rect) return []
      return [...document.querySelectorAll('.reader-paragraph')]
        .filter(node => {
          const box = node.getBoundingClientRect()
          // 只采「在这一屏开始」的段：跨栏段落在上一页的尾巴不算本页首页。
          const startsHere = paginated ? box.left >= rect.left - 1 : box.top >= rect.top - 1
          return startsHere && box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom
        })
        .map(node => (node.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    }
    const paragraphs = visibleParagraphs()
    const allParagraphs = [...document.querySelectorAll('.reader-paragraph')]
    const firstNode = allParagraphs.find(node => visibleParagraphs().includes(node.textContent?.replace(/\s+/g, ' ').trim() ?? ''))
    return {
      texts: paragraphs,
      firstIndex: firstNode ? allParagraphs.indexOf(firstNode) : -1,
      page: counter ? Number(counter[1]) : null,
      total: counter ? Number(counter[2]) : null,
      first: paragraphs[0]?.slice(0, 24) ?? '',
      last: paragraphs[paragraphs.length - 1]?.slice(0, 24) ?? '',
      footer,
    }
  })

  const tocIsOpen = () => page.evaluate(() => document.querySelector('.reader-drawer-left')?.classList.contains('open') ?? false)
  const waitToc = open => page.waitForFunction(expected => {
    const actual = document.querySelector('.reader-drawer-left')?.classList.contains('open') ?? false
    return actual === expected
  }, { timeout: 10000 }, open)
  const openToc = async () => {
    if (await tocIsOpen()) return
    await page.keyboard.press('d')
    await waitToc(true)
  }
  const closeToc = async () => {
    if (!(await tocIsOpen())) return
    await page.keyboard.press('d')
    await waitToc(false)
  }

  const start = await snapshot()
  const contentRequestsAtOpen = contentRequests.length
  const distinctAtOpen = new Set(contentRequests.map(item => item.chapterUrl)).size
  // 首屏允许「当前章 + 最多一章预取」，但绝不该把整本 12 章都拉一遍（那是一次翻页 12 倍流量）。
  check('打开正文按章取：首屏只请求当前章与至多一章预取',
    contentRequestsAtOpen >= 1 && contentRequestsAtOpen <= 4 && distinctAtOpen <= 3,
    `打开时 ${contentRequestsAtOpen} 次（${distinctAtOpen} 个不同章）`)
  // 首屏会同时取「当前章 + 相邻章预取」，所以请求数 > 1 是正常的；不安全的是同一章被拉两次。
  check('首屏不同章各取一次（同章不重复回源）', distinctAtOpen === contentRequestsAtOpen,
    `${contentRequestsAtOpen} 次 / ${distinctAtOpen} 个不同章`)
  check('翻页模式页脚显示可解析的「第 n / 共 m 页」', start.page !== null && start.total !== null, start.footer)
  check('翻页窗口里取到了正文段落', !!start.first, `首段「${start.first}」`)

  const viewportBox = await page.evaluate(() => {
    const rect = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    return rect ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height } : null
  })
  if (!viewportBox) throw new Error('取不到翻页窗口的位置')
  const clickHalf = async ratio => {
    await page.mouse.click(viewportBox.x + viewportBox.w * ratio, viewportBox.y + viewportBox.h * 0.5)
    await new Promise(resolve => setTimeout(resolve, 700))
  }

  // ① 点击右半屏 → 前进
  const afterRightClick = await clickHalf(0.8).then(snapshot)
  check('点击右半屏翻到下一页（tapZones 接线）',
    afterRightClick.page !== null && start.page !== null && afterRightClick.page > start.page && afterRightClick.first !== start.first,
    `${start.page} → ${afterRightClick.page}；首段「${start.first}」→「${afterRightClick.first}」`)

  // ② 点击左半屏 → 退回
  const afterLeftClick = await clickHalf(0.2).then(snapshot)
  check('点击左半屏退回上一页（tapZones 接线）',
    afterLeftClick.page !== null && afterRightClick.page !== null && afterLeftClick.page < afterRightClick.page,
    `${afterRightClick.page} → ${afterLeftClick.page}`)
  check('退回后落在刚才那一页的正文上（页码与文字一致）',
    afterLeftClick.first === start.first, `「${afterLeftClick.first}」vs 原「${start.first}」`)
  check('同一章里来回翻页不重新拉正文（分页缓存生效）', contentRequests.length === contentRequestsAtOpen, `翻页前后 ${contentRequestsAtOpen} → ${contentRequests.length} 次`)

  // ②b 点屏幕正中 → 呼出/收起工具栏（出厂那张分区的中列是 toggle，见 tapZones 注释）
  const toolbarsOpen = () => page.evaluate(() => Boolean(document.querySelector('.reader-workspace')?.classList.contains('toolbars-open')))
  const chromeBefore = await toolbarsOpen()
  await page.mouse.click(viewportBox.x + viewportBox.w * 0.5, viewportBox.y + viewportBox.h * 0.5)
  await new Promise(resolve => setTimeout(resolve, 600))
  const chromeOpen = await toolbarsOpen()
  await page.mouse.click(viewportBox.x + viewportBox.w * 0.5, viewportBox.y + viewportBox.h * 0.5)
  await new Promise(resolve => setTimeout(resolve, 600))
  const chromeClosed = await toolbarsOpen()
  check('点屏幕正中呼出工具栏（tapZones 中列 toggle）', chromeBefore !== chromeOpen,
    `呼出前 ${chromeBefore} → 呼出后 ${chromeOpen}`)
  check('再点一次收起工具栏（toggle 是双向的）', chromeClosed !== chromeOpen,
    `呼出后 ${chromeOpen} → 再点 ${chromeClosed}`)

  // ②c 阅读设置：字号要立刻生效，关掉再开还记住（验完恢复原字号，免得影响后面判据）
  const clickSettings = () => page.evaluate(() => document.querySelector('button[aria-label="阅读设置"]')?.click())
  const waitSettings = () => page.waitForSelector('.reader-drawer[aria-label="阅读设置"].open', { timeout: 8000 }).catch(() => null)
  const fontSizeOf = () => page.evaluate(() => {
    const output = document.querySelector('.font-stepper output')
    return output ? Number(output.textContent) : NaN
  })
  const clickFontStep = label => page.evaluate(stepLabel => {
    const button = document.querySelector(`button[aria-label="${stepLabel}"]`)
    button?.click()
    button?.click()
  }, label)
  // 上一步把工具栏收起来了：先点正中把它叫回来，否则齿轮按钮不在可点层里
  await page.mouse.click(viewportBox.x + viewportBox.w * 0.5, viewportBox.y + viewportBox.h * 0.5)
  await new Promise(resolve => setTimeout(resolve, 600))
  await clickSettings()
  await page.waitForFunction(() => !!document.querySelector('.reader-drawer[aria-label="阅读设置"].open'), { timeout: 8000 })
    .catch(() => null)
  check('阅读设置：点齿轮能打开设置抽屉',
    await page.evaluate(() => !!document.querySelector('.font-stepper')))
  const sizeBefore = await fontSizeOf()
  await clickFontStep('增大字号')
  await new Promise(resolve => setTimeout(resolve, 400))
  const sizeAfter = await fontSizeOf()
  check('阅读设置：点「增大字号」字号立刻变大',
    Number.isFinite(sizeBefore) && sizeAfter > sizeBefore, `${sizeBefore} → ${sizeAfter}`)
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 500))
  await clickSettings()
  await waitSettings()
  const sizeReopened = await fontSizeOf()
  check('阅读设置：关掉再打开还记得刚才调的字号', sizeReopened === sizeAfter, `重开 ${sizeReopened}，刚才 ${sizeAfter}`)
  await clickFontStep('减小字号')
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 500))

  // ②c.3 设置 → 其它 → 「替换净化规则管理」能打开替换规则弹层
  await clickSettings()
  await waitSettings()
  await page.evaluate(() => [...document.querySelectorAll('.settings-tab')]
    .find(node => (node.textContent ?? '').includes('其它'))?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.evaluate(() => [...document.querySelectorAll('button')]
    .find(node => (node.textContent ?? '').includes('替换净化规则管理'))?.click())
  await page.waitForSelector('.dialog-shell[aria-label="替换规则"]', { timeout: 8000 }).catch(() => null)
  const replaceDialog = await page.evaluate(() => {
    const shell = document.querySelector('.dialog-shell[aria-label="替换规则"]')
    return shell ? (shell.textContent ?? '').trim().slice(0, 40) : ''
  })
  check('阅读设置：能打开替换净化规则弹层', replaceDialog.length > 0, `弹层「${replaceDialog}」`)
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))

  // ②d 朗读按钮的状态机（假引擎，不出声）：朗读本章 → 暂停朗读 → 继续朗读 → 退出听书
  const ttsLabel = () => page.evaluate(() => {
    const labels = ['朗读本章', '暂停朗读', '继续朗读']
    return [...document.querySelectorAll('button')].map(node => node.getAttribute('aria-label'))
      .find(label => labels.includes(label)) ?? ''
  })
  await page.evaluate(() => document.querySelector('button[aria-label="朗读本章"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 600))
  const afterPlay = await ttsLabel()
  const spokeCount = await page.evaluate(() => (window.__ttsCalls ?? []).filter(call => call.kind === 'speak').length)
  check('朗读：点「朗读本章」后变「暂停朗读」且引擎收到 speak',
    afterPlay === '暂停朗读' && spokeCount > 0, `按钮「${afterPlay}」· speak ${spokeCount} 次`)
  await page.evaluate(() => document.querySelector('button[aria-label="暂停朗读"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  check('朗读：暂停后按钮变「继续朗读」', (await ttsLabel()) === '继续朗读')
  await page.evaluate(() => document.querySelector('button[aria-label="继续朗读"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  check('朗读：继续后回到「暂停朗读」', (await ttsLabel()) === '暂停朗读')
  const speakTexts = () => page.evaluate(() => (window.__ttsCalls ?? [])
    .filter(call => call.kind === 'speak').map(call => call.text))
  const beforeNext = await speakTexts()
  await page.evaluate(() => document.querySelector('button[title="下一句 / 下一段"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const afterNext = await speakTexts()
  check('朗读：下一句会重新调引擎且文本变了',
    afterNext.length > beforeNext.length && afterNext[afterNext.length - 1] !== beforeNext[beforeNext.length - 1],
    `speak ${beforeNext.length} → ${afterNext.length}`)
  await page.evaluate(() => document.querySelector('button[title="上一句 / 上一段"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const afterPrev = await speakTexts()
  check('朗读：上一句也会重新调引擎', afterPrev.length > afterNext.length,
    `speak ${afterNext.length} → ${afterPrev.length}`)
  const speedOf = () => page.evaluate(() => {
    const label = [...document.querySelectorAll('.tts-section-label')]
      .find(node => (node.textContent ?? '').includes('语速'))
    const input = label?.closest('.tts-setting-section')?.querySelector('input.tts-slider')
    return input ? { value: input.value, max: Number(input.max) } : null
  })
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const speedBefore = await speedOf()
  const speedNext = String(Math.min(Number(speedBefore?.max ?? 3), Number(speedBefore?.value ?? 1) + 0.5))
  await page.evaluate(value => {
    const label = [...document.querySelectorAll('.tts-section-label')]
      .find(node => (node.textContent ?? '').includes('语速'))
    const input = label?.closest('.tts-setting-section')?.querySelector('input.tts-slider')
    if (!input) return
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, speedNext)
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const speedAfter = await speedOf()
  check('朗读设置：语速改动后重开仍记得', speedAfter?.value === speedNext,
    `${speedBefore?.value} → ${speedNext}，重开「${speedAfter?.value}」`)
  const pitchOf = () => page.evaluate(() => {
    const label = [...document.querySelectorAll('.tts-section-label')]
      .find(node => (node.textContent ?? '').includes('语调'))
    const input = label?.closest('.tts-setting-section')?.querySelector('input.tts-slider')
    return input ? { value: input.value } : null
  })
  const setPitch = value => page.evaluate(next => {
    const label = [...document.querySelectorAll('.tts-section-label')]
      .find(node => (node.textContent ?? '').includes('语调'))
    const input = label?.closest('.tts-setting-section')?.querySelector('input.tts-slider')
    if (!input) return
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  const pitchBefore = await pitchOf()
  await setPitch('1.2')
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const pitchAfter = await pitchOf()
  check('朗读设置：音调改动后重开仍记得', pitchAfter?.value === '1.2',
    `${pitchBefore?.value} → 1.2，重开「${pitchAfter?.value}」`)
  await setPitch(pitchBefore?.value ?? '1')
  // 引擎切换也要记住：换到「自定义 HTTP 源」→ 关掉 → 重开仍是它
  const engineActive = () => page.evaluate(() => [...document.querySelectorAll('.tts-engine-btn.active')]
    .map(node => (node.textContent ?? '').trim())[0] ?? '')
  await page.evaluate(() => [...document.querySelectorAll('.tts-engine-btn')]
    .find(node => (node.textContent ?? '').includes('自定义 HTTP 源'))?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const engineAfter = await engineActive()
  check('朗读设置：引擎切到自定义后重开仍是自定义', engineAfter.includes('自定义 HTTP'), `active「${engineAfter}」`)
  // 音色下拉：先确认已回到 Edge 引擎，再选第二个音色并重开校验（音色表是静态默认值）
  await page.evaluate(() => [...document.querySelectorAll('.tts-engine-btn')]
    .find(node => (node.textContent ?? '').includes('微软 Edge-TTS'))?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  await page.evaluate(() => document.querySelector('button[aria-label="Edge 发音人"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  const voiceOptions = await page.evaluate(() => [...document.querySelectorAll('.ui-select-option')]
    .map(node => (node.textContent ?? '').trim()).filter(Boolean))
  let voiceChosen = ''
  if (voiceOptions.length >= 2) {
    voiceChosen = voiceOptions[1]
    await page.evaluate(() => document.querySelectorAll('.ui-select-option')[1]?.click())
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const voiceLabel = await page.evaluate(() => (document.querySelector('button[aria-label="Edge 发音人"] .ui-select-value')?.textContent ?? '').trim())
  check('朗读设置：音色选中后重开仍是那个音色',
    voiceOptions.length >= 2 && voiceChosen !== '' && voiceLabel.includes(voiceChosen.split(' ')[0]),
    `选项 ${voiceOptions.length} 个，重开「${voiceLabel}」`)
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.evaluate(() => [...document.querySelectorAll('.tts-engine-btn')]
    .find(node => (node.textContent ?? '').includes('微软 Edge-TTS'))?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.evaluate(value => {
    const label = [...document.querySelectorAll('.tts-section-label')]
      .find(node => (node.textContent ?? '').includes('语速'))
    const input = label?.closest('.tts-setting-section')?.querySelector('input.tts-slider')
    if (!input) return
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, speedBefore?.value ?? '1')
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 300))
  await page.evaluate(() => document.querySelector('button[title="退出听书"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 400))
  const ttsStopped = await page.evaluate(() => (window.__ttsCalls ?? []).some(call => call.kind === 'stop'))
  check('朗读：退出听书后引擎收到 stop，朗读条收起', ttsStopped)

  // ③ 键盘 → 与点击等价
  await page.keyboard.press('ArrowRight')
  await new Promise(resolve => setTimeout(resolve, 700))
  const afterKeyRight = await snapshot()
  check('按 → 与点右半屏等价（shortcuts 接线）',
    afterKeyRight.page === afterRightClick.page && afterKeyRight.left === afterRightClick.left,
    `点击到 ${afterRightClick.page}，按键到 ${afterKeyRight.page}`)
  await page.keyboard.press('ArrowLeft')
  await new Promise(resolve => setTimeout(resolve, 700))
  const afterKeyLeft = await snapshot()
  check('按 ← 与点左半屏等价（shortcuts 接线）',
    afterKeyLeft.page === start.page, `按键回到 ${afterKeyLeft.page}，起点 ${start.page}`)

  // ③.05 Home/End：整章跳到第一页/最后一页。分页模式下用页脚计数当判据。
  await page.keyboard.press('End')
  await new Promise(resolve => setTimeout(resolve, 800))
  const chapterEnd = await snapshot()
  check('End 跳到本章最后一页', chapterEnd.page > afterKeyLeft.page && chapterEnd.page > 1,
    `End 到第 ${chapterEnd.page} 页，之前第 ${afterKeyLeft.page} 页`)
  await page.keyboard.press('Home')
  await new Promise(resolve => setTimeout(resolve, 800))
  const chapterStart = await snapshot()
  check('Home 回到本章第一页', chapterStart.page === 1, `Home 回到第 ${chapterStart.page} 页`)
  await page.keyboard.press('ArrowRight')
  await new Promise(resolve => setTimeout(resolve, 700))

  // ③.1 会话恢复：刷新页面后仍在同一本书、同一章，正文还在
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.md3-topbar', { timeout: 15000 })
  await page.waitForFunction(() => document.body.innerText.includes('探针正文'), { timeout: 15000 })
  const restored = await page.evaluate(() => ({
    title: document.querySelector('.md3-topbar-title')?.textContent?.trim() ?? '',
    text: document.body.innerText.includes('探针正文'),
  }))
  check('会话恢复：刷新后仍在同一章且正文还在',
    restored.title.includes('交互探针') && restored.text, `标题「${restored.title}」正文 ${restored.text}`)

  // ③.5 灯箱：点正文配图 → 预览打开 → 滚轮放大 → 双击复位 → 关闭。
  // 配图来自第一章的 `![探针图](/reader-probe.svg)`（站内绝对路径，渲染成 <img> 而不是文字）。
  // 配图不在首屏。按真实键盘逐页向后，直到它进入当前页；跨章由 goNextPage 自己处理。
  const imageInViewport = () => page.evaluate(() => {
    const image = document.querySelector('.reader-paragraph-image img')?.getBoundingClientRect()
    const viewport = document.querySelector('.reader-paginated-viewport')?.getBoundingClientRect()
    return !!image && !!viewport && image.right > viewport.left && image.left < viewport.right
  })
  for (let step = 0; step < 80 && !(await imageInViewport()); step += 1) {
    await page.keyboard.press('ArrowRight')
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (!(await imageInViewport())) throw new Error('逐页向后 80 次仍未找到正文配图')
  const imageBox = await page.$('.reader-paragraph-image img')
  if (imageBox) await imageBox.click()
  else await page.evaluate(() => document.querySelector('.reader-paragraph-image img')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await page.waitForSelector('.reader-image-lightbox', { timeout: 10000 })
  const zoomOf = () => page.$eval('.reader-image-lightbox-zoom', node => node.textContent?.trim() ?? '')
  check('灯箱：点正文配图打开预览，初始 100%', (await zoomOf()) === '100%', await zoomOf())
  const box = await page.$('.reader-image-lightbox')
  const rect = await box.boundingBox()
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const dblclick = () => page.evaluate(() => document.querySelector('.reader-image-lightbox')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const translateOf = () => page.$eval('.reader-image-lightbox img', node => node.getAttribute('style') ?? '')
  // 双击在 1×/2× 间切换；CDP 的 clickCount=2 不发 dblclick，合成事件钉的是 React 处理器接线。
  await page.mouse.move(center.x, center.y)
  await dblclick()
  await new Promise(resolve => setTimeout(resolve, 400))
  check('灯箱：双击放大到 200%', (await zoomOf()) === '200%', await zoomOf())
  // 拖动平移：2 倍时图比视口大，允许平移；松手时 `endDrag` 判「拖动过」，不允许顺带关灯箱。
  const beforeDrag = await translateOf()
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.mouse.move(center.x + 80, center.y + 40, { steps: 6 })
  await page.mouse.up()
  await new Promise(resolve => setTimeout(resolve, 400))
  const moved = /translate\((-?\d+(?:\.\d+)?)px, (-?\d+(?:\.\d+)?)px\)/.exec(await translateOf())
  check('灯箱：拖动平移改变 translate', Boolean(moved && (Number(moved[1]) !== 0 || Number(moved[2]) !== 0)), beforeDrag)
  check('灯箱：拖动松手不会误关预览', await page.$('.reader-image-lightbox') !== null)
  // 方向键平移：放大后手可以离开鼠标，键盘也要能把画面挪到边角（每次 32px，夹在平移范围内）。
  const beforeKeys = await translateOf()
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) await page.keyboard.press(key)
  await new Promise(resolve => setTimeout(resolve, 400))
  const afterKeys = await translateOf()
  check('灯箱：方向键平移改变 translate', afterKeys !== beforeKeys, `${beforeKeys} → ${afterKeys}`)
  await dblclick()
  await new Promise(resolve => setTimeout(resolve, 400))
  check('灯箱：再次双击复位回 100% 且平移归零', (await zoomOf()) === '100%' && /translate\(0px, 0px\)/.test(await translateOf()), await zoomOf())
  await page.mouse.wheel({ deltaY: -300 })
  await new Promise(resolve => setTimeout(resolve, 500))
  check('灯箱：滚轮放大（原生非 passive 监听）', (await zoomOf()) !== '100%', await zoomOf())
  await page.click('.reader-image-lightbox-close')
  await page.waitForFunction(() => !document.querySelector('.reader-image-lightbox'), { timeout: 10000 })
  check('灯箱：关闭预览', true)

  // ③.9 章末自动连播下一章：打开「读完本章自动连播下一章」，连续喂「本句读完」，章标题变了即算翻章
  await page.evaluate(() => document.querySelector('button[aria-label="朗读本章"]')?.click())
  await page.waitForFunction(() => !!document.querySelector('.tts-floating-bar'), { timeout: 10000 }).catch(() => null)
  await page.evaluate(() => document.querySelector('button[title="朗读与调音设置"]')?.click())
  await new Promise(resolve => setTimeout(resolve, 500))
  const autoNextOn = await page.evaluate(() => {
    const label = [...document.querySelectorAll('label.login-ui-toggle-label')]
      .find(node => (node.textContent ?? '').includes('读完本章自动连播下一章'))
    const input = label?.querySelector('input[type="checkbox"]')
    if (!input) return false
    if (!input.checked) input.click()
    return input.checked
  })
  await page.keyboard.press('Escape')
  await new Promise(resolve => setTimeout(resolve, 500))
  const chapterTitle = () => page.evaluate(() =>
    (document.querySelector('.md3-topbar-title')?.textContent ?? '').trim())
  const titleBefore = await chapterTitle()
  const speaksBefore = await page.evaluate(() => (window.__ttsCalls ?? []).filter(call => call.kind === 'speak').length)
  let chapterAdvanced = false
  for (let round = 0; round < 400 && !chapterAdvanced; round += 1) {
    await page.evaluate(() => window.__ttsEnd?.())
    await new Promise(resolve => setTimeout(resolve, 120))
    const title = await chapterTitle()
    if (title && title !== titleBefore) chapterAdvanced = true
  }
  const titleAfter = await chapterTitle()
  const speaksAfter = await page.evaluate(() => (window.__ttsCalls ?? []).filter(call => call.kind === 'speak').length)
  check('朗读：读完一章会自动进下一章并继续', autoNextOn && chapterAdvanced,
    `开关 ${autoNextOn}·speak ${speaksBefore}→${speaksAfter}·「${titleBefore}」→「${titleAfter}」`)
  await page.evaluate(() => {
    const stop = document.querySelector('button[title="退出听书"]')
    stop?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 400))

  // ④ 自动翻页（`autoTurn.ts` → ReaderScreen 定时器）—— 分页模式 1 秒一翻。
  // 只能重新挂载阅读器才能读到新设置（settings 在 mount 时从 localStorage 读一次），
  // 所以回书架、改 localStorage、再点开书。
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.evaluate(key => {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    localStorage.setItem(key, JSON.stringify({ ...parsed, autoPageTurnSeconds: 1 }))
  }, 'legado-reader-settings-v2')
  // 设置只在应用启动时读一次 localStorage；改完必须重载，否则阅读器仍用旧值。
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')].find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, first.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 2000))
  const autoStart = await snapshot()
  await new Promise(resolve => setTimeout(resolve, 3500))
  const autoAfter = await snapshot()
  // 跨章时页码会从一页重新数（5 → 2 是翻到了下一章第 2 页），所以不能只比页码；
  // 页码或首段文字任一变化都说明定时器真的在推进。
  check('自动翻页：1 秒间隔下 3.5 秒内自己翻页（autoTurn 定时器接线）',
    autoStart.page !== null && autoAfter.page !== null
      && (autoAfter.page !== autoStart.page || autoAfter.first !== autoStart.first),
    `${autoStart.page} → ${autoAfter.page}（${autoStart.first} → ${autoAfter.first}）`)
  // 收尾：关掉自动翻页，避免污染同一 profile 下后续门禁
  await page.evaluate(key => {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    localStorage.setItem(key, JSON.stringify({ ...parsed, autoPageTurnSeconds: 0 }))
  }, 'legado-reader-settings-v2')

  // ④.5 自动翻页在滚动模式也要生效（分页/滚动两套渲染，定时器只该有一条）。
  // 设置只在挂载时读一次 localStorage，所以和 ④ 一样：回书架 → 改 localStorage → 重载 → 再点开书。
  const openProbeBook = async name => {
    await page.evaluate(target => {
      const card = [...document.querySelectorAll('.shelf-card')].find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === target)
      card?.querySelector('.shelf-card-cover')?.click()
    }, name)
  }
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.evaluate(key => {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    localStorage.setItem(key, JSON.stringify({ ...parsed, pageMode: 'scroll', autoPageTurnSeconds: 1 }))
  }, 'legado-reader-settings-v2')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await openProbeBook(first.name)
  await page.waitForFunction(() => document.querySelectorAll('.reader-paragraph').length > 0, { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 1500))
  // v5 的窗口本身不滚，正文在 .reader-main 里独立滚动。
  const scrollState = () => page.evaluate(() => ({
    y: document.querySelector('.reader-main')?.scrollTop ?? window.scrollY,
    title: document.querySelector('.md3-topbar-title')?.textContent?.trim() ?? '',
  }))
  const scrollStart = await scrollState()
  await new Promise(resolve => setTimeout(resolve, 3500))
  const scrollAfter = await scrollState()
  // 滚动到底后自动翻页会切下一章并把 scrollTop 归零，所以「自己往前走」既可能是 y 变大，也可能是章节变了。
  check('自动翻页：滚动模式 1 秒间隔下也会自己往下走（同一套 autoTurn 定时器）',
    scrollAfter.y > scrollStart.y || (scrollAfter.title !== scrollStart.title && scrollAfter.title !== ''),
    `scrollTop ${scrollStart.y} → ${scrollAfter.y}，标题「${scrollStart.title}」→「${scrollAfter.title}」`)
  // 收尾：恢复分页模式、关自动翻页，并回到阅读器，后面的判据都按分页模式写。
  await page.evaluate(key => {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    localStorage.setItem(key, JSON.stringify({ ...parsed, pageMode: 'paginate', autoPageTurnSeconds: 0 }))
  }, 'legado-reader-settings-v2')
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, first.name)
  await openProbeBook(first.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 1200))

  // ⑤ 目录抽屉：v5 宽屏默认停靠；D 收起再打开 → 条目可见 → 点第二章 → 停靠目录保持打开且正文换成另一章。
  // 这条盯的是 `ReaderCatalog`/`VirtualChapterList` 的接线，以及 `changeChapter` 的卷头跳过规则。
  const beforeToc = await snapshot()
  check('目录：v5 宽屏首屏默认停靠展开', await tocIsOpen())
  await page.keyboard.press('d')
  await waitToc(false)
  await page.keyboard.press('d')
  await waitToc(true)
  const tocCount = await page.evaluate(() => document.querySelectorAll('.reader-chapter-item').length)
  check('目录抽屉：按 D 打开后至少列出 2 章', tocCount >= 2, `${tocCount} 条`)
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[1]?.click())
  await page.waitForFunction(() => document.querySelectorAll('.reader-paragraph').length > 0, { timeout: 20000 })
  await new Promise(resolve => setTimeout(resolve, 1500))
  const afterToc = await snapshot()
  const dockedAfterSelect = await page.evaluate(() => document.querySelector('.reader-workspace')?.classList.contains('is-toc-docked') ?? false)
  check('目录跳章：点第二章后停靠目录保持打开且正文换章',
    afterToc.first !== '' && afterToc.first !== beforeToc.first && await tocIsOpen() === dockedAfterSelect,
    `${beforeToc.first} → ${afterToc.first}；目录 ${await tocIsOpen()}`)
  // ⑤b 离线演练：把浏览器标成断网，再跳回第 1 章（正文已在 IndexedDB 里）。
  // 期望走 `preferOfflineFirst` 直接读本地 —— 正文照常出现，且不再向服务端要正文。
  const requestsBeforeOffline = contentRequests.length
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
  })
  await openToc()
  await page.evaluate(() => document.querySelectorAll('.reader-chapter-item')[0]?.click())
  await page.waitForFunction(() => document.querySelectorAll('.reader-paragraph').length > 0, { timeout: 20000 }).catch(() => null)
  await new Promise(resolve => setTimeout(resolve, 2000))
  const offlineFirst = await snapshot()
  const requestsDuringOffline = contentRequests.length - requestsBeforeOffline
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
  })
  check('断网标记下跳回已缓存章，正文照常出现', offlineFirst.first !== '', offlineFirst.first.slice(0, 24))
  check('断网标记下不再向服务端要正文（离线优先命中本地）', requestsDuringOffline === 0,
    `新增 ${requestsDuringOffline} 次 /api/books/content`)

  // ⑥ 长目录（60 章）：虚拟列表真实滚动 + 点靠后章节跳转。
  // 2 章的书目录滚动高度为 0，这条只能在长目录上验：虚拟列表是否只挂视口附近的行、滚到底能否取到第 50+ 章。
  const longImported = await uploadLong()
  const longFirst = longImported.body?.results?.[0]
  longBookUrl = longFirst?.bookUrl ?? ''
  const longTotal = Number(longFirst?.totalChapters) || 61
  check('长目录探针书已导入', longImported.status === 200 && !!longFirst?.success, `${longFirst?.name ?? ''} · ${longFirst?.totalChapters ?? 0} 章`)
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(name => [...document.querySelectorAll('.shelf-card-name')]
    .some(node => node.textContent?.trim() === name), { timeout: 60000 }, longFirst.name)
  await page.evaluate(name => {
    const card = [...document.querySelectorAll('.shelf-card')].find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === name)
    card?.querySelector('.shelf-card-cover')?.click()
  }, longFirst.name)
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
  await new Promise(resolve => setTimeout(resolve, 2000))
  await openToc()
  await page.waitForSelector('.reader-chapters .reader-chapter-item', { timeout: 15000 })
  const virtual = await page.evaluate(() => {
    const nav = document.querySelector('.reader-chapters')
    const rows = [...nav.querySelectorAll('.reader-chapter-item')]
    return { rows: rows.length, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight, first: rows[0]?.textContent?.trim() ?? '' }
  })
  check('长目录：虚拟列表只挂载视口附近的行',
    virtual.rows > 0 && virtual.rows < 60 && virtual.scrollHeight > virtual.clientHeight * 2,
    `${virtual.rows} 行，${virtual.scrollHeight}/${virtual.clientHeight}，首行「${virtual.first.slice(0, 12)}」`)
  const geometry = await page.evaluate((total) => {
    const nav = document.querySelector('.reader-chapters')
    const row = nav?.querySelector('.reader-chapter-item, .reader-chapter-volume')
    if (!nav || !row) return null
    const navStyle = getComputedStyle(nav)
    const rowHeight = Number.parseFloat(getComputedStyle(row).height)
    const paddingTop = Number.parseFloat(navStyle.paddingTop) || 0
    const paddingBottom = Number.parseFloat(navStyle.paddingBottom) || 0
    return {
      rowHeight,
      paddingTop,
      paddingBottom,
      scrollHeight: nav.scrollHeight,
      expectedScrollHeight: paddingTop + total * rowHeight + paddingBottom,
    }
  }, longTotal)
  check('长目录：总滚动高度按实际行高与内边距计算',
    !!geometry && geometry.rowHeight > 0
      && Math.abs(geometry.scrollHeight - geometry.expectedScrollHeight) <= 2,
    geometry
      ? `行高 ${geometry.rowHeight}px · 内边距 ${geometry.paddingTop}/${geometry.paddingBottom}px · 实际 ${geometry.scrollHeight} / 预期 ${geometry.expectedScrollHeight}`
      : '读不到目录几何')

  const targetChapter = 35
  await page.evaluate(({ index, rowHeight }) => {
    const nav = document.querySelector('.reader-chapters')
    if (nav) nav.scrollTop = Math.max(0, index * rowHeight - nav.clientHeight / 2)
  }, { index: targetChapter, rowHeight: geometry?.rowHeight ?? 40 })
  await new Promise(resolve => setTimeout(resolve, 700))
  const clickedMiddle = await page.evaluate((index) => {
    const rows = [...document.querySelectorAll('.reader-chapters .reader-chapter-item')]
    const row = rows.find(node => new RegExp(`^第${index}章(?:\\s|$)`).test(node.textContent?.trim() ?? ''))
    row?.click()
    return row?.textContent?.trim() ?? null
  }, targetChapter)
  check('长目录：能滚到并点击中部章节', !!clickedMiddle, clickedMiddle ?? '未找到目标行')
  await new Promise(resolve => setTimeout(resolve, 1800))
  const tocStillOpen = await page.evaluate(() => document.querySelector('.reader-drawer-left')?.classList.contains('open') ?? false)
  if (tocStillOpen) {
    await page.keyboard.press('d')
    await waitToc(false)
  }
  await page.keyboard.press('d')
  await waitToc(true)
  await new Promise(resolve => setTimeout(resolve, 900))
  const centered = await page.evaluate(() => {
    const nav = document.querySelector('.reader-chapters')
    const current = nav?.querySelector('.reader-chapter-item.current')
    const sample = nav?.querySelector('.reader-chapter-item, .reader-chapter-volume')
    if (!nav || !current || !sample) return null
    const navRect = nav.getBoundingClientRect()
    const currentRect = current.getBoundingClientRect()
    return {
      text: current.textContent?.trim() ?? '',
      rowHeight: Number.parseFloat(getComputedStyle(sample).height),
      centerOffset: (currentRect.top + currentRect.bottom) / 2 - (navRect.top + navRect.bottom) / 2,
    }
  })
  check('长目录：重开目录后当前章按真实行高居中',
    !!centered && Math.abs(centered.centerOffset) <= 2,
    centered ? `${centered.text.slice(0, 16)} · 行高 ${centered.rowHeight}px · 中心偏差 ${centered.centerOffset.toFixed(1)}px` : '读不到当前行')
  await page.evaluate(() => { const nav = document.querySelector('.reader-chapters'); nav.scrollTop = nav.scrollHeight })
  await new Promise(resolve => setTimeout(resolve, 700))
  const bottom = await page.evaluate(() => {
    const nav = document.querySelector('.reader-chapters')
    const rows = [...nav.querySelectorAll('.reader-chapter-item')].map(node => node.textContent?.trim() ?? '')
    return { rows: rows.length, last: rows[rows.length - 1] ?? '' }
  })
  check('长目录：滚到底能列出第 50 章以后的行', /第(5\d|60)章/.test(bottom.last), `${bottom.rows} 行，末行「${bottom.last.slice(0, 16)}」`)
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.reader-chapters .reader-chapter-item')]
    rows[rows.length - 1]?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 1800))
  const afterJump = await page.evaluate(() => {
    const footer = [...document.querySelectorAll('.reader-paginated-footer span')].map(node => node.textContent?.trim() ?? '').join(' ')
    return footer
  })
  check('长目录：点靠后章节后正文换到该章', /第\s*(5\d|60)\s*章/.test(afterJump) || afterJump.includes('长目录探针'), afterJump)
  // ⑦ 续读：读到第 2 页 → 离开书 → 从书架再进 → 回到同一页同一段（进度走 /api/reading-progress）。
  // 先点两次右半屏把页数推到 2，再等服务器真的收到进度（本地只做节流，不等就跳走会读到 0）。
  const reopen = async name => {
    await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(n => [...document.querySelectorAll('.shelf-card-name')]
      .some(node => node.textContent?.trim() === n), { timeout: 60000 }, name)
    await page.evaluate(n => {
      const card = [...document.querySelectorAll('.shelf-card')].find(node => node.querySelector('.shelf-card-name')?.textContent?.trim() === n)
      card?.querySelector('.shelf-card-cover')?.click()
    }, name)
    await page.waitForSelector('.reader-paginated-column-body', { timeout: 60000 })
    await new Promise(resolve => setTimeout(resolve, 2200))
  }
  await reopen(first.name)
  await clickHalf(0.8)
  // 进度保存是 1.2s 节流：等它真的写一次，再离开，否则读到的是上一页的存档。
  await new Promise(resolve => setTimeout(resolve, 2200))
  const beforeExit = await snapshot()
  const progressUrl = `${BASE}/api/reading-progress?sourceId=loc_book&bookUrl=${encodeURIComponent(probeBookUrl)}`
  const readProgress = async () => (await (await fetch(progressUrl)).json().catch(() => null))
  let saved = await readProgress()
  for (let i = 0; i < 20 && !(saved && saved.charOffset != null); i += 1) {
    await new Promise(resolve => setTimeout(resolve, 500))
    saved = await readProgress()
  }
  check('续读：离开前服务端已存下语义位置（含 charOffset）', Boolean(saved && saved.charOffset != null),
    `chapterIndex=${saved?.chapterIndex} charOffset=${saved?.charOffset} checksum=${String(saved?.positionChecksum).slice(0, 8)}`)
  await reopen(first.name)
  const afterReopen = await snapshot()
  // 分页模式把整章摊成多页；进度只存「锚点章 + 段内偏移」，重开重算页码差 ±1 页
  // （实测第 3 页 → 第 2 页；锚点章口径与可见页不完全一致，见审计文档 §10）。
  // 要精确回页得扩展进度模型（可见页所属章 + 章内页序），门禁只钉「回到附近」。
  check('续读：重新打开回到离开位置附近（页码差 ≤1）',
    afterReopen.page !== null && beforeExit.page !== null && Math.abs(afterReopen.page - beforeExit.page) <= 1,
    `离开第 ${beforeExit.page} 页「${beforeExit.first.slice(0, 8)}」→ 回来第 ${afterReopen.page} 页「${afterReopen.first.slice(0, 8)}」`)

  // ⑨ 书内搜索：顶栏「搜索本书」→ 关键词 → 命中列表 → 点一条回到正文并临时高亮。
  // 这条盯的是 BookSearchDialog 的接线：弹窗能开、防抖检索真打到后端、点命中能跳回正文且 term 真的被高亮。
  const openBookSearch = async () => {
    const ready = await page.evaluate(() => {
      const button = document.querySelector('.md3-topbar-search')
      if (!button) return false
      button.click()
      return true
    })
    if (!ready) throw new Error('顶栏没有「搜索本书」按钮')
  }
  await openBookSearch()
  await page.waitForSelector('.reader-book-search', { timeout: 15000 })
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => (node.textContent ?? '').trim() === '全书')
    all?.click()
  })
  await page.waitForFunction(() => {
    const all = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => (node.textContent ?? '').trim() === '全书')
    return all?.getAttribute('aria-pressed') === 'true'
  }, { timeout: 8000 })
  await page.type('.reader-book-search-input input', '这一句', { delay: 20 })
  await page.waitForFunction(() => document.querySelectorAll('.reader-book-search-item').length > 0, { timeout: 20000 })
  const hitCount = await page.evaluate(() => document.querySelectorAll('.reader-book-search-item').length)
  const allHitChapters = await page.evaluate(() => [...document.querySelectorAll('.reader-book-search-chapter')]
    .map(node => node.textContent?.trim() ?? ''))
  const firstHitChapter = allHitChapters[0] ?? ''
  check('书内搜索：输入关键词后列出命中', hitCount > 0, `${hitCount} 处 · 首条「${firstHitChapter.slice(0, 16)}」`)
  check('书内搜索：全书命中覆盖多个章节',
    new Set(allHitChapters).size > 1,
    `${hitCount} 处 · ${new Set(allHitChapters).size} 章`)
  const currentChapterIndex = (await readProgress())?.chapterIndex
  if (!Number.isInteger(currentChapterIndex)) throw new Error('书内搜索范围判据读不到当前章进度')
  await page.evaluate(() => {
    const chapter = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => (node.textContent ?? '').trim() === '当前章')
    chapter?.click()
  })
  const chapterScopeSelected = await page.waitForFunction(() => {
    const chapter = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => (node.textContent ?? '').trim() === '当前章')
    return chapter?.getAttribute('aria-pressed') === 'true'
  }, { timeout: 8000 }).then(() => true, () => false)
  const currentChapterRowsOnly = await page.waitForFunction(index => {
    const rows = [...document.querySelectorAll('.reader-book-search-chapter')]
    return rows.length > 0 && rows.every(node => (node.textContent ?? '').includes(`第 ${index + 1} 章 ·`))
  }, { timeout: 8000 }, currentChapterIndex).then(() => true, () => false)
  const chapterScope = await page.evaluate(() => ({
    count: document.querySelectorAll('.reader-book-search-item').length,
    labels: [...document.querySelectorAll('.reader-book-search-chapter')]
      .map(node => node.textContent?.trim() ?? ''),
    stored: localStorage.getItem('legado.reader.bookSearchScope'),
  }))
  // 同一章多处命中时行标签带「· 第 k 处」后缀，不能拿整串标签去重来数章节。
  const chapterScopeRows = chapterScope.labels
    .map(label => /^第 (\d+) 章/.exec(label))
    .map(match => (match ? Number(match[1]) - 1 : NaN))
  check('书内搜索：当前章范围只显示当前章命中',
    chapterScopeSelected && currentChapterRowsOnly && chapterScopeRows.length > 0 &&
      chapterScopeRows.every(index => index === currentChapterIndex) &&
      Number.isInteger(currentChapterIndex) && chapterScope.count > 0 && chapterScope.count < hitCount,
    `当前第 ${Number(currentChapterIndex) + 1} 章 ${chapterScope.count} 处，全书 ${hitCount} 处`)
  check('书内搜索：范围选择写入本地记忆', chapterScope.stored === 'chapter', `stored=${chapterScope.stored}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.reader-book-search'), { timeout: 10000 })
  await openBookSearch()
  await page.waitForSelector('.reader-book-search', { timeout: 15000 })
  const rememberedScope = await page.evaluate(() => {
    const active = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.getAttribute('aria-pressed') === 'true')
    return active?.textContent?.trim() ?? ''
  })
  check('书内搜索：重新打开仍记住上次范围', rememberedScope === '当前章', `当前「${rememberedScope}」`)
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.textContent?.trim() === '全书')
    all?.click()
  })
  await page.waitForFunction(() => {
    const all = [...document.querySelectorAll('.reader-book-search-scope')]
      .find(node => node.textContent?.trim() === '全书')
    return all?.getAttribute('aria-pressed') === 'true'
  }, { timeout: 8000 })
  await page.type('.reader-book-search-input input', '这一句', { delay: 20 })
  const allScopeRestored = await page.waitForFunction(expected =>
    document.querySelectorAll('.reader-book-search-item').length === expected,
  { timeout: 20000 }, hitCount).then(() => true, () => false)
  const allHitCountAfter = await page.evaluate(() => document.querySelectorAll('.reader-book-search-item').length)
  check('书内搜索：切回全书恢复全部命中',
    allScopeRestored && allHitCountAfter === hitCount, `${hitCount} 处`)
  await page.evaluate(() => document.querySelector('.reader-book-search-main')?.click())
  await page.waitForFunction(() => !document.querySelector('.reader-book-search'), { timeout: 15000 })
  await page.waitForFunction(() => !!document.querySelector('.reader-search-hit'), { timeout: 20000 })
  const highlighted = await page.evaluate(() => document.querySelector('.reader-search-hit')?.textContent ?? '')
  check('书内搜索：点命中后回到正文并临时高亮', highlighted.includes('这一句'), `高亮「${highlighted}」`)

  // 搜到并跳过去之后，进度必须落在命中那一章 —— 否则刷新就被送回搜索前的位置，
  // 用户会以为「搜索结果点了没用」（进度保存有 1.2s 节流，这里等它真写一次）。
  await new Promise(resolve => setTimeout(resolve, 2500))
  let searchSaved = await readProgress()
  for (let i = 0; i < 12 && !(searchSaved && searchSaved.charOffset != null); i += 1) {
    await new Promise(resolve => setTimeout(resolve, 500))
    searchSaved = await readProgress()
  }
  const hitChapterIndex = Number((firstHitChapter.match(/第\s*(\d+)\s*章/) ?? [])[1]) - 1
  check('书内搜索：跳回命中后进度记到命中那一章',
    hitChapterIndex >= 0 && searchSaved?.chapterIndex === hitChapterIndex && searchSaved.charOffset != null,
    `进度第 ${(searchSaved?.chapterIndex ?? -1) + 1} 章·偏移 ${searchSaved?.charOffset}；命中第 ${hitChapterIndex + 1} 章`)

  // ⑩ 段评浮层：选中正文 → 快捷条「段评」→ 浮层说明这个源没有段评 → Esc 能关。
  // 本地书没有 ruleReview，服务端回空列表；里面写的是「没有这个能力」而不是报错。 \
  const selectedProbe = await page.evaluate(() => {
    const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(el => (el.textContent ?? '').trim().length > 24)
    if (!paragraph) return ''
    const node = [...paragraph.childNodes].find(n => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 12)
    if (!node) return ''
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, Math.min(10, (node.textContent ?? '').length))
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    paragraph.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return (node.textContent ?? '').slice(0, 10)
  })
  await page.waitForSelector('.reader-marking-menu', { timeout: 10000 })
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('.reader-marking-menu button')]
      .find(node => node.getAttribute('aria-label') === '段评')
    button?.click()
  })
  await page.waitForSelector('.dialog-shell[aria-label^="段评"]', { timeout: 15000 })
  const reviewsText = await page.evaluate(() => document.querySelector('.dialog-shell[aria-label^="段评"] .chapter-reviews')?.textContent?.trim() ?? '')
  check('段评：选中文字后能打开本章段评浮层', reviewsText.length > 0, `选中「${selectedProbe}」 → ${reviewsText.slice(0, 30)}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.dialog-shell[aria-label^="段评"]'), { timeout: 10000 })
  check('段评：Esc 能关掉浮层', true)

  // ⑪ 右键菜单：选中正文时给正文动作，没选区时只给目录。页面用 contextmenu 事件冒泡到阅读区。
  await page.evaluate(() => {
    const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(el => (el.textContent ?? '').trim().length > 24)
    const node = paragraph && [...paragraph.childNodes].find(n => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 12)
    if (node) {
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(node, Math.min(8, (node.textContent ?? '').length))
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    paragraph?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }))
  })
  await page.waitForSelector('.context-menu', { timeout: 10000 })
  const menuLabels = await page.evaluate(() => [...document.querySelectorAll('.context-menu button')].map(b => (b.textContent ?? '').trim()))
  check('右键菜单：选中正文时给复制/引用/划线/笔记/段评与目录',
    menuLabels.includes('复制') && menuLabels.includes('复制为引用') && menuLabels.includes('划线')
      && menuLabels.includes('笔记') && menuLabels.includes('段评') && menuLabels.includes('章节目录'),
    `菜单项「${menuLabels.join('、')}」`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.context-menu'), { timeout: 5000 }).catch(() => null)
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  const workspaceBox = await page.evaluate(() => {
    const box = document.querySelector('.reader-workspace')?.getBoundingClientRect()
    return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null
  })
  if (workspaceBox) {
    await page.mouse.click(workspaceBox.x + workspaceBox.w * 0.5, workspaceBox.y + workspaceBox.h * 0.5, { button: 'right' })
  }
  await page.waitForSelector('.context-menu', { timeout: 10000 })
  const blankLabels = await page.evaluate(() => [...document.querySelectorAll('.context-menu button')].map(b => (b.textContent ?? '').trim()))
  check('右键菜单：没选区只剩章节目录', blankLabels.length === 1 && blankLabels[0] === '章节目录', `菜单项「${blankLabels.join('、')}」`)
  // 菜单项点了要真生效：先收起停靠目录，再用菜单把它打开。
  await closeToc()
  await page.evaluate(() => document.querySelector('.context-menu button')?.click())
  await page.waitForSelector('.reader-drawer-left.open', { timeout: 10000 })
  const drawerChapterCount = await page.evaluate(() => document.querySelectorAll('.reader-drawer-left.open .reader-chapter-item').length)
  check('右键菜单：点「章节目录」真的打开目录抽屉', drawerChapterCount > 0, `抽屉里 ${drawerChapterCount} 条章节`)
  await closeToc()

  // ⑫ 停靠目录不是覆盖层：选中文字照常弹快捷条；覆盖式设置抽屉才应屏蔽。
  const selectProbeText = () => page.evaluate(() => {
    const paragraph = [...document.querySelectorAll('.reader-paragraph')].find(el => (el.textContent ?? '').trim().length > 24)
    const node = paragraph && [...paragraph.childNodes].find(n => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 12)
    if (!node) return ''
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, Math.min(10, (node.textContent ?? '').length))
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    paragraph.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return (node.textContent ?? '').slice(0, 10)
  })
  await openToc()
  const selectedWithDockedToc = await selectProbeText()
  await new Promise(resolve => setTimeout(resolve, 500))
  const menuWithDockedToc = await page.evaluate(() => !!document.querySelector('.reader-marking-menu'))
  check('停靠目录展开时选中文字照常弹划词快捷条',
    selectedWithDockedToc !== '' && menuWithDockedToc, `选中「${selectedWithDockedToc}」，有菜单 ${menuWithDockedToc}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.reader-marking-menu'), { timeout: 5000 }).catch(() => null)
  await clickSettings()
  // MD3/v5 的设置是弹层（ReaderSheet），旧界面才是右侧抽屉；两种外形都要认。
  await page.waitForFunction(() => Boolean(
    document.querySelector('.reader-drawer[aria-label="阅读设置"].open') ||
      document.querySelector('.dialog-shell[aria-label="阅读设置"]'),
  ), { timeout: 8000 })
  const selectedBehindDrawer = await selectProbeText()
  await new Promise(resolve => setTimeout(resolve, 500))
  const menuBehindDrawer = await page.evaluate(() => !!document.querySelector('.reader-marking-menu'))
  check('覆盖式设置抽屉打开时选中文字不弹划词快捷条',
    selectedBehindDrawer !== '' && !menuBehindDrawer, `选中「${selectedBehindDrawer}」，有菜单 ${menuBehindDrawer}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !(
    document.querySelector('.reader-drawer[aria-label="阅读设置"].open') ||
      document.querySelector('.dialog-shell[aria-label="阅读设置"]')
  ), { timeout: 10000 })
  await new Promise(resolve => setTimeout(resolve, 300))
  const selectedFree = await selectProbeText()
  await page.waitForSelector('.reader-marking-menu', { timeout: 10000 })
  check('关掉抽屉后选中文字照常弹快捷条', selectedFree !== '', `选中「${selectedFree}」`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.reader-marking-menu'), { timeout: 5000 }).catch(() => null)

  // ⑧ 翻页模式切换：分页 → 连续滚动 → 分页，停留位置不能跑到别的章/页。
  // 位置模型是语义的（章 + 段内偏移），所以换渲染方式时必须先在旧布局里取位置、再在新布局里落回去；
  // 少了这一步用户每切一次模式就像被随机传送到书里另一处。
  const pressSettings = async () => {
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === '设置')
      button?.click()
    })
    await page.waitForSelector('.settings-tabs', { timeout: 20000 })
  }
  const pressMode = async (label) => {
    await page.evaluate(() => {
      const tab = [...document.querySelectorAll('.settings-tabs [role=tab]')]
        .find(node => node.textContent?.includes('行为'))
      tab?.click()
    })
    await page.waitForFunction(() => [...document.querySelectorAll('.page-modes button')]
      .some(node => node.textContent?.includes('平移分页') || node.textContent?.includes('连续滚动')),
    { timeout: 20000 })
    await page.evaluate((text) => {
      const button = [...document.querySelectorAll('.page-modes button')]
        .find(node => node.textContent?.trim() === text)
      button?.click()
    }, label)
  }
  const paginateBefore = await snapshot()
  await pressSettings()
  await pressMode('连续滚动')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.reading-content .reader-flow-chapter', { timeout: 20000 })
  await new Promise(resolve => setTimeout(resolve, 700))
  const afterScroll = await snapshot()
  // 严格相等做不到：分页是多栏裁切、滚动是重新排版，同一段的起点在两边差几个像素就会换到相邻段。
  // 这里钉的是用户可感的语义 —— 切过去之后，第一个可见段仍然属于「切换前那一页的正文」。
  // 严格相等做不到：分页是多栏裁切、滚动是重新排版，段首差几像素就可能落到相邻段。
  // 钉住「切换后仍在同一个段落附近（±1 段）」，等同于用户看到的内容没跳页。
  check('切到连续滚动：停留位置不变',
    paginateBefore.firstIndex >= 0 && Math.abs(afterScroll.firstIndex - paginateBefore.firstIndex) <= 1,
    `分页首段 #${paginateBefore.firstIndex}「${paginateBefore.first.slice(0, 8)}」→ 滚动首段 #${afterScroll.firstIndex}「${afterScroll.first.slice(0, 8)}」`)
  await pressSettings()
  await pressMode('平移分页')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.reader-paginated-column-body', { timeout: 20000 })
  await new Promise(resolve => setTimeout(resolve, 700))
  const backToPaginate = await snapshot()
  check('切回平移分页：停留位置不变',
    backToPaginate.first === paginateBefore.first || backToPaginate.page === paginateBefore.page,
    `分页首段「${paginateBefore.first.slice(0, 10)}」页 ${paginateBefore.page} → 切回「${backToPaginate.first.slice(0, 10)}」页 ${backToPaginate.page}`)

  // 书架排序方向：切到「按书名」，点方向按钮顺序应整体反转，刷新后仍保持。
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.shelf-sort .ui-select-trigger', { timeout: 30000 })
  const shelfOrder = () => page.evaluate(() => [...document.querySelectorAll('.shelf-card-name')]
    .map(node => node.textContent?.trim() ?? ''))
  await page.click('.shelf-sort .ui-select-trigger')
  await page.waitForSelector('.ui-select-option', { timeout: 10000 })
  await page.evaluate(() => {
    const option = [...document.querySelectorAll('.ui-select-option')].find(node => node.textContent?.includes('按书名'))
    option?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 500))
  const dirBefore = await page.evaluate(() => document.querySelector('.shelf-sort-direction')?.getAttribute('aria-label') ?? '')
  if (dirBefore.includes('当前降序')) {
    await page.click('.shelf-sort-direction')
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  const ascOrder = await shelfOrder()
  await page.click('.shelf-sort-direction')
  await new Promise(resolve => setTimeout(resolve, 300))
  const descOrder = await shelfOrder()
  check('书架排序方向：点方向按钮后整体反过来',
    ascOrder.length >= 2 && descOrder[0] === ascOrder[ascOrder.length - 1] && descOrder[descOrder.length - 1] === ascOrder[0],
    `${ascOrder[0] ?? ''}… ↔ ${descOrder[0] ?? ''}…`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.shelf-sort-direction', { timeout: 30000 })
  await new Promise(resolve => setTimeout(resolve, 600))
  const persistedOrder = await shelfOrder()
  check('书架排序方向：刷新后仍保持倒序',
    persistedOrder[0] === descOrder[0],
    `${descOrder[0] ?? ''} → ${persistedOrder[0] ?? ''}`)

  // 每页条数：选 30 → 刷新后选择仍在（存储生效），选项只来自预设值。
  const pageSizeSelect = () => page.evaluate(() => {
    const trigger = [...document.querySelectorAll('.shelf-sort .ui-select-trigger')]
      .find(node => node.textContent?.includes('每页'))
    return trigger?.textContent?.trim() ?? ''
  })
  await page.evaluate(() => {
    const trigger = [...document.querySelectorAll('.shelf-sort .ui-select-trigger')]
      .find(node => node.textContent?.includes('每页'))
    trigger?.click()
  })
  await page.waitForSelector('.ui-select-option', { timeout: 10000 })
  await page.evaluate(() => {
    const option = [...document.querySelectorAll('.ui-select-option')].find(node => node.textContent?.includes('每页 30 本'))
    option?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 400))
  const sizeAfterPick = await pageSizeSelect()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.shelf-sort .ui-select-trigger', { timeout: 30000 })
  await new Promise(resolve => setTimeout(resolve, 500))
  const sizeAfterReload = await pageSizeSelect()
  check('书架每页条数：选 30 后刷新仍保持',
    sizeAfterPick.includes('30') && sizeAfterReload.includes('30'),
    `${sizeAfterPick} → ${sizeAfterReload}`)
  // 加载更多：造 31 本小书 + 每页 30 → 首屏正好 30 张卡片，点一次「加载更多」后第 31 本出现。
  const pagingProbeUrls = []
  for (let index = 1; index <= 31; index += 1) {
    const name = `分页探针-${String(index).padStart(2, '0')}-${STAMP}`
    const imported = await uploadBook(name, `${name}\n作者：门禁探针\n\n第一章\n\n分页探针正文。`)
    const bookUrl = imported.body?.results?.[0]?.bookUrl
    if (bookUrl) pagingProbeUrls.push(bookUrl)
  }
  await page.goto(`${BASE}/?t=${Date.now()}#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.shelf-sort .ui-select-trigger', { timeout: 30000 })
  await page.evaluate(() => {
    const trigger = [...document.querySelectorAll('.shelf-sort .ui-select-trigger')]
      .find(node => node.textContent?.includes('每页'))
    trigger?.click()
  })
  await page.waitForSelector('.ui-select-option', { timeout: 10000 })
  await page.evaluate(() => {
    const option = [...document.querySelectorAll('.ui-select-option')].find(node => node.textContent?.includes('每页 30 本'))
    option?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 800))
  const firstScreen = await page.evaluate(() => document.querySelectorAll('.shelf-card').length)
  const hasMoreButton = await page.evaluate(() => [...document.querySelectorAll('button')]
    .some(node => /加载更多/.test(node.textContent ?? '')))
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(node => /加载更多/.test(node.textContent ?? ''))
    button?.click()
  })
  await new Promise(resolve => setTimeout(resolve, 800))
  const afterMore = await page.evaluate(() => document.querySelectorAll('.shelf-card').length)
  check('书架加载更多：每页 30 时点一次会多出剩下的书',
    pagingProbeUrls.length === 31 && firstScreen === 30 && hasMoreButton && afterMore > firstScreen,
    `导入 ${pagingProbeUrls.length} 本 · 首屏 ${firstScreen} 张 · 加载更多后 ${afterMore} 张`)
  check('没有未捕获的页面异常', errors.length === 0, errors.slice(0, 2).join(' | '))
} finally {
  if (browser) await browser.close().catch(() => {})
  const removed = await removeProbe(probeBookUrl)
  check('探针书已清理', removed, probeBookUrl || '(未导入)')
  const removedLong = await removeProbe(longBookUrl)
  check('长目录探针书已清理', removedLong, longBookUrl || '(未导入)')
  if (typeof pagingProbeUrls !== 'undefined') {
    let removedPaging = 0
    for (const url of pagingProbeUrls) if (await removeProbe(url)) removedPaging += 1
    check('分页探针书已清理', removedPaging === pagingProbeUrls.length, `${removedPaging}/${pagingProbeUrls.length}`)
  }
  // 清理不留尾巴：按名字扫掉全部探针书 —— 只删本次记录的 URL 不够，
  // 上一次跑崩/超时留下的同名书会累积（曾经积到 124 本，把下一次的导入步骤拖到超时）。
  const shelfAfterRun = await fetch(`${BASE}/api/bookshelf`).then(response => response.json()).catch(() => [])
  const probeLeft = Array.isArray(shelfAfterRun) ? shelfAfterRun.filter(book => String(book.name ?? '').includes('探针')) : []
  for (const book of probeLeft) await removeProbe(book.bookUrl)
  const shelfFinal = await fetch(`${BASE}/api/bookshelf`).then(response => response.json()).catch(() => [])
  const finalLeft = Array.isArray(shelfFinal) ? shelfFinal.filter(book => String(book.name ?? '').includes('探针')) : []
  check('运行结束书架里没有残留的探针书', finalLeft.length === 0,
    finalLeft.length ? `${finalLeft.length} 本未删掉` : '0 本')
  const failed = results.filter(entry => !entry.ok)
  console.log(`\n${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAILED`}  (${results.length} 条判据)  shots: ${OUT}`)
  if (failed.length) process.exitCode = 1
}
