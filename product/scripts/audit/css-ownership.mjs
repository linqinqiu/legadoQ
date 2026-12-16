// CSS 归属审计（只读）：G8 解红前量化 styles.css 里到底有多少"属于某个特性"的样式。
// 用途见 docs/decisions/ADR-0002；口径与坑见 product/docs/facts/hotspots.md。
import fs from 'node:fs';

const FILE = 'web/src/styles.css';
const lines = fs.readFileSync(FILE, 'utf8').split(/\r?\n/);

const FEATURES = [
  ['source', '书源'], ['shelf', '书架'], ['reader', '阅读器'], ['ai', 'AI'],
  ['search', '搜索'], ['explore', '发现'], ['library', '书库'], ['health', '体检'],
  ['tts', '朗读'], ['book', '书籍'],
];

// ---- 行级归属：一行里出现该特性的类名即计入该特性（去重后统计总量）
const owned = new Set();
const rows = [];
for (const [prefix, name] of FEATURES) {
  const idx = [];
  lines.forEach((l, i) => { if (new RegExp(`\\.${prefix}[\\w-]*`).test(l)) idx.push(i); });
  idx.forEach((i) => owned.add(i));
  rows.push({ name, count: idx.length, idx });
}
rows.sort((a, b) => b.count - a.count);

// ---- @media 覆盖（决定哪些行必须连块搬）
const mediaRanges = [];
let depth = 0;
let start = -1;
for (let i = 0; i < lines.length; i += 1) {
  const l = lines[i];
  if (/@media/.test(l)) { start = i; depth = 0; }
  if (start >= 0) {
    depth += (l.match(/{/g) || []).length;
    depth -= (l.match(/}/g) || []).length;
    if (depth === 0 && i > start) { mediaRanges.push([start, i]); start = -1; }
  }
}

// ---- 连续区间（决定"整块切"到底能切多大）
function runsOf(idx) {
  const runs = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last && i === last.to + 1) last.to = i;
    else runs.push({ from: i, to: i });
  }
  return runs;
}

const total = lines.length;
console.log(`# ${FILE}`);
console.log(`行数 ${total}`);
console.log(`\n行级特性归属（去重）：${owned.size} 行（${((owned.size / total) * 100).toFixed(1)}%）`);
for (const r of rows) console.log(`  ${String(r.count).padStart(4)} ${r.name}`);

const src = rows.find((r) => r.name === '书源');
const srcRuns = runsOf(src.idx).sort((a, b) => (b.to - b.from) - (a.to - a.from));
console.log(`\n书源：${src.count} 行散在 ${srcRuns.length} 段，最长 ${srcRuns[0].to - srcRuns[0].from + 1} 行`);
console.log(`书源在 @media 内：${src.idx.filter((i) => mediaRanges.some(([a, b]) => i >= a && i <= b)).length} 行`);

const mediaLines = mediaRanges.reduce((n, [a, b]) => n + (b - a + 1), 0);
console.log(`\n@media：${mediaRanges.length} 块覆盖 ${mediaLines} 行（${((mediaLines / total) * 100).toFixed(1)}%）`);

const CAP = 6760;
const afterAll = total - owned.size;
console.log(`\n若全部迁出：${afterAll} 行，上限 ${CAP} → ${afterAll <= CAP ? '可达绿' : '仍红'}`);
const srcReader = total - (src.count + rows.find((r) => r.name === '阅读器').count);
console.log(`书源+阅读器：${srcReader} 行（余量 ${CAP - srcReader}）`);
