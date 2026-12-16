// styles.css 归属切分器（默认 dry-run，`--apply` 才写盘）。
// 目的：把属于某个特性的完整 CSS 规则搬到 features/<x>/<x>.css，保持规则内部与规则之间的原有相对次序。
// 决策依据：docs/decisions/ADR-0002-g8-split-by-ownership.md
// 安全约束：
//   1. 只搬"整条规则"（selector{...}）与"整块 at-rule"（@media 等）；不拆规则、不拆媒体查询。
//   2. 一条规则的 selector 里若同时出现两个及以上特性的类名，留在原地（跨特性共用）。
//   3. 只搬"单特性独占"的规则。
//   4. 任何一条规则/注释不确定归属，一律留在原地。
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'web/src/styles.css';
const APPLY = process.argv.includes('--apply');

const TARGETS = [
  { prefix: 'source', dir: 'features/sources', file: 'sources.css' },
  { prefix: 'reader', dir: 'features/reader', file: 'reader.css' },
  { prefix: 'shelf', dir: 'features/shelf', file: 'shelf.css' },
  { prefix: 'ai', dir: 'features/ai', file: 'ai.css' },
];
const prefixToTarget = new Map(TARGETS.map((t) => [t.prefix, t]));

const text = fs.readFileSync(SRC, 'utf8');
const lines = text.split(/\r?\n/);

// ---------- 1. 按花括号深度把文件切成 chunk ----------
const chunks = [];
let i = 0;
let start = 0;
let depth = 0;
let inComment = false;
let quote = null;

function pushChunk(endExclusive) {
  const raw = text.slice(start, endExclusive);
  if (raw.trim() === '') {
    start = endExclusive;
    return;
  }
  chunks.push({ from: start, to: endExclusive, raw });
  start = endExclusive;
}

while (i < text.length) {
  const c = text[i];
  const n = text[i + 1];
  if (inComment) {
    if (c === '*' && n === '/') { inComment = false; i += 2; continue; }
    i += 1; continue;
  }
  if (quote) {
    if (c === '\\') { i += 2; continue; }
    if (c === quote) quote = null;
    i += 1; continue;
  }
  if (c === '/' && n === '*') { inComment = true; i += 2; continue; }
  if (c === '"' || c === "'") { quote = c; i += 1; continue; }
  if (c === '{') { depth += 1; i += 1; continue; }
  if (c === '}') {
    depth -= 1;
    i += 1;
    if (depth === 0) pushChunk(i);
    continue;
  }
  if (depth === 0 && c === ';') { i += 1; pushChunk(i); continue; }
  i += 1;
}
pushChunk(text.length);

// 行号区间（1 起）
for (const ch of chunks) {
  ch.fromLine = text.slice(0, ch.from).split('\n').length;
  ch.toLine = ch.fromLine + ch.raw.split('\n').length - 1;
}

// ---------- 2. 判定归属 ----------
const TOKEN = /\.([A-Za-z_][\w-]*)/g;
function classesIn(sel) {
  return [...sel.matchAll(TOKEN)].map((m) => m[1]);
}
function featureOf(token) {
  for (const [prefix, t] of prefixToTarget) {
    if (token === prefix || token.startsWith(`${prefix}-`)) return t;
  }
  return null;
}

function classify(chunk) {
  const raw = chunk.raw.trim();
  if (raw.startsWith('/*')) return { own: null, why: '注释' };
  const brace = raw.indexOf('{');
  if (brace < 0) return { own: null, why: '语句' };
  const head = raw.slice(0, brace).trim();

  if (head.startsWith('@')) {
    // at-rule：整个块要么整体搬，要么不搬；要求内部所有规则同属一个特性
    const inner = raw.slice(brace);
    const innerSegs = inner.split('}').slice(0, -1);
    const feats = new Set();
    let simple = true;
    for (const seg of innerSegs) {
      const h = seg.slice(0, seg.indexOf('{') + 1);
      const cls = classesIn(h);
      const own = [...new Set(cls.map(featureOf).filter(Boolean))];
      if (own.length > 1) { simple = false; break; }
      if (own.length === 0) { simple = false; break; }
      own.forEach((o) => feats.add(o.prefix));
    }
    if (simple && feats.size === 1) {
      return { own: prefixToTarget.get([...feats][0]), why: '整块 at-rule' };
    }
    return { own: null, why: 'at-rule 内混有非目标规则' };
  }

  const cls = classesIn(head);
  const own = [...new Set(cls.map(featureOf).filter(Boolean))];
  if (own.length === 0) return { own: null, why: '通用' };
  if (own.length > 1) return { own: null, why: '跨特性共用 selector' };
  return { own: prefixToTarget.get(own[0].prefix), why: '单特性' };
}

// ---------- 3. 冲突报告：同一"类集合"在搬走与留下两侧都设了同一属性 ----------
const DECL = /([a-z-]+)\s*:/gi;
function declProps(raw) {
  const body = raw.slice(raw.indexOf('{') + 1);
  return new Set([...body.matchAll(DECL)].map((m) => m[1].toLowerCase()));
}
function signature(head) {
  return classesIn(head).sort().join('.');
}

// 初次归类
for (const ch of chunks) ch.verdict = classify(ch);

// 级联安全规则（会自动收敛）：
//   搬出的规则在新文件里排在"整份 styles.css 之后"，因此凡是原本排在某条留下规则**之前**、
//   又与它同 selector 类集合且设了同名属性的规则，搬走后优先级会翻转——这类规则不搬，留在原地。
//   重复到不再出现新的危险规则为止。
const held = new Set();
let danger = [];
do {
  danger = [];
  const keptChunks = chunks.filter((c) => !c.verdict.own || held.has(c));
  const keptBySig = new Map();
  for (const ch of keptChunks) {
    const brace = ch.raw.indexOf('{');
    if (brace < 0) continue;
    const sig = signature(ch.raw.slice(0, brace));
    if (!sig) continue;
    if (!keptBySig.has(sig)) keptBySig.set(sig, []);
    keptBySig.get(sig).push(ch);
  }
  for (const ch of chunks) {
    if (!ch.verdict.own || held.has(ch)) continue;
    const brace = ch.raw.indexOf('{');
    if (brace < 0) continue;
    const sig = signature(ch.raw.slice(0, brace));
    if (!sig) continue;
    for (const other of keptBySig.get(sig) ?? []) {
      if (other.from <= ch.from) continue; // 留下的本来就在后面：搬走后仍然在后面，不翻转
      const a = declProps(ch.raw);
      const b = declProps(other.raw);
      const same = [...a].filter((p) => b.has(p));
      if (same.length > 0) {
        danger.push({ chunk: ch, prefix: ch.verdict.own.prefix, sig, prop: same.join(','), movedLine: ch.fromLine, keptLine: other.fromLine });
        break;
      }
    }
  }
  for (const d of danger) held.add(d.chunk);
} while (danger.length > 0);

const movedBy = new Map();
const kept = [];
for (const ch of chunks) {
  if (ch.verdict.own && !held.has(ch)) {
    const list = movedBy.get(ch.verdict.own.prefix) ?? [];
    list.push(ch);
    movedBy.set(ch.verdict.own.prefix, list);
  } else {
    kept.push(ch);
  }
}

// ---------- 4. 报告 ----------
console.log(`文件 ${SRC}：${lines.length} 行，${chunks.length} 个 chunk`);
let movedTotal = 0;
for (const t of TARGETS) {
  const list = movedBy.get(t.prefix) ?? [];
  const n = list.map((c) => c.raw).join('').split(/\r?\n/).length;
  movedTotal += n;
  const first = list.length > 0 ? Math.min(...list.map((c) => c.fromLine)) : 0;
  console.log(`  ${t.file}: ${list.length} 条规则 / ${n} 行（原首次出现于第 ${first} 行）`);
}
const keptText = kept.map((c) => c.raw).join('');
const keptLines = keptText.split(/\r?\n/).length;
console.log(`  留在 styles.css：${kept.length} 个 chunk / ${keptLines} 行`);
console.log(`搬出合计 ${movedTotal} 行；预估 styles.css → ${keptLines} 行（上限 6760）`);
console.log(`\n为保级联次序而留在原地的规则：${held.size} 条`);
for (const d of danger) {
  console.log(`  保留 ${d.prefix} .${d.sig} 属性[${d.prop}] 行${d.movedLine}（后面行${d.keptLine} 有同名规则）`);
}

const reasons = {};
for (const ch of chunks) {
  const k = ch.verdict.why;
  reasons[k] = (reasons[k] || 0) + 1;
}
console.log('\n未搬原因分布：', reasons);

// ---------- 5. 写盘 ----------
if (!APPLY) {
  console.log('\n[dry-run] 未写盘。加 --apply 执行。');
  process.exit(0);
}

const header = (title, prefix) => [
  `/* ${title}`,
  ` * 由 product/scripts/audit/css-split.mjs 从 web/src/styles.css 切出（ADR-0002）。`,
  ` * 归属判定：selector 里只出现 .${prefix}-* 类名，且整块完整；跨特性共用与 @media 混块留在 styles.css。`,
  ` * 迁移批次：批 1+2（书源/阅读器/书架/AI）。 */
`,
  '',
].join('\n');

for (const t of TARGETS) {
  const list = movedBy.get(t.prefix) ?? [];
  if (list.length === 0) continue;
  const body = list.map((c) => c.raw.replace(/^\n+/, '').replace(/\s+$/, '')).join('\n\n');
  fs.mkdirSync(path.join('web/src', t.dir), { recursive: true });
  fs.writeFileSync(path.join('web/src', t.dir, t.file), header(t.dir, t.prefix) + body + '\n', 'utf8');
  console.log(`written web/src/${t.dir}/${t.file} (${list.length} 条)`);
}

fs.writeFileSync(SRC, keptText, 'utf8');
console.log(`rewritten ${SRC}: ${keptText.split(/\r?\n/).length} 行`);
