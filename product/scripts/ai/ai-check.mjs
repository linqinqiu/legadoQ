#!/usr/bin/env node
// AI 指令体系自检：A1–A6（规范见 docs/ai/plan/07-冲突检测与版本管理规范.md）。
// 无网络、无依赖；输出格式与 tools/verify/*.mjs 一致。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractEntry, renderAgents } from './gen-entry.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const aiDir = path.join(repoRoot, 'docs/ai');
const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');
const read = (relPath) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
const exists = (relPath) => fs.existsSync(path.join(repoRoot, relPath));

const results = [];
const pass = (id, msg) => results.push(['PASS', id, msg]);
const note = (id, msg) => results.push(['NOTE', id, msg]);
const fail = (id, msg) => results.push(['FAIL', id, msg]);

function instructionFiles() {
  const specDir = path.join(aiDir, 'spec');
  const specs = fs.existsSync(specDir) ? fs.readdirSync(specDir).filter((f) => f.endsWith('.md')).sort() : [];
  return ['docs/ai/00-全局指令.md', 'docs/ai/01-权限与角色.md', ...specs.map((f) => `docs/ai/spec/${f}`)];
}

// A1 单源一致
(() => {
  const entry = extractEntry(read('docs/ai/00-全局指令.md'));
  const expected = renderAgents(entry);
  const actual = fs.existsSync(path.join(repoRoot, 'AGENTS.md')) ? read('AGENTS.md') : '';
  actual === expected ? pass('A1', 'AGENTS.md 与 00-全局指令.md ENTRY 区段逐字节一致') : fail('A1', 'AGENTS.md 与 ENTRY 区段不一致（跑 node product/scripts/ai/gen-entry.mjs）');
})();

// A2 悬空引用：路径必须存在，命令必须存在于 package.json
(() => {
  const pkgScripts = new Set();
  for (const p of ['package.json', 'product/package.json']) {
    if (!exists(p)) continue;
    const j = JSON.parse(read(p));
    Object.keys(j.scripts || {}).forEach((s) => pkgScripts.add(s));
  }
  const bad = [];
  const files = [...instructionFiles(), 'AGENTS.md'];
  for (const f of files) {
    if (!exists(f)) continue;
    const lines = read(f).split('\n');
    for (const line of lines) {
      for (const m of line.matchAll(/`([^`]+)`/g)) {
        let token = m[1].trim().split(/\s+/)[0];
        if (!token || token.includes('*') || token.startsWith('http') || token.includes('§')) continue;
        const cmd = line.match(/`(?:npm run|node) ([^`]+)`/);
        if (line.includes('npm run') && cmd) {
          const scriptName = cmd[1].trim().split(/\s+/)[0];
          if (!pkgScripts.has(scriptName)) bad.push(`${f}: npm run ${scriptName}`);
          continue;
        }
        if (/^(node|npm) /.test(m[1].trim())) {
          const cmdToken = m[1].trim().replace(/^(node|npm)\s+/, '').split(/\s+/)[0];
          if (cmdToken && !exists(cmdToken) && !exists(`product/${cmdToken}`)) bad.push(`${f}: 命令里的 ${cmdToken}`);
          continue;
        }
        const looksPath = token.includes('/') && /\.(md|mjs|json|yml|yaml|ts|tsx|kt|css|sqlite)$/.test(token);
        if (!looksPath) continue;
        if (!exists(token) && !exists(`product/${token}`)) bad.push(`${f}: ${token}`);
      }
    }
  }
  bad.length ? fail('A2', `悬空引用：${[...new Set(bad)].slice(0, 6).join('；')}`) : pass('A2', '指令文件里的路径与命令引用都存在');
})();

// A3 禁裸测量值（同一行有 F:/facts/ 或 ai-check:ignore A3 则豁免）
(() => {
  const re = /\d+\s*行|\d+\s*个|覆盖率\s*\d/;
  const bad = [];
  for (const f of instructionFiles()) {
    read(f).split('\n').forEach((line, i) => {
      if (!re.test(line)) return;
      if (/F:|\bfacts\/|ai-check:ignore A3/.test(line)) return;
      bad.push(`${f}:${i + 1}`);
    });
  }
  bad.length ? fail('A3', `裸测量值（补 F:/facts/ 或改成命令引用）：${bad.slice(0, 6).join('；')}`) : pass('A3', '指令文件没有裸测量值');
})();

// A4 专项不重复全局
(() => {
  const global = read('docs/ai/00-全局指令.md');
  const globalHeadings = new Set(global.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.trim()));
  const globalRules = new Set([...global.matchAll(/^- \*\*([^*]+)\*\*/gm)].map((m) => m[1].trim()));
  const bad = [];
  const specDir = path.join(aiDir, 'spec');
  const specs = fs.existsSync(specDir) ? fs.readdirSync(specDir).filter((f) => f.endsWith('.md')) : [];
  for (const f of specs) {
    const text = read(`docs/ai/spec/${f}`);
    for (const line of text.split('\n')) {
      if (!line.startsWith('## ')) continue;
      if (globalHeadings.has(line.trim())) bad.push(`spec/${f}: 标题重复「${line.trim()}」`);
    }
    if (/^## .*(优先级|谁批准)/m.test(text)) bad.push(`spec/${f}: 不得定义优先级/批准权`);
    for (const r of globalRules) if (text.includes(`**${r}**`)) bad.push(`spec/${f}: 重复全局规则「${r}」`);
  }
  bad.length ? fail('A4', bad.slice(0, 6).join('；')) : pass('A4', '专项未重复全局标题与优先级定义');
})();

// A5 时效
(() => {
  const today = new Date();
  let stale = 0;
  const missing = [];
  for (const f of instructionFiles()) {
    const m = read(f).match(/复核:\s*(\d{4}-\d{2}-\d{2})/);
    if (!m) { missing.push(f); continue; }
    const days = Math.floor((today - new Date(m[1])) / 86400e3);
    if (days > 90) { stale++; note('A5', `${f} 复核已过 ${days} 天，重读确认后更新日期`); }
  }
  if (missing.length) fail('A5', `缺少「复核: YYYY-MM-DD」头部：${missing.join('；')}`);
  else if (!stale) pass('A5', '指令文件复核日期都在 90 天内');
})();

// A6 注册表覆盖
(() => {
  const reg = read('docs/ai/REGISTRY.md');
  const rows = reg.split('\n').filter((l) => /^\|\s*`/.test(l));
  const registered = new Set();
  const refs = [];
  for (const line of rows) {
    const cells = line.split('|').map((c) => c.trim());
    const file = (cells[1] || '').replace(/`/g, '');
    if (!file) continue;
    registered.add(file);
    refs.push(file);
  }
  const must = ['AGENTS.md'];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
      const relPath = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!(relPath === 'docs/ai/plan' || relPath === 'docs/ai/spec')) walk(relPath); continue; }
      if (!e.name.endsWith('.md') || e.name === 'README.md') continue;
      must.push(relPath);
    }
  };
  walk('docs/ai');
  const missing = must.filter((f) => !registered.has(f));
  const dangling = refs.filter((f) => !exists(f));
  if (missing.length || dangling.length) {
    fail('A6', [missing.length ? `表外文件：${missing.join('；')}` : '', dangling.length ? `表内引用不存在：${dangling.join('；')}` : ''].filter(Boolean).join('；'));
  } else {
    pass('A6', `注册表覆盖 ${must.length} 份指令文件，引用全部存在`);
  }
})();

for (const [level, id, msg] of results) console.log(`[${level}] ${id} ${msg}`);
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `\n[ai-check] FAIL：${failed} 条红` : '\n[ai-check] OK：指令体系自检通过');
process.exit(failed ? 1 : 0);
