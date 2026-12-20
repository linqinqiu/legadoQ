import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'
import puppeteer, {
  type Browser,
  type ElementHandle,
  type HTTPRequest,
  type Page,
} from 'puppeteer-core'

const SOURCES = [
  {
    id: 'https://a.example',
    name: '甲源',
    url: 'https://a.example',
    enabled: true,
    isJsSource: false,
    hasLogin: false,
    hasRules: true,
    updatedAt: 1,
    version: 1,
  },
  {
    id: 'https://b.example',
    name: '乙源',
    url: 'https://b.example',
    enabled: true,
    isJsSource: false,
    hasLogin: false,
    hasRules: true,
    updatedAt: 1,
    version: 1,
  },
  {
    id: 'https://disabled.example',
    name: '停用源',
    url: 'https://disabled.example',
    enabled: false,
    isJsSource: false,
    hasLogin: false,
    hasRules: true,
    updatedAt: 1,
    version: 1,
  },
  {
    id: 'https://norules.example',
    name: '无规则源',
    url: 'https://norules.example',
    enabled: true,
    isJsSource: false,
    hasLogin: false,
    hasRules: false,
    updatedAt: 1,
    version: 1,
  },
]

const BOOK = {
  sourceId: 'https://a.example',
  bookUrl: 'https://book.example/1',
  name: '链接测试书',
  tocUrl: 'https://book.example/1/toc',
  lastReadAt: 1,
  cachedChapters: 0,
  totalChapters: 0,
  cacheState: 'idle',
  completed: false,
}

type SourceMode = 'delayed-ready' | 'fail-once' | 'empty'

type Gate = {
  promise: Promise<void>
  resolve: () => void
}

function createGate(): Gate {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

type Harness = {
  mode: SourceMode
  sourceRequests: number
  importBodies: unknown[]
  importOutcome: 'added' | 'existing'
  sourceGate?: Gate
  delayImport?: boolean
  importGate?: Gate
  importAborted?: number
}

function findChrome(): string {
  const candidates = [
    process.env.CHROME_BIN,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((candidate): candidate is string => Boolean(candidate))
  const executable = candidates.find(candidate => existsSync(candidate))
  assert.ok(
    executable,
    `找不到 Chrome/Edge，可通过 CHROME_BIN 指定浏览器。已检查：${candidates.join(', ')}`,
  )
  return executable
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

async function startVite(port: number): Promise<ChildProcess> {
  const vite = path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js')
  assert.ok(existsSync(vite), `找不到 Vite：${vite}`)
  const child = spawn(
    process.execPath,
    [vite, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let output = ''
  child.stdout?.on('data', chunk => { output += String(chunk) })
  child.stderr?.on('data', chunk => { output += String(chunk) })
  const baseUrl = `http://127.0.0.1:${port}`
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Vite 提前退出（${child.exitCode}）：\n${output}`)
    }
    try {
      const response = await fetch(baseUrl)
      if (response.ok) return child
    } catch {
      // Vite 还在启动。
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  child.kill()
  throw new Error(`Vite 未在预期时间内启动：\n${output}`)
}

async function respondJson(
  request: HTTPRequest,
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
) {
  await request.respond({
    status,
    contentType: 'application/json',
    headers,
    body: JSON.stringify(value),
  })
}

async function handleRequest(request: HTTPRequest, harness: Harness) {
  const url = new URL(request.url())
  const method = request.method()

  if (url.pathname === '/healthz') {
    return respondJson(request, 200, { version: '0.2.42', rev: 'rev-e2e', sha: 'e2e' })
  }
  if (url.pathname === '/brand') {
    return respondJson(request, 200, {
      name: 'legadoQ',
      displayName: 'legadoQ',
      shortName: 'legadoQ',
      themeColor: '#2f6b54',
      hasIcon: false,
      builtinName: 'legadoQ',
    })
  }
  if (url.pathname === '/api/about/update-check') {
    return respondJson(request, 200, {
      current: '0.2.42',
      latest: null,
      status: 'unavailable',
      repository: 'e2e',
    })
  }
  if (url.pathname === '/api/ui-prefs') {
    if (method === 'GET') return respondJson(request, 200, { prefs: { agreement: 'accepted' } })
    await request.respond({ status: 204, body: '' })
    return
  }
  if (url.pathname === '/api/sources') {
    const attempt = harness.sourceRequests
    harness.sourceRequests += 1
    if (harness.mode === 'delayed-ready') {
      await harness.sourceGate?.promise
      return respondJson(request, 200, SOURCES)
    }
    if (harness.mode === 'empty') return respondJson(request, 200, [])
    if (attempt === 0) {
      return respondJson(request, 500, {
        message: '目录服务暂时不可用',
        code: 'sources_unavailable',
      })
    }
    await harness.sourceGate?.promise
    return respondJson(request, 200, SOURCES)
  }
  if (url.pathname === '/api/bookshelf') {
    return respondJson(request, 200, [])
  }
  if (url.pathname === '/api/bookshelf/groups') {
    return respondJson(request, 200, [])
  }
  if (url.pathname === '/api/bookshelf/from-url' && method === 'POST') {
    harness.importBodies.push(JSON.parse(request.postData() ?? '{}'))
    if (harness.delayImport) {
      await harness.importGate?.promise
      await request.respond({
        status: 200,
        contentType: 'application/json',
        headers: { 'X-Legado-Bookshelf-Import': harness.importOutcome },
        body: JSON.stringify(BOOK),
      }).catch(() => undefined)
      return
    }
    return respondJson(request, 200, BOOK, {
      'X-Legado-Bookshelf-Import': harness.importOutcome,
    })
  }
  await request.continue()
}

async function attachMock(page: Page, harness: Harness) {
  await page.setRequestInterception(true)
  const pageErrors: Error[] = []
  page.on('pageerror', error => {
    pageErrors.push(error instanceof Error ? error : new Error(String(error)))
  })
  page.on('request', request => {
    void handleRequest(request, harness).catch(error => {
      pageErrors.push(error instanceof Error ? error : new Error(String(error)))
      void request.continue().catch(() => undefined)
    })
  })
  page.on('requestfailed', request => {
    if (new URL(request.url()).pathname === '/api/bookshelf/from-url') {
      harness.importAborted = (harness.importAborted ?? 0) + 1
    }
  })
  return pageErrors
}

async function waitForText(page: Page, text: string, timeout = 8000) {
  await page.waitForFunction(
    expected => document.body.innerText.includes(expected),
    { timeout },
    text,
  )
}

async function clickButtonByText(page: Page, text: string) {
  const handle = await page.evaluateHandle(expected => (
    Array.from(document.querySelectorAll('button'))
      .find(button => button.offsetParent !== null && button.textContent?.replace(/\s+/g, ' ').trim() === expected)
  ), text)
  const element = handle.asElement() as ElementHandle<Element> | null
  assert.ok(element, `找不到按钮：${text}`)
  await element.click()
  await handle.dispose()
}

async function openPage(browser: Browser, baseUrl: string, harness: Harness) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 900 })
  const pageErrors = await attachMock(page, harness)
  await page.goto(`${baseUrl}/#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('button.shelf-import-btn')
  await clickButtonByText(page, '从链接添加')
  await page.waitForSelector('[role="dialog"][aria-label="从链接添加书籍"]')
  return { page, pageErrors }
}

async function submitUrl(page: Page, url: string, buttonText = '匹配并加入书架') {
  const input = await page.waitForSelector('input[placeholder="https://example.com/book/123"]')
  assert.ok(input)
  await input.type(url)
  await clickButtonByText(page, buttonText)
  await page.waitForFunction(() => (
    !document.querySelector('[role="dialog"][aria-label="从链接添加书籍"]')
  ))
}

async function runLoadingKeyboardAndOutcomes(browser: Browser, baseUrl: string) {
  const harness: Harness = {
    mode: 'delayed-ready',
    sourceRequests: 0,
    importBodies: [],
    importOutcome: 'existing',
    sourceGate: createGate(),
  }
  const { page, pageErrors } = await openPage(browser, baseUrl, harness)
  try {
    await waitForText(page, '正在载入可选书源；加载完成前只能使用自动匹配')
    const loadingTrigger = await page.$('button[aria-label="选择链接导入书源"]') as
      ElementHandle<Element> | null
    assert.ok(loadingTrigger)
    assert.equal(await page.$eval(
      'button[aria-label="选择链接导入书源"]',
      (button: Element) => (button as HTMLButtonElement).disabled,
    ), true)
    harness.sourceGate?.resolve()

    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="选择链接导入书源"]')
      return button && !(button as HTMLButtonElement).disabled
    })
    await loadingTrigger.click()
    await page.waitForSelector('[role="listbox"][aria-label="选择链接导入书源"]')
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'listbox')
    const optionsText = await page.$eval(
      '[role="listbox"][aria-label="选择链接导入书源"]',
      (element: Element) => element.textContent ?? '',
    )
    assert.match(optionsText, /甲源/)
    assert.match(optionsText, /乙源/)
    assert.doesNotMatch(optionsText, /停用源|无规则源/)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => (
      document.querySelector('button[aria-label="选择链接导入书源"]')?.textContent?.includes('甲源')
    ))

    await submitUrl(page, 'https://book.example/1')
    assert.deepEqual(harness.importBodies.at(-1), {
      url: 'https://book.example/1',
      sourceId: 'https://a.example',
    })
    await waitForText(page, '《链接测试书》已在书架')

    harness.importOutcome = 'added'
    await clickButtonByText(page, '从链接添加')
    await page.waitForSelector('[role="dialog"][aria-label="从链接添加书籍"]')
    await submitUrl(page, 'https://book.example/2')
    assert.deepEqual(harness.importBodies.at(-1), {
      url: 'https://book.example/2',
    })
    await waitForText(page, '《链接测试书》已加入书架')
    assert.deepEqual(pageErrors, [])
  } finally {
    await page.close()
  }
}

async function runFailedRetry(browser: Browser, baseUrl: string) {
  const harness: Harness = {
    mode: 'fail-once',
    sourceRequests: 0,
    importBodies: [],
    importOutcome: 'added',
    sourceGate: createGate(),
  }
  const { page, pageErrors } = await openPage(browser, baseUrl, harness)
  try {
    await waitForText(page, '书源目录加载失败：目录服务暂时不可用；暂时只能自动匹配')
    await page.waitForSelector('.bookshelf-import-source-guide button')
    await page.click('.bookshelf-import-source-guide button')
    await waitForText(page, '正在载入可选书源；加载完成前只能使用自动匹配')
    harness.sourceGate?.resolve()
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="选择链接导入书源"]')
      return button && !(button as HTMLButtonElement).disabled
    })
    assert.equal(harness.sourceRequests, 2)
    assert.doesNotMatch(
      await page.$eval('body', (element: HTMLElement) => element.innerText),
      /书源目录加载失败/,
    )
    assert.deepEqual(pageErrors, [])
  } finally {
    await page.close()
  }
}

async function runReadyEmpty(browser: Browser, baseUrl: string) {
  const harness: Harness = {
    mode: 'empty',
    sourceRequests: 0,
    importBodies: [],
    importOutcome: 'added',
  }
  const { page, pageErrors } = await openPage(browser, baseUrl, harness)
  try {
    await waitForText(page, '当前没有已启用且含规则的书源；仍可尝试自动匹配')
    assert.equal(await page.$('.bookshelf-import-source-guide button'), null)
    await submitUrl(page, 'https://book.example/3')
    assert.deepEqual(harness.importBodies.at(-1), {
      url: 'https://book.example/3',
    })
    await waitForText(page, '《链接测试书》已加入书架')
    assert.deepEqual(pageErrors, [])
  } finally {
    await page.close()
  }
}

async function runImportCancel(browser: Browser, baseUrl: string) {
  const harness: Harness = {
    mode: 'delayed-ready',
    sourceRequests: 0,
    importBodies: [],
    importOutcome: 'added',
    sourceGate: createGate(),
    delayImport: true,
    importGate: createGate(),
  }
  harness.sourceGate?.resolve()
  const { page, pageErrors } = await openPage(browser, baseUrl, harness)
  try {
    const input = await page.waitForSelector('input[placeholder="https://example.com/book/123"]')
    assert.ok(input)
    await input.type('https://book.example/cancel')
    await clickButtonByText(page, '匹配并加入书架')
    await waitForText(page, '正在匹配…')
    assert.deepEqual(harness.importBodies.at(-1), {
      url: 'https://book.example/cancel',
    })

    await clickButtonByText(page, '取消匹配')
    await page.waitForFunction(() => (
      !document.querySelector('[role="dialog"][aria-label="从链接添加书籍"]')
    ))
    await page.waitForFunction(() => (
      document.body.innerText.includes('从链接添加')
    ))
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok((harness.importAborted ?? 0) >= 1, '取消后浏览器请求应被中止')

    harness.importGate?.resolve()
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.doesNotMatch(
      await page.$eval('body', element => (element as HTMLElement).innerText),
      /《链接测试书》已加入书架/,
    )
    assert.deepEqual(pageErrors, [])
  } finally {
    harness.importGate?.resolve()
    await page.close()
  }
}

async function main() {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let server: ChildProcess | null = null
  let browser: Browser | null = null
  try {
    server = await startVite(port)
    browser = await puppeteer.launch({
      executablePath: findChrome(),
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,900'],
    })
    await runLoadingKeyboardAndOutcomes(browser, baseUrl)
    console.log('PASS 加载中 → 就绪 → 键盘选源 → 已在书架 / 已加入书架')
    await runFailedRetry(browser, baseUrl)
    console.log('PASS 加载失败 → 重试 → 恢复可选书源')
    await runReadyEmpty(browser, baseUrl)
    console.log('PASS 就绪且无可用书源 → 自动匹配仍可提交')
    await runImportCancel(browser, baseUrl)
    console.log('PASS 匹配中 → 取消匹配 → 请求中止且忽略迟到响应')
  } finally {
    await browser?.close().catch(() => undefined)
    server?.kill()
  }
}

await main()
