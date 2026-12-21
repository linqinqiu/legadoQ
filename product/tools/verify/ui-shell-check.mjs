// v5 外壳 + 「皮肤」/「壁纸」浮层 + 应用内「更新日志」的界面门禁。
//
// 来历：2026-10-01 先做了「界面框架 v2」（侧栏 + 页头条 + 全宽），同日用户拍板
// 「整个应用回旧版，撤掉 v2」→ 侧栏那一套整条删除，本文件的前身 `ui-layout-check.mjs`
// 判的是"两套外壳入口集合相等"。2026-12 起 v5 成为唯一正式外壳（左侧 rail + 工作区顶栏），
// 旧 v4 的样式文件已删除，因此判据改成**当前真实结构**：
//   ① 桌面只有一个 v5 外壳：`.app-frame / .app-rail / .app-main / .app-page-header /
//      .app-page-scroll` 都在场，六个一级入口仍按同一顺序可导航，普通页只有一个滚动容器；
//   ② 「更新日志」页读的是随包的 CHANGELOG.md，结构、当前版本高亮、来源都真的在；
//   ③ 「皮肤」浮层里的自定义皮肤**真的生效**，且**完全独立**：只挂自己的 `.theme-<id>`，
//      不叠加任何内置配色，只写一个变量也不许花屏（未定义的颜色走中性基线）；
//   ④ 「我的」菜单的条目集合（用户 2026-10-03：「顶栏『我的』菜单堆太多」——
//      「更新日志」「快捷键」收进「关于」，这里按新的分法判，旧的两条要判为"不在菜单里"）；
//   ⑤ 皮肤与壁纸已经是两个浮层：各自只放自己的控件，分章规则这类杂物不许长回来。
//
// 只读界面 + 只改 localStorage 里的设置，不动任何书源/书架数据，跑完自己清干净。
// 跑法：node tools/verify/ui-shell-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT, OUT, SHOTS, BASE, launchOptions } from './env.mjs'

const require = createRequire(path.join(ROOT, 'web/package.json'))
const puppeteer = require('puppeteer-core')

const STAMP = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)
const SETTINGS_KEY = 'legado-reader-settings-v2'
const results = []
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const clickIn = (page, scope, label) => page.evaluate(({ scope, label }) => {
  const root = scope ? document.querySelector(scope) : document
  if (!root) return false
  const hit = [...root.querySelectorAll('button')].find(node => (node.textContent ?? '').trim().includes(label))
  if (!hit) return false
  hit.click()
  return true
}, { scope, label })

const clickRail = async (page, label) => {
  const clicked = await page.evaluate(label => {
    const hit = [...document.querySelectorAll('.app-rail .rail-nav button, .app-rail .rail-foot button')]
      .find(node => (node.querySelector('.rail-label')?.textContent ?? '').trim() === label)
    if (!hit) return false
    hit.click()
    return true
  }, label)
  return clicked
}

/**
 * 开「我的」菜单，并（给了 label 就）点其中一项。
 *
 * 为什么不是一句 `clickIn(..., '我的')` 加 `sleep`：这个菜单靠 `pointerdown` 判"点到外面去了"
 * 再关，而 `page.evaluate` 里的 `node.click()` 只派发 click、**不派发 pointerdown**。
 * 于是合成点击永远关不掉它 —— 上一段开着的菜单会一直挂着，下一次点「我的」就变成"反手关掉"，
 * 接着等 `.about-page` 必然超时（2026-10-04 门禁 ③ 的 FAIL 就是这么来的，不是产品坏了：
 * 同一套按钮在真鼠标下先收到 pointerdown，菜单先关，路径是通的）。
 * 所以这里每次开之前先用挡片的 click 把残留收掉，开合一律按条件等，不再用固定 sleep 猜时间。
 */
const openUserMenu = async (page, label = '') => {
  await page.evaluate(() => document.querySelector('.overlay-backdrop.is-menu')?.click())
  await page.waitForFunction(() => !document.querySelector('.header-menu-dropdown'), { timeout: 8000 }).catch(() => null)
  // 「我的」按钮是图标按钮（aria-label 带「我的」、正文为空），所以按类名点，
  // 不能再用 clickIn 按文字找 —— 那样永远找不到，报出来像是"菜单坏了"。
  const opened = await page.evaluate(() => {
    const button = document.querySelector('.header-menu-btn')
    if (!button) return false
    button.click()
    return true
  })
  if (!opened) return false
  try {
    await page.waitForSelector('.header-menu-dropdown', { timeout: 8000 })
  } catch {
    return false
  }
  if (!label) return true
  const clicked = await page.waitForFunction(
    ({ label }) => [...document.querySelectorAll('.header-menu-dropdown button')]
      .some(node => (node.textContent ?? '').trim().includes(label)),
    { timeout: 8000 }, { label },
  ).then(() => clickIn(page, '.header-menu-dropdown', label)).catch(() => false)
  return clicked
}

/** React 受控输入：必须走原生 setter + input 事件，直接改 .value 界面不认。 */
const typeInto = (page, selector, value) => page.evaluate(({ selector, value }) => {
  const el = document.querySelector(selector)
  if (!el) return false
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}, { selector, value })

/** `rgb(15, 18, 19)` 与 `#0f1213` 比一下（meta 里的色可能被归一化成 rgb）。 */
function rgbEq(computed, hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex).trim())
  if (!m) return false
  const want = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]
  const got = (String(computed).match(/\d+/g) ?? []).map(Number)
  return got.length >= 3 && got.slice(0, 3).join(',') === want.join(',')
}

let browser = null
const errors = []
try {
  browser = await puppeteer.launch(launchOptions())
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
  // 界面上的删除动作走 `window.confirm`（SkinModal.remove）：原生对话框会挂住页面 JS，
  // 不接住的话这一步要等到 protocolTimeout 才失败（不是产品坏了）。与 source-editor-check 同一处理。
  page.on('dialog', dialog => dialog.accept().catch(() => undefined))
  page.on('pageerror', error => errors.push(String(error.message)))

  // 首启协议层会挡住真实点击（它盖满整屏）。这一条门禁不判协议，直接标记为已同意；
  // agreement-check 会在跑完后清掉这个标记，所以不能假设上一条门禁留下了它。
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('legadoq-agreement-v1', new Date().toISOString()) } catch { /* 隐私模式就让它挡着 */ }
  })

  // ─────────────────────── ① 只有一套 v5 外壳 ───────────────────────
  await page.goto(`${BASE}/#library`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.app-frame', { timeout: 45000 })
  await page.waitForSelector('.app-rail', { timeout: 45000 })
  const shell = await page.evaluate(() => ({
    dataUi: document.documentElement.dataset.ui ?? '',
    frame: !!document.querySelector('.app-frame'),
    rail: !!document.querySelector('.app-rail'),
    main: !!document.querySelector('.app-main'),
    topbar: !!document.querySelector('.app-page-header'),
    scroll: !!document.querySelector('.app-page-scroll'),
    pageBar: !!document.querySelector('.page-bar'),
    htmlClass: document.documentElement.className,
    title: document.querySelector('.app-page-title')?.textContent?.trim() ?? '',
    nav: [
      ...[...document.querySelectorAll('.app-rail .rail-nav button .rail-label')]
        .map(n => (n.textContent ?? '').trim()),
      ...(() => {
        const settings = [...document.querySelectorAll('.app-rail .rail-foot button')]
          .find(n => (n.querySelector('.rail-label')?.textContent ?? '').trim() === '设置')
        return settings ? ['设置'] : []
      })(),
    ],
    railWidth: Math.round(document.querySelector('.app-rail')?.getBoundingClientRect().width ?? -1),
    headerHeight: Math.round(document.querySelector('.app-page-header')?.getBoundingClientRect().height ?? -1),
    scrollOverflowY: getComputedStyle(document.querySelector('.app-page-scroll') ?? document.body).overflowY,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  check('①根节点启用 v5，且 v5 唯一外壳的五层都在场',
    shell.dataUi === 'v5' && shell.frame && shell.rail && shell.main && shell.topbar && shell.scroll,
    `data-ui=${shell.dataUi || '(空)'} frame=${shell.frame} rail=${shell.rail} main=${shell.main} topbar=${shell.topbar} scroll=${shell.scroll}`)
  check('①工作区顶栏显示当前页名', shell.title === '书库', `实测「${shell.title || '(空)'}」`)
  // 一级入口的集合与顺序（用户 2026-10-08 定的框架，对齐 Legado-with-MD3：
  // 一级只留"有独立页面、会停下来管理"的目的地；2026-10-09 用户要求把「书源」放回一级，
  // 替换净化规则 / 备份 仍收进「设置」页）。
  // 判"整串相等"而不是"数一下有几个"：少一项、多一项、换了顺序都要红 —— 只数条目的话，
  // 把「书签」换成「设置」也能凑够数，等于没判。
  check('①左栏六个一级入口，顺序与那张表一致',
    shell.nav.join('|') === '书库|书架|书源|发现|订阅|设置', shell.nav.join(' / '))
  check('①旧 v2 页头条不存在',
    !shell.pageBar, `page-bar=${shell.pageBar}`)
  check('①<html> 上挂着皮肤类（portal 出去的浮层只认根上的变量）',
    /theme-(light|paper|dark)/.test(shell.htmlClass), shell.htmlClass || '(空)')
  check('①桌面 rail / 页头尺寸来自 v5，而不是旧外壳回潮',
    shell.railWidth === 232 && shell.headerHeight === 52,
    `rail=${shell.railWidth}px · header=${shell.headerHeight}px`)
  check('①普通页由 .app-page-scroll 内部滚动，1440 宽无横向溢出',
    shell.scrollOverflowY === 'auto' && shell.overflow <= 1,
    `overflow-y=${shell.scrollOverflowY} · 横向溢出 ${shell.overflow}px`)

  // ─────────────────── ② 「我的」菜单里的入口与皮肤 ───────────────────
  check('②「我的」点得开', await openUserMenu(page), '')
  await page.waitForFunction(() => document.querySelectorAll('.header-menu-dropdown .menu-theme-btn').length >= 3, { timeout: 8000 }).catch(() => null)
  const menu = await page.evaluate(() => {
    const swatch = document.querySelector('.header-menu-dropdown .theme-swatch')
    return {
      labels: [...document.querySelectorAll('.header-menu-dropdown button')].map(n => (n.textContent ?? '').trim()),
      skins: [...document.querySelectorAll('.header-menu-dropdown .menu-theme-btn .theme-name')].map(n => (n.textContent ?? '').trim()),
      swatchSize: swatch ? getComputedStyle(swatch).width : '',
      hasManage: !!document.querySelector('.menu-section-action'),
    }
  })
  check('②皮肤七档都在（晓白 / 护眼 / 夜读 / 青竹 / 暮蓝 / 玫瑰 / 石墨）', menu.skins.join('、') === '晓白、护眼、夜读、青竹、暮蓝、玫瑰、石墨', menu.skins.join('、') || '(取不到)')
  check('②皮肤分组有「管理」入口（打开皮肤浮层，不再叫「自定义」）', menu.labels.some(l => l.includes('管理')) && menu.hasManage, menu.labels.join(' / '))
  // 「更新日志」「快捷键」两条从菜单里收掉了（用户 2026-10-03：「顶栏『我的』菜单堆太多」）：
  // 前者有顶栏版本芯片 + 「关于」两条路，后者改由「关于」进。这里按新的分法判。
  check('②菜单里有「关于」入口', menu.labels.some(l => l.includes('关于')), menu.labels.join(' / '))
  // 一级目的地不在菜单里留第二条路（「设置」是一级入口，规则/备份 收在「设置」页），
  // 否则改了这边忘了那边、两边指向不同实现只是时间问题。
  check('②菜单里不再重复一级入口与已收编条目（设置 / 规则 / 备份 都不在菜单里）',
    !menu.labels.some(l => /^(设置|规则|备份|替换净化规则|备份包)$/.test(l)), menu.labels.join(' / '))
  check('②菜单不再堆着一级入口与旧条目',
    !menu.labels.some(l => ['设置', '更新日志', '快捷键', '备份包', '运行日志', '替换净化规则', '本地离线缓存管理'].includes(l)),
    menu.labels.join(' / '))
  check('②色片是 22px 那一套（v2 的 9px 小点不该留下来）', menu.swatchSize === '22px', `实测 ${menu.swatchSize || '(取不到)'}`)

  // 「设置」是一级入口，所以从顶栏点进去；判的还是原来那件事：
  // 收纳/搬家不许少功能 —— 每一行都要真的开得开原弹窗/原页，才算"换了分类"而不是"删了功能"。
  // 这一段放在色片检查之后 —— 点「设置」会离开这一屏，插在中间会让上面那条读不到浮层。
  check('②「设置」在左栏底部点得开这一页', await clickRail(page, '设置'), '')
  await page.waitForSelector('.settings-page', { timeout: 8000 })
  await sleep(400)
  const settings = await page.evaluate(() => ({
    groups: [...document.querySelectorAll('.settings-section h2')].map(n => (n.textContent ?? '').trim()),
    rows: [...document.querySelectorAll('.settings-row')].map(row => ({
      title: row.querySelector('.settings-row-main strong')?.textContent?.trim() ?? '',
      hint: row.querySelector('.settings-row-main small')?.textContent?.trim() ?? '',
      action: row.querySelector('button')?.textContent?.trim() ?? '',
    })),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  check('②「设置」分了组，每行都说得出它管什么（不是一排光秃秃的按钮）',
    settings.groups.length >= 4 && settings.rows.length >= 5
    && settings.rows.every(row => row.title && row.action && row.hint.length >= 8),
    `${settings.groups.join('/')} · ${settings.rows.length} 行`)
  // 2026-10-08：替换净化规则 / 备份包 从顶栏搬进「设置」页（书源 2026-10-09 回到顶栏）—— 搬完必须还找得到。
  check('②「设置」里收着 替换净化规则 / 备份包 两行',
    ['替换净化规则', '备份包'].every(t => settings.rows.some(row => row.title === t)),
    settings.rows.map(r => r.title).join(' / '))
  check('②这一页 1440 宽不横向溢出', settings.overflow <= 1, `溢出 ${settings.overflow}px`)
  check('②「设置 → 看日志」真的开得出运行日志弹窗（收进去的功能没坏）',
    await clickIn(page, '.settings-page', '看日志'), '')
  await page.waitForSelector('.logs-modal', { timeout: 8000 })
  await page.evaluate(() => document.querySelector('.logs-modal .overlay-close[aria-label="关闭"]')?.click())
  await sleep(300)
  check('②日志弹窗关得掉', await page.evaluate(() => !document.querySelector('.logs-modal')), '')

  // 书源已是一级入口：从左栏点「书源」要真的导航过去，且 rail 高亮「书源」。
  check('②左栏「书源」点得开这一页（一级入口是通的）',
    await clickRail(page, '书源'), '')
  await page.waitForFunction(() => location.hash === '#sources', { timeout: 8000 }).catch(() => null)
  const atSources = await page.evaluate(() => ({
    hash: location.hash,
    active: [...document.querySelectorAll('.app-rail [aria-current="page"] .rail-label')]
      .map(n => (n.textContent ?? '').trim()),
  }))
  check('②打开书源后左栏高亮「书源」',
    atSources.hash === '#sources' && atSources.active.join(',') === '书源',
    `hash=${atSources.hash} · 高亮=${atSources.active.join(',') || '(无)'}`)

  // ─────────────────────── ③ 应用内「更新日志」 ───────────────────────
  const api = await page.evaluate(async () => {
    const res = await fetch('/api/changelog')
    return { status: res.status, type: res.headers.get('content-type') ?? '', length: (await res.text()).length }
  })
  check('③ GET /api/changelog 给出随包的 markdown（非空）',
    api.status === 200 && api.type.startsWith('text/markdown') && api.length > 200,
    `HTTP ${api.status} · ${api.type} · ${api.length} 字符`)
  check('③从「关于」进「更新日志」（菜单里那条已收掉，这一条走的是新路径）',
    await openUserMenu(page, '关于'), '')
  await page.waitForSelector('.about-page', { timeout: 8000 })
  const about = await page.evaluate(() => ({
    actions: [...document.querySelectorAll('.about-actions button, .about-actions a')].map(n => (n.textContent ?? '').trim()),
  }))
  check('③「关于」给得出更新日志与快捷键这两个入口',
    about.actions.some(l => l === '更新日志') && about.actions.some(l => l === '快捷键'),
    about.actions.join(' / ') || '(没有动作按钮)')
  // 快捷键这张表就一条判据：点得开、真的画出按键表（内容与生效的键同源，由 shortcut-check 盯）
  check('③「快捷键」点得开那张表', await clickIn(page, '.about-actions', '快捷键'), '')
  await page.waitForSelector('.shortcut-modal', { timeout: 8000 })
  const shortcutRows = await page.evaluate(() => document.querySelectorAll('.shortcut-row, .shortcut-table tr').length)
  check('③那张表真的列出了按键（不是空弹窗）', shortcutRows > 0, `实测 ${shortcutRows} 行`)
  await page.evaluate(() => document.querySelector('.shortcut-modal .overlay-close')?.click())
  check('③那张表关得掉（不留一层挡住「关于」的挡片）',
    await page.waitForFunction(() => !document.querySelector('.shortcut-modal'), { timeout: 5000 }).then(() => true).catch(() => false), '')
  check('③「更新日志」点得动', await clickIn(page, '.about-actions', '更新日志'), '')
  await page.waitForSelector('.changelog-page', { timeout: 8000 })
  await page.waitForFunction(() => !!document.querySelector('.changelog-release') || !!document.querySelector('.changelog-empty'), { timeout: 15000 })
  const log = await page.evaluate(() => ({
    releases: document.querySelectorAll('.changelog-release').length,
    groups: document.querySelectorAll('.changelog-group').length,
    items: document.querySelectorAll('.changelog-group li').length,
    current: document.querySelectorAll('.changelog-release.current').length,
    flag: !!document.querySelector('.changelog-flag'),
    head: document.querySelector('.page-dialog .dialog-head h2')?.textContent?.trim() ?? '',
    version: document.querySelector('.changelog-release.current h2')?.textContent?.trim() ?? '',
    emptySaid: !!document.querySelector('.changelog-empty'),
    headP: document.querySelector('.changelog-page .page-lead')?.textContent ?? '',
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  check('③层头是这一套浮层共用的那种式样（.dialog-head，0.6.27 起标题在层头）', log.head === '更新日志', `实测「${log.head || '(空)'}」`)
  check('③有版本段与条目，且没有把"没读到"说成"没有更新"',
    log.releases > 0 && log.items > 0 && log.groups > 0 && !log.emptySaid,
    `${log.releases} 个版本 · ${log.groups} 组 · ${log.items} 条`)
  check('③当前运行版本那一段被标出来', log.current === 1 && log.flag && /^\d+\.\d+\.\d+$/.test(log.version), `顶部版本 ${log.version || '(空)'}`)
  check('③页头不再解释"这一页读的就是 CHANGELOG.md…"（0.6.10 去掉那句元话术）',
    !/这一页读的|界面现编/.test(log.headP), log.headP || '(空)')
  check('③1440 宽下没有横向溢出', log.overflow <= 1, `溢出 ${log.overflow}px`)
  await page.screenshot({ path: path.join(SHOTS, `ui-changelog-${STAMP}.png`) }).catch(() => null)

  // ────────────────────── ④ 自定义皮肤真的生效且独立 ──────────────────────
  await page.goto(`${BASE}/#library`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.app-page-header', { timeout: 30000 })
  check('④「我的」→「皮肤 → 管理」点得开「皮肤」浮层', await openUserMenu(page, '管理'), '')
  await page.waitForSelector('.skin-dialog', { timeout: 8000 })
  // 编辑器默认收起：先点「＋ 新建皮肤」再填。这一步本身也是判据 —— 按钮必须真的把表单放出来。
  check('④「＋ 新建皮肤」展开空编辑器', await clickIn(page, '.skin-library-head', '新建皮肤'), '')
  await page.waitForFunction(() => !!document.querySelector('.skin-editor input[type=text]')
    && !!document.querySelector('.customize-css'), { timeout: 8000 }).catch(() => null)
  const canvas = '#0f1213'
  const typed = await typeInto(page, '.skin-editor input[type=text]', 'gateMidnight!!')
    && await typeInto(page, '.customize-css', `.theme-gatemidnight { --canvas: ${canvas}; }`)
  check('④皮肤 id 与 CSS 两栏都填进去了', typed, typed ? '' : '没找到 .skin-editor input / .customize-css')
  const echo = await page.evaluate(() => document.querySelector('.customize-note code')?.textContent?.trim() ?? '')
  check('④id 过白名单，界面把清洗结果说出来（大写与感叹号被滤掉）', echo.includes('gatemidnight'), `回显 ${echo || '(无)'}`)
  // 不再选"基础皮肤"：自定义皮肤完全独立，只挂自己的类；未定义变量走 :root 中性基线。
  check('④「保存并套用」点得动', await clickIn(page, '.customize-actions', '保存并套用'), '')
  await page.waitForFunction(() => [...document.querySelectorAll('.customize-skin')].some(n => (n.textContent ?? '').includes('自定义（gatemidnight）')), { timeout: 8000 })
  check('④皮肤列表里出现新建的这一套', await page.evaluate(() => [...document.querySelectorAll('.customize-skin')].some(n => (n.textContent ?? '').includes('自定义（gatemidnight）'))), '')
  await sleep(400)
  const skin = await page.evaluate(() => {
    const html = document.documentElement
    const style = document.getElementById('legado-custom-skin')
    const cs = getComputedStyle(html)
    return {
      classes: html.className,
      mounted: !!style,
      text: (style?.textContent ?? '').trim().slice(0, 60),
      canvas: cs.getPropertyValue('--canvas').trim(),
      surface: cs.getPropertyValue('--surface').trim(),
      ink: cs.getPropertyValue('--ink').trim(),
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
    }
  })
  check('④注入的 <style> 在文档里，内容就是填的那条规则', skin.mounted && skin.text.includes('--canvas'), skin.text || '(空)')
  check('④只挂自定义皮肤这一个类，不再叠加任何内置配色',
    /(^|\s)theme-gatemidnight(\s|$)/.test(skin.classes)
    && !/(^|\s)theme-(light|paper|dark|qingzhu|mulan|meigui|shimo)(\s|$)/.test(skin.classes),
    skin.classes || '(空)')
  // 只写 --canvas 一个变量：其余必须从 :root 中性基线解析下来（--surface #ffffff / --ink #202522），
  // 不能是任何内置皮肤的色值 —— 这就是"独立"的可观测证据。
  check('④只写一个变量，其余变量从 :root 中性基线解析下来（不花屏）',
    skin.canvas === canvas && skin.surface === '#ffffff' && skin.ink === '#202522',
    `--canvas ${skin.canvas} · --surface ${skin.surface || '(空)'} · --ink ${skin.ink || '(空)'}`)
  check('④标题栏 meta 取的是算出来的 --canvas（不是写死的三档色表）',
    rgbEq(skin.meta, canvas) || skin.meta.toLowerCase() === canvas.toLowerCase(), `meta=${skin.meta || '(空)'}`)

  // 皮肤要存得住；清除自定义皮肤之后注入的 <style> 必须被摘掉（不留一条幽灵规则）
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.app-page-header', { timeout: 30000 })
  const persisted = await page.evaluate(() => ({
    classes: document.documentElement.className,
    style: !!document.getElementById('legado-custom-skin'),
    stored: JSON.parse(localStorage.getItem('legado-reader-settings-v2') ?? '{}'),
  }))
  check('④皮肤设置存得住（重载之后还是这一套）',
    persisted.classes.includes('theme-gatemidnight') && persisted.style && persisted.stored.theme === 'gatemidnight',
    `类 ${persisted.classes || '(空)'} · 注入=${persisted.style}`)
  await page.screenshot({ path: path.join(SHOTS, `ui-custom-skin-${STAMP}.png`) }).catch(() => null)

  check('④「我的」→「皮肤 → 管理」再开一次（皮肤库的删除入口要点得到）', await openUserMenu(page, '管理'), '')
  await page.waitForSelector('.skin-dialog', { timeout: 8000 })
  // 皮肤库扩成「增 / 改 / 删 / 切换」之后不再有全局「清除自定义皮肤」——删的是库里的那一条。
  // 不按 class 定位：预设皮肤那一列同样是 .skin-library，用选择器会先命中它；这里按内容找刚建的那一行。
  check('④皮肤库里这条自定义皮肤删得动', await page.evaluate(() => {
    const row = [...document.querySelectorAll('.skin-library-row')].find(node => (node.textContent ?? '').includes('gatemidnight'))
    const btn = row && [...row.querySelectorAll('button')].find(node => (node.textContent ?? '').trim() === '删除')
    if (!btn) return false
    btn.click()
    return true
  }), '皮肤库里找不到这一行的「删除」按钮')
  // 等到注入的 <style> 真的摘掉再读数：这一条只等"动作生效"，判据（回到内置档、类被摘掉）仍在下面实测
  // 删掉的正好是当前这套时，界面退回内置档（见 SkinModal.remove），不留一个指向不存在皮肤的主题。
  await page.waitForFunction(() => !document.getElementById('legado-custom-skin'), { timeout: 5000 }).catch(() => null)
  const clearedSkin = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement)
    return {
      style: !!document.getElementById('legado-custom-skin'),
      classes: document.documentElement.className,
      skins: [...document.querySelectorAll('.customize-skin')].length,
      canvas: cs.getPropertyValue('--canvas').trim(),
    }
  })
  check('④删掉之后 <style> 被摘掉、皮肤列表回到内置那七套、画布回到晓白',
    !clearedSkin.style && !clearedSkin.classes.includes('theme-gatemidnight')
    && /(^|\s)theme-light(\s|$)/.test(clearedSkin.classes) && clearedSkin.skins === 7
    && clearedSkin.canvas === '#f5efe5',
    `注入=${clearedSkin.style} 类=${clearedSkin.classes} 档数=${clearedSkin.skins} 画布=${clearedSkin.canvas}`)

  // ─────────── ⑤ 分章规则的落点（搬出外观浮层，长在书架导入旁边） ───────────
  // ④ 收场时「皮肤」浮层还开着：不关掉就点下一颗按钮，点到的其实是挡片底下的控件。
  await page.evaluate(() => document.querySelector('.skin-dialog .overlay-close')?.click())
  await page.goto(`${BASE}/#shelf`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.shelf-bar', { timeout: 30000 })
  const shelfBar = await page.evaluate(() => ({
    labels: [...document.querySelectorAll('.shelf-header-actions button')].map(n => (n.textContent ?? '').trim()),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))
  check('⑤书架顶栏同时给得出「导入本地」与「分章规则」（规则入口长在它服务的动作旁边）',
    shelfBar.labels.some(l => l.includes('导入')) && shelfBar.labels.some(l => l.includes('分章规则')),
    shelfBar.labels.join(' / '))
  check('⑤加了一颗按钮之后 1440 宽仍不横向溢出', shelfBar.overflow <= 1, `溢出 ${shelfBar.overflow}px`)
  check('⑤「分章规则」点得开弹窗', await clickIn(page, '.shelf-header-actions', '分章规则'), '')
  await page.waitForSelector('.toc-rules-modal', { timeout: 8000 })
  // 弹窗先渲染「正在读取规则表…」，规则是随后一次请求回来的 —— 固定 sleep 在冷 JVM 上
  // 会量到 0 行（假红），而 0 行又让"每行都露出正则"那条判据空过（假绿）。等它落地或报错。
  const tocLoaded = await page.evaluate(async () => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const modal = document.querySelector('.toc-rules-modal')
      if (!modal) return 'gone'
      if (modal.querySelector('.toc-rule')) return 'rows'
      if (modal.querySelector('.toc-rules-failed')) return modal.querySelector('.toc-rules-failed').textContent
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    return 'timeout'
  })
  const toc = await page.evaluate(() => {
    const modal = document.querySelector('.toc-rules-modal')
    const cs = modal ? getComputedStyle(modal) : null
    const body = document.querySelector('.toc-rules-body')
    return {
      rows: modal ? modal.querySelectorAll('.toc-rule').length : 0,
      switches: modal ? modal.querySelectorAll('.toc-rule-switch input').length : 0,
      regexShown: [...(modal?.querySelectorAll('.toc-rule-main code') ?? [])].filter(n => n.textContent?.trim()).length,
      defaultSelect: !!modal?.querySelector('.customize-field'),
      importBtn: [...(modal?.querySelectorAll('button') ?? [])].some(n => (n.textContent ?? '').includes('按这条导入本地书')),
      note: (modal?.textContent ?? '').includes('手动选一条不需要先'),
      // 壳要真的成了一个有边框有圆角的浮层：样式表漏了类名的典型表现就是一段裸 div
      mounted: !!cs && cs.borderTopWidth !== '0px' && cs.borderRadius !== '0px',
      scrollable: !!body && body.scrollHeight >= body.clientHeight - 1,
      overflow: modal ? modal.scrollWidth - modal.clientWidth : -1,
    }
  })
  check('⑤规则表真的取回来了（不是停在"正在读取"或报错上）',
    tocLoaded === 'rows' && toc.rows > 0, `落地=${tocLoaded} · ${toc.rows} 行`)
  check('⑤弹窗列出全部规则（26 条里编得出正则的那些），不是只列启用的 12 条',
    toc.rows >= 20 && toc.switches === toc.rows, `${toc.rows} 行 · ${toc.switches} 个开关`)
  check('⑤每行把正则原文露出来（不写出来没人判断得了适不适合自己的书）',
    toc.rows > 0 && toc.regexShown >= toc.rows - 2, `${toc.regexShown}/${toc.rows} 行有正则`)
  check('⑤一屏给齐三样：默认规则选择器、接着导书的按钮、把两件事分开讲的说明',
    toc.defaultSelect && toc.importBtn && toc.note, '')
  check('⑤弹窗有壳、能滚、不横向溢出（样式表里那个类名是真的）',
    toc.mounted && toc.scrollable && toc.overflow <= 1,
    `壳=${toc.mounted} 可滚=${toc.scrollable} 溢出 ${toc.overflow}px`)
  await page.screenshot({ path: path.join(SHOTS, `toc-rules-modal-${STAMP}.png`) }).catch(() => null)
  check('⑤这颗关闭按钮关得掉弹窗（挡片不留在那儿挡住后面的操作）',
    await page.evaluate(() => { document.querySelector('.toc-rules-modal .overlay-close')?.click(); return !!document.querySelector('.toc-rules-modal') })
    && await page.waitForFunction(() => !document.querySelector('.toc-rules-modal'), { timeout: 5000 }).then(() => true).catch(() => false), '')
  // 皮肤与壁纸已经是两个浮层：各自只放自己的控件，分章规则不许长回来
  check('⑤「皮肤」浮层还开得住（拆走壁纸之后不是空壳）', await openUserMenu(page, '管理'), '')
  await page.waitForSelector('.skin-dialog', { timeout: 8000 })
  const skinDialog = await page.evaluate(() => {
    const dialog = document.querySelector('.skin-dialog')
    return {
      text: dialog?.textContent ?? '',
      tocRows: dialog ? dialog.querySelectorAll('.toc-rule, .customize-toc-rule').length : -1,
      sections: [...(dialog?.querySelectorAll('.customize-section h3') ?? [])].map(n => (n.textContent ?? '').trim()),
    }
  })
  check('⑤「皮肤」只放配色与自定义皮肤库，没有分章规则也没有壁纸控件',
    skinDialog.tocRows === 0 && !skinDialog.text.includes('分章规则') && !skinDialog.text.includes('清除壁纸')
    && skinDialog.sections.join('、') === '配色、自定义皮肤库',
    `${skinDialog.sections.join('、') || '(没有分节)'} · 规则行 ${skinDialog.tocRows}`)
  await page.evaluate(() => document.querySelector('.skin-dialog .overlay-close')?.click())
  await page.waitForFunction(() => !document.querySelector('.skin-dialog'), { timeout: 5000 }).catch(() => null)

  await page.goto(`${BASE}/#settings`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.settings-page', { timeout: 30000 })
  check('⑤设置页「外观 → 壁纸 → 管理壁纸」点得开壁纸浮层', await clickIn(page, '.settings-page', '管理壁纸'), '')
  await page.waitForSelector('.wallpaper-dialog', { timeout: 8000 })
  const wallpaperDialog = await page.evaluate(() => {
    const dialog = document.querySelector('.wallpaper-dialog')
    return {
      text: dialog?.textContent ?? '',
      skinRows: dialog ? dialog.querySelectorAll('.customize-skin, .skin-library').length : -1,
      sections: [...(dialog?.querySelectorAll('.customize-section h3') ?? [])].map(n => (n.textContent ?? '').trim()),
      footer: !!dialog?.querySelector('.wallpaper-footer'),
    }
  })
  check('⑤「壁纸」只放图片 / 观感 / 界面三组，皮肤库没有挤进来',
    wallpaperDialog.skinRows === 0 && !wallpaperDialog.text.includes('自定义皮肤库')
    && wallpaperDialog.sections.join('、') === '图片、观感、界面' && wallpaperDialog.footer,
    `${wallpaperDialog.sections.join('、') || '(没有分节)'} · 皮肤行 ${wallpaperDialog.skinRows} · 清除条=${wallpaperDialog.footer}`)
  await page.evaluate(() => document.querySelector('.wallpaper-dialog .overlay-close')?.click())
  await page.waitForFunction(() => !document.querySelector('.wallpaper-dialog'), { timeout: 5000 }).catch(() => null)

  // ─────────────────────────── ⑥ 收尾 ──────────────────────────
  const cleared = await page.evaluate(() => {
    localStorage.removeItem('legado-reader-settings-v2')
    document.getElementById('legado-custom-skin')?.remove()
    return { stored: localStorage.getItem('legado-reader-settings-v2'), style: !!document.getElementById('legado-custom-skin') }
  })
  check('⑥探针留下的设置与注入的样式都清干净了（下次打开回到默认皮肤）',
    cleared.stored === null && !cleared.style, `残留设置=${String(cleared.stored)} 残留样式=${cleared.style}`)

  // 源码侧也钉一次：v5 组件必须真的在，退休文件与令牌不许被谁又建回来。
  const srcDir = path.join(ROOT, 'web', 'src')
  const appRailPath = path.join(srcDir, 'app', 'AppRail.tsx')
  const pageBarPath = path.join(srcDir, 'app', 'PageBar.tsx')
  check('⑥ v5 的 AppRail 组件在场，旧 PageBar 没有回来',
    fs.existsSync(appRailPath) && !fs.existsSync(pageBarPath),
    `AppRail=${fs.existsSync(appRailPath)} · PageBar=${fs.existsSync(pageBarPath)}`)
  const retiredCss = [
    path.join(srcDir, 'styles', 'ui-v4.css'),
    path.join(srcDir, 'styles', 'redesign.css'),
    path.join(srcDir, 'features', 'ai', 'ai.css'),
  ]
  const retiredLeft = retiredCss.filter(file => fs.existsSync(file)).map(file => path.relative(srcDir, file))
  check('⑥ v4 / redesign / 已下线 AI 的样式文件都删掉了',
    retiredLeft.length === 0, retiredLeft.length ? `还留着 ${retiredLeft.join('、')}` : '干净')
  const uiV5Path = path.join(srcDir, 'styles', 'ui-v5.css')
  const mainSource = fs.readFileSync(path.join(srcDir, 'main.tsx'), 'utf8')
  check('⑥ ui-v5.css 存在，并由入口在最后一批特性样式之后引入',
    fs.existsSync(uiV5Path) && /import\s+['"]\.\/styles\/ui-v5\.css['"]/.test(mainSource),
    `文件=${fs.existsSync(uiV5Path)} · 入口引用=${/import\s+['"]\.\/styles\/ui-v5\.css['"]/.test(mainSource)}`)
  const css = [path.join(srcDir, 'styles.css'), uiV5Path]
    .filter(file => fs.existsSync(file))
    .map(file => fs.readFileSync(file, 'utf8'))
    .join('\n')
  // 通过时不许打印"命中了…"之类的残留提示；只有真发现旧口径时才列出。
  const v4Left = ['--ui4-', "html[data-ui='v4']", 'html[data-ui="v4"]', 'ui-v4.css', 'redesign.css']
    .filter(name => css.includes(name))
  check('⑥样式表里没有退休 v4 的令牌 / 选择器 / 导入残留',
    v4Left.length === 0, v4Left.length ? `还留着 ${v4Left.join('、')}` : '干净')
  // 「皮肤」浮层随前端分层搬过两次：`features/reader/` → `features/reader/settingsPanel/`。
  // 路径写死过一次就红过一次（2026-11-09 实测：文件在 settingsPanel/ 下，判据还在找上一站，
  // 报出来的是 ENOENT 而不是"代码有问题"）。找不到就明说搬走了，别再拿 IO 异常冒充判据。
  const skinPath = [
    path.join(srcDir, 'features', 'reader', 'settingsPanel', 'SkinModal.tsx'),
    path.join(srcDir, 'features', 'reader', 'SkinModal.tsx'),
  ].find(candidate => fs.existsSync(candidate))
  if (!skinPath) throw new Error('找不到 SkinModal.tsx —— 它又被搬走了，判据路径要跟着改')
  const tocBack = fs.readFileSync(skinPath, 'utf8').includes('tocRules')
  const legacyModal = fs.existsSync(path.join(srcDir, 'components', 'CustomizeModal.tsx'))
  check('⑥「皮肤」浮层的代码里没有分章规则那一段，旧的「自定义」弹窗也确实删了（判代码，不只是判界面）',
    !tocBack && !legacyModal,
    [tocBack && 'SkinModal.tsx 又长回了 tocRules', legacyModal && 'CustomizeModal.tsx 还在'].filter(Boolean).join('、') || '干净')

  check('全程没有页面异常', errors.length === 0, errors.slice(0, 2).join(' | '))
} catch (error) {
  check('探针自身异常', false, error.message)
} finally {
  if (browser) await browser.close().catch(() => null)
  fs.mkdirSync(OUT, { recursive: true })
  const failed = results.filter(r => !r.ok)
  fs.writeFileSync(path.join(OUT, `ui-shell-${STAMP}.json`), JSON.stringify({ stamp: STAMP, base: BASE, results }, null, 2))
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '   [' + r.detail + ']' : ''}`)
  console.log(`\n${results.length - failed.length}/${results.length} PASS · 详情 tools/verify/out/ui-shell-${STAMP}.json`)
  process.exit(failed.length ? 1 : 0)
}
