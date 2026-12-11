/**
 * 原型自检 + 截图（不进入产品构建，只用于设计评审）
 *
 * 跑法：node docs/design/reader-desktop-v0.1/capture.cjs
 * 依赖：product/web/node_modules/puppeteer-core + 本机 Chrome/Edge
 * 产物：docs/design/reader-desktop-v0.1/shots/scene-XX.png
 */
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname);
const FILE = 'file:///' + path.join(ROOT, 'prototype.html').replace(/\\/g, '/');
const SHOTS = path.join(ROOT, 'shots');

const CHROME = [
  process.env.LEGADO_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find((p) => fs.existsSync(p));

const EXPECT = {
  1: { layout: 'standard', left: 'open', sheet: '', right: '', mat: 'paper' },
  2: { layout: 'standard', left: 'open', sheet: '', mat: 'paper' },
  3: { sheet: 'settings', mat: 'paper' },
  4: { sheet: 'settings', mat: 'paper' },
  5: { right: 'notes', mat: 'paper' },
  6: { right: 'search', mat: 'paper' },
  7: { tts: 'on', chrome: 'on', mat: 'paper' },
  8: { mode: 'manga', mat: 'paper' },
  9: { layout: 'immersive', mat: 'paper' },
  10: { ch: '129', xchap: 'on', mat: 'paper' },
  11: { size: '1024x768', mat: 'paper' },
  12: { state: 'loading', size: '1440x900', mat: 'paper' },
  13: { sheet: 'settings', mat: 'md3' },
  14: { sheet: '', mat: 'glass' },
  15: { sheet: 'settings', mat: 'solid' },
  16: { layout: 'expanded', float: 'open', sheet: '', mat: 'paper' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCRIPT = 'document.querySelector(\'#win\').dataset';

(async () => {
  if (!CHROME) throw new Error('没找到 Chrome/Edge，请设置 LEGADO_CHROME');
  fs.mkdirSync(SHOTS, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--allow-file-access-from-files', '--hide-scrollbars', '--force-device-scale-factor=1'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1680, height: 1010, deviceScaleFactor: 1 });

  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(FILE, { waitUntil: 'load' });
  await sleep(400);
  await page.evaluate((k) => localStorage.removeItem(k), 'legadoq-reader-theme-v2');
  await page.reload({ waitUntil: 'load' });
  await sleep(400);

  const results = [];
  for (let i = 1; i <= 16; i++) {
    await page.click(`[data-scene="${i}"]`);
    await sleep(260);

    const state = await page.$eval('#win', (el) => ({
      layout: el.dataset.layout,
      left: el.dataset.left,
      sheet: el.dataset.sheet,
      right: el.dataset.right,
      tts: el.dataset.tts,
      chrome: el.dataset.chrome,
      mode: el.dataset.mode,
      state: el.dataset.state,
      ch: el.dataset.ch,
      xchap: el.dataset.xchap,
      mat: el.dataset.mat,
      custom: el.dataset.custom,
      float: el.dataset.float,
      w: el.style.width,
      h: el.style.height,
    }));
    const scale = await page.$eval('#win', (el) => {
      const m = el.style.transform.match(/scale\(([\d.]+)\)/);
      return m ? Number(m[1]) : 1;
    });
    const holder = await page.$eval('#holder', (el) => ({
      w: el.offsetWidth,
      h: Math.round(el.getBoundingClientRect().height),
    }));

    const m = await page.evaluate(() => {
      const rgb = (v) => (v.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = (c) => {
        const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const ratio = (a, b) => {
        const la = lum(rgb(a)), lb = lum(rgb(b));
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
      };
      const win = document.getElementById('win');
      const paper = win.querySelector('.paper');
      const wbody = win.querySelector('.wbody');
      const ws = win.querySelector('.workspace');
      const g = (el, p) => getComputedStyle(el).getPropertyValue(p).trim();
      const bg = g(paper, 'background-color');
      // 毛玻璃界面：文字落在半透明面板上，先按氛围底 #b9c3bb 合成再算对比度
      let uiBg = g(ws, 'background-color'), uiColor = g(win, 'color');
      if (win.dataset.mat === 'glass') {
        const rail = win.querySelector('.rail');
        const rb = (g(rail, 'background-color').match(/[\d.]+/g) || []).map(Number);
        if (rb.length >= 4) {
          const isSrgb = g(rail, 'background-color').startsWith('color(');
          const rgbv = rb.slice(0, 3).map((v) => (isSrgb ? v * 255 : v));
          const a = rb[3], base = [185, 195, 187];
          rb[0] = rgbv[0]; rb[1] = rgbv[1]; rb[2] = rgbv[2];
          uiBg = 'rgb(' + [0, 1, 2].map((i) => Math.round(rb[i] * a + base[i] * (1 - a))).join(',') + ')';
          uiColor = g(rail, 'color');
        }
      }
      const alpha = (bg.match(/[\d.]+/g) || []).length > 3 ? Number(bg.match(/[\d.]+/g)[3]) : 1;
      const out = {
        page: +ratio(g(paper, 'color'), bg).toFixed(2),
        ui: +ratio(uiColor, uiBg).toFixed(2),
        overflowX: wbody.scrollWidth - wbody.clientWidth,
        paperOverflowX: paper ? paper.scrollWidth - paper.clientWidth : 0,
        paperAlpha: alpha,
        measure: (win.querySelector('.page') || paper).offsetWidth,
        barInside: true,
      };
      const bar = win.querySelector('.rd-foot');
      if (bar) out.barInside = bar.offsetTop + bar.offsetHeight <= wbody.offsetHeight + 1;
      const tts = win.querySelector('.ttsbar');
      if (tts) out.ttsInside = tts.offsetTop + tts.offsetHeight <= wbody.offsetHeight + 1;
      return out;
    });

    const exp = EXPECT[i] || {};
    const bad = [];
    for (const [k, v] of Object.entries(exp)) {
      if (k === 'size') {
        if (state.w !== v.split('x')[0] + 'px') bad.push(`size=${state.w} 期望 ${v}`);
      } else if (state[k] !== v) bad.push(`${k}=${state[k]} 期望 ${v}`);
    }
    if (!(scale > 0.2 && scale <= 1)) bad.push(`scale=${scale}`);
    if (!(holder.w > 400 && holder.h > 300)) bad.push(`holder=${holder.w}x${holder.h}`);
    // 对比度：正文纸面与界面文字都必须 >= 4.5:1 (WCAG AA 正文)
    if (!(m.page >= 4.5)) bad.push(`正文对比度 ${m.page}<4.5`);
    if (!(m.ui >= 4.5)) bad.push(`界面对比度 ${m.ui}<4.5`);
    // 不允许横向溢出
    if (m.overflowX > 1) bad.push(`工作区横向溢出 ${m.overflowX}px`);
    if (m.paperOverflowX > 1) bad.push(`正文横向溢出 ${m.paperOverflowX}px`);
    // 底栏 / 朗读条不得越出工作区（遮挡正文）
    if (!m.barInside) bad.push('底部控制条越界');
    if (m.ttsInside === false) bad.push('朗读条越界');
    // 正文层永远不透明（毛玻璃只作用于外壳）
    if (m.paperAlpha !== 1) bad.push(`正文层透明 alpha=${m.paperAlpha}`);
    // 正文量尺：漫画模式无正文（.page 隐藏），侧栏打开时有下限放宽
    if (state.mode !== 'manga') {
      const floor = state.right ? 440 : 560;
      if (m.measure > 740 || m.measure < floor) bad.push(`正文量尺 ${m.measure}px 超出 ${floor}–740`);
    }

    await page.screenshot({ path: path.join(SHOTS, `scene-${String(i).padStart(2, '0')}.png`) });
    results.push({ scene: i, ok: bad.length === 0, bad, scale: +scale.toFixed(3), holder, metrics: m });
  }

  // ---- MD3 材质：形状标度真的生效 ----
  await page.click('[data-scene="13"]');
  await sleep(300);
  const md3 = await page.evaluate(() => {
    const btn = document.querySelector('#win .btn.primary');
    const seg = document.querySelector('#win .seg');
    const paper = document.querySelector('#win .paper');
    return {
      btnR: getComputedStyle(btn).borderRadius,
      segR: getComputedStyle(seg).borderRadius,
      btnBg: getComputedStyle(btn).backgroundColor,
      paperR: getComputedStyle(paper).borderRadius,
    };
  });

  // ---- 毛玻璃：导航 / 目录真的带 blur，正文仍然不透明 ----
  await page.click('[data-scene="14"]');
  await sleep(300);
  const glass = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const rail = document.querySelector('#win .rail');
    const toc = document.querySelector('#win .toc');
    const paper = document.querySelector('#win .paper');
    const bg = cs(rail).backgroundColor;
    const a = (bg.match(/[\d.]+/g) || []).length > 3 ? Number(bg.match(/[\d.]+/g)[3]) : 1;
    return {
      railFilter: cs(rail).backdropFilter || cs(rail).webkitBackdropFilter || '',
      tocFilter: cs(toc).backdropFilter || cs(toc).webkitBackdropFilter || '',
      railAlpha: a,
      paperBg: cs(paper).backgroundColor,
    };
  });

  // ---- 自定义主题：三色 → 派生、对比度、导出、持久化 ----
  await page.click('[data-scene="15"]');
  await sleep(300);
  const customDemo = await page.evaluate(() => ({
    pageBg: getComputedStyle(document.getElementById('win')).getPropertyValue('--page-bg').trim(),
    meter: document.getElementById('ctMeter').textContent.replace(/\s+/g, ' ').trim(),
  }));
  await page.evaluate(() => {
    document.getElementById('ctBg').value = '#eef6f0';
    document.getElementById('ctInk').value = '#24322b';
    document.getElementById('ctAccent').value = '#1f6b4f';
    document.getElementById('ctApply').click();
  });
  const customApplied = await page.evaluate(() => ({
    pageBg: getComputedStyle(document.getElementById('win')).getPropertyValue('--page-bg').trim(),
    pageInk: getComputedStyle(document.getElementById('win')).getPropertyValue('--page-ink').trim(),
    custom: document.getElementById('win').dataset.custom,
    meter: document.getElementById('ctMeter').textContent.replace(/\s+/g, ' ').trim(),
  }));
  await page.evaluate(() => document.getElementById('ctExport').click());
  const exported = await page.$eval('#ctCode', (el) => ({ hidden: el.hidden, text: el.textContent }));
  await page.reload({ waitUntil: 'load' });
  await sleep(400);
  const persisted = await page.evaluate(() => ({
    pageBg: getComputedStyle(document.getElementById('win')).getPropertyValue('--page-bg').trim(),
    custom: document.getElementById('win').dataset.custom,
  }));

  // ---- 皮肤矩阵：每套皮肤正文与界面都过 AA ----
  await page.evaluate(() => localStorage.removeItem('legadoq-reader-theme-v2'));
  await page.reload({ waitUntil: 'load' });
  await sleep(300);
  await page.click('[data-mat="paper"]');
  const skinIds = await page.$$eval('[data-skin]', (els) => els.map((b) => b.dataset.skin));
  const skinFails = [];
  for (const id of skinIds) {
    await page.click(`#skinChips [data-skin="${id}"]`);
    await sleep(120);
    const r = await page.evaluate(() => {
      const rgb = (v) => (v.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const ratio = (a, b) => { const la = lum(rgb(a)), lb = lum(rgb(b)); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
      const win = document.getElementById('win');
      const g = (el, p) => getComputedStyle(el).getPropertyValue(p).trim();
      return {
        page: +ratio(g(win.querySelector('.paper'), 'color'), g(win.querySelector('.paper'), 'background-color')).toFixed(2),
        ui: +ratio(g(win, 'color'), g(win.querySelector('.workspace'), 'background-color')).toFixed(2),
      };
    });
    if (!(r.page >= 4.5) || !(r.ui >= 4.5)) skinFails.push({ id, ...r });
  }


  // ---- R1 面板契约：夹取 / 键盘 / Home / 持久化 / 复位 ----
  await page.click('[data-scene="1"]');
  await sleep(200);
  const tocW = () => page.evaluate(() => parseInt(getComputedStyle(document.getElementById('win')).getPropertyValue('--toc-w'), 10));
  const panelFails = [];
  const w0 = await tocW();
  if (w0 !== 260) panelFails.push(`默认目录宽 ${w0} != 260`);
  await page.focus('#tocResizer');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const w1 = await tocW();
  if (w1 !== 276) panelFails.push(`键盘 +8 未生效：${w0} -> ${w1}`);
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
  const wMax = await tocW();
  if (wMax !== 360) panelFails.push(`上限未夹取：${wMax}`);
  await page.keyboard.press('Home');
  const wHome = await tocW();
  if (wHome !== 260) panelFails.push(`Home 未复位：${wHome}`);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  const wBefore = await tocW();
  await page.reload({ waitUntil: 'load' });
  await sleep(300);
  const wAfter = await tocW();
  if (wAfter !== wBefore) panelFails.push(`宽度未持久化：${wBefore} -> ${wAfter}`);

  // 浮动笔记：开关 + 持久化 + 复位
  await page.evaluate(() => document.getElementById('noteBtn').click());
  await sleep(120);
  const floatOpen = await page.evaluate(() => ({
    open: document.getElementById('win').dataset.float, hidden: document.getElementById('floatNote').hidden,
  }));
  if (floatOpen.open !== 'open' || floatOpen.hidden) panelFails.push(`浮动面板未打开：${JSON.stringify(floatOpen)}`);
  await page.reload({ waitUntil: 'load' });
  await sleep(300);
  const floatRestored = await page.evaluate(() => ({
    open: document.getElementById('win').dataset.float,
    hidden: document.getElementById('floatNote').hidden,
  }));
  if (floatRestored.open !== 'open' || floatRestored.hidden) panelFails.push('浮动面板未持久化');
  await page.evaluate(() => document.getElementById('fnClose').click());
  await sleep(100);
  const floatClosed = await page.$eval('#floatNote', (el) => el.hidden);
  if (!floatClosed) panelFails.push('浮动面板关不掉');
  await page.evaluate(() => document.getElementById('resetLayout').click());
  const afterReset = await page.evaluate(() => ({
    w: parseInt(getComputedStyle(document.getElementById('win')).getPropertyValue('--toc-w'), 10),
    layout: document.getElementById('win').dataset.layout,
    float: document.getElementById('win').dataset.float,
  }));
  if (afterReset.w !== 260 || afterReset.layout !== 'standard' || afterReset.float) {
    panelFails.push(`复位布局异常：${JSON.stringify(afterReset)}`);
  }

  // 三档窗口尺寸：同一画面在 1280 / 1440 / 1920 下截图
  for (const size of ['1280x800', '1440x900', '1920x1080']) {
    await page.click('[data-scene="1"]');
    await page.click(`[data-size="${size}"]`);
    await sleep(320);
    await page.screenshot({ path: path.join(SHOTS, `scene-01-${size}.png`) });
  }

  // ---- v0.4：布局与面板两维独立，且都能持久化 ----
  const v04 = [];
  await page.click('[data-scene="1"]');
  await sleep(200);
  await page.click('#layoutChips [data-layout="focus"]');
  await page.click('#rightChips [data-right="notes"]');
  await sleep(150);
  const combo = await page.evaluate(() => ({
    layout: document.getElementById('win').dataset.layout,
    right: document.getElementById('win').dataset.right,
    left: document.getElementById('win').dataset.left,
  }));
  if (combo.layout !== 'focus' || combo.right !== 'notes') v04.push(`布局/面板未同时生效：${JSON.stringify(combo)}`);
  await page.reload({ waitUntil: 'load' });
  await sleep(350);
  const comboRestored = await page.evaluate(() => ({
    layout: document.getElementById('win').dataset.layout,
    right: document.getElementById('win').dataset.right,
    left: document.getElementById('win').dataset.left,
  }));
  if (comboRestored.layout !== 'focus' || comboRestored.right !== 'notes') v04.push(`布局/面板未持久化：${JSON.stringify(comboRestored)}`);

  // ---- v0.4：排版变化后按段落锚点还原（Δ 字符，而不是 scrollTop） ----
  await page.click('#layoutChips [data-layout="standard"]');
  await page.click('#rightChips [data-right=""]');
  await page.click('[data-scene="1"]');
  await sleep(200);
  await page.evaluate(() => { const p = document.getElementById('paper'); p.scrollTop = 520; });
  await sleep(120);
  await page.click('#typoSize');
  await sleep(250);
  const anchor1 = await page.evaluate(() => ({
    drift: Number(document.getElementById('posRead').dataset.drift),
    pid: document.getElementById('posRead').dataset.pid,
  }));
  await page.click('#typoLine');
  await sleep(250);
  const anchor2 = await page.evaluate(() => ({
    drift: Number(document.getElementById('posRead').dataset.drift),
    pid: document.getElementById('posRead').dataset.pid,
    text: document.getElementById('posRead').textContent,
  }));
  if (!Number.isFinite(anchor1.drift) || anchor1.drift > 3) v04.push(`字号变化后锚点漂移 ${anchor1.drift} 字符`);
  if (!Number.isFinite(anchor2.drift) || anchor2.drift > 3) v04.push(`行距变化后锚点漂移 ${anchor2.drift} 字符`);
  if (anchor1.pid !== anchor2.pid || !anchor2.pid) v04.push(`锚点段落身份跨重排不稳定 ${anchor1.pid} -> ${anchor2.pid}`);

  // ---- v0.4：跨章请求代际，旧响应必须丢弃 ----
  await page.click('#raceBtn');
  await sleep(1300);
  const race = await page.evaluate(() => ({
    stale: document.getElementById('reqLog').dataset.stale,
    text: document.getElementById('reqLog').textContent.replace(/\s+/g, ' '),
  }));
  if (race.stale !== 'true' || !race.text.includes('丢弃')) v04.push(`请求代际未丢弃旧响应：${race.text}`);

  // ---- v0.4：浮动面板拖到新位置后，坐标要原样恢复（布局像素，不受缩放影响） ----
  await page.click('[data-scene="16"]');
  await sleep(250);
  const fh = await page.evaluate(() => {
    const r = document.querySelector('#floatNote .fnhead').getBoundingClientRect();
    return { x: r.left + 60, y: r.top + 12 };
  });
  await page.mouse.move(fh.x, fh.y);
  await page.mouse.down();
  await page.mouse.move(fh.x - 140, fh.y - 90, { steps: 8 });
  await page.mouse.up();
  await sleep(250);
  const fSaved = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('legado.prototype.workspace') || '{}');
    const fn = document.getElementById('floatNote');
    return { x: p.float && p.float.x, y: p.float && p.float.y, l: Math.round(parseFloat(fn.style.left)), t: Math.round(parseFloat(fn.style.top)) };
  });
  await page.reload({ waitUntil: 'load' });
  await sleep(350);
  const fRestored = await page.evaluate(() => {
    const fn = document.getElementById('floatNote');
    return { open: document.getElementById('win').dataset.float, l: Math.round(parseFloat(fn.style.left)), t: Math.round(parseFloat(fn.style.top)) };
  });
  if (!Number.isFinite(fSaved.x) || !Number.isFinite(fSaved.y)) v04.push(`浮动坐标未保存：${JSON.stringify(fSaved)}`);
  else if (Math.abs(fSaved.x - fSaved.l) > 1 || Math.abs(fSaved.y - fSaved.t) > 1) v04.push(`浮动坐标存读不一致：${JSON.stringify(fSaved)}`);
  if (fRestored.open !== 'open' || Math.abs(fRestored.l - fSaved.l) > 1 || Math.abs(fRestored.t - fSaved.t) > 1) {
    v04.push(`浮动坐标未恢复：${JSON.stringify({ fSaved, fRestored })}`);
  }

  // ---- v0.4：真实视口（非缩放模拟）下的宽度回归 ----
  const realPage = await browser.newPage();
  const realErrors = [];
  realPage.on('pageerror', (e) => realErrors.push(String(e)));
  await realPage.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await realPage.goto(FILE + '?real=1', { waitUntil: 'load' });
  await sleep(400);
  const real1280 = await realPage.evaluate(() => {
    const win = document.getElementById('win');
    const consoleHidden = getComputedStyle(document.querySelector('.console')).display === 'none';
    return { consoleHidden, w: win.getBoundingClientRect().width, tocBefore: parseInt(getComputedStyle(win).getPropertyValue('--toc-w'), 10) };
  });
  await realPage.focus('#tocResizer');
  await realPage.keyboard.press('ArrowRight');
  await realPage.keyboard.press('ArrowRight');
  await sleep(120);
  const real1280b = await realPage.evaluate(() => {
    const win = document.getElementById('win');
    const toc = win.querySelector('.toc');
    return { tocAfter: parseInt(getComputedStyle(win).getPropertyValue('--toc-w'), 10), tocBox: Math.round(toc.getBoundingClientRect().width) };
  });
  if (!real1280.consoleHidden) v04.push('real 模式未隐藏评审控制台');
  if (Math.abs(real1280.w - 1280) > 1) v04.push(`real 模式窗口宽 ${real1280.w}`);
  if (real1280b.tocAfter !== real1280.tocBefore + 16 || Math.abs(real1280b.tocBox - real1280b.tocAfter) > 1) {
    v04.push(`real 视口下目录调宽未生效：${real1280.tocBefore} -> ${real1280b.tocAfter} (box ${real1280b.tocBox})`);
  }
  await realPage.screenshot({ path: path.join(SHOTS, 'scene-01-1280-real.png') });

  await realPage.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
  await sleep(300);
  const real1024 = await realPage.evaluate(() => {
    const win = document.getElementById('win');
    const toc = win.querySelector('.toc');
    const rail = win.querySelector('.rail');
    return {
      tocPos: getComputedStyle(toc).position,
      railW: rail.offsetWidth,
      paperW: win.querySelector('.paper').offsetWidth,
    };
  });
  if (real1024.tocPos !== 'absolute') v04.push(`1024 目录未改为覆盖式：${real1024.tocPos}`);
  if (real1024.railW !== 64) v04.push(`1024 导航未收成图标栏：${real1024.railW}`);
  await realPage.screenshot({ path: path.join(SHOTS, 'scene-01-1024-real.png') });
  if (realErrors.length) v04.push(`real 模式脚本错误：${realErrors.join(' | ')}`);
  await realPage.close();

  // 沉浸态必须真的隐藏全局导航
  await page.click('[data-scene="9"]');
  await sleep(200);
  const railHidden = await page.$eval('.rail', (el) => getComputedStyle(el).display === 'none');
  // 布局切换
  await page.click('[data-layout="focus"]');
  const railW = await page.$eval('.rail', (el) => el.offsetWidth);
  // 皮肤切换不改变正文语义
  await page.click('#skinChips [data-skin="dark"]');
  const skin = await page.$eval('#win', (el) => el.dataset.skin);
  // 扩展布局必须真的出现右侧工具条
  await page.click('[data-layout="expanded"]');
  await sleep(120);
  const extbar = await page.$eval('.extbar', (el) => ({
    flex: getComputedStyle(el).display === 'flex',
    w: el.offsetWidth,
  }));

  const failed = results.filter((r) => !r.ok);
  const themeFails = [];
  if (md3.btnR !== '12px') themeFails.push(`MD3 主按钮圆角 ${md3.btnR}`);
  if (md3.segR !== '999px') themeFails.push(`MD3 段选圆角 ${md3.segR}`);
  if (md3.paperR !== '16px') themeFails.push(`MD3 纸面圆角 ${md3.paperR}`);
  if (!/blur\(20px\)/.test(glass.railFilter)) themeFails.push(`毛玻璃导航无 blur：${glass.railFilter}`);
  if (!/blur\(20px\)/.test(glass.tocFilter)) themeFails.push(`毛玻璃目录无 blur：${glass.tocFilter}`);
  if (!(glass.railAlpha < 0.95)) themeFails.push(`毛玻璃导航不透明 alpha=${glass.railAlpha}`);
  if (!/rgb\(/.test(glass.paperBg) || /rgba/.test(glass.paperBg)) themeFails.push(`毛玻璃下正文层不透明：${glass.paperBg}`);
  if (!/4\.5|✓/.test(customDemo.meter)) themeFails.push(`自定义对比度读数缺失：${customDemo.meter}`);
  if (customApplied.pageBg !== '#eef6f0') themeFails.push(`自定义纸面未生效：${customApplied.pageBg}`);
  if (customApplied.pageInk !== '#24322b') themeFails.push(`自定义正文色未生效：${customApplied.pageInk}`);
  if (customApplied.custom !== '1') themeFails.push('自定义标记未置位');
  if (!customApplied.meter.includes('正文') || !customApplied.meter.includes('界面')) themeFails.push('对比度读数格式异常');
  if (exported.hidden || !exported.text.includes('--page-bg')) themeFails.push('CSS 导出不可用');
  if (persisted.pageBg !== '#eef6f0' || persisted.custom !== '1') themeFails.push(`自定义未持久化：${JSON.stringify(persisted)}`);

  const out = {
    file: FILE, failed: failed.length, skinFails, themeFails, panelFails, v04,
    md3, glass, customDemo, customApplied, exported: { hidden: exported.hidden, len: exported.text.length },
    persisted, railHidden, railW, skin, extbar, errors, results,
  };
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  const bad = failed.length || themeFails.length || skinFails.length || panelFails.length || v04.length || errors.length ||
    !railHidden || !extbar.flex || extbar.w !== 52;
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
