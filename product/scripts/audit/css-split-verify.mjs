// 切分完整性校验：切分前后"全部规则文本"必须逐条等价（只允许重排，不允许增删改）。
// 用法：node scripts/audit/css-split-verify.mjs [原文件路径]
// 原文件默认从 git 取 HEAD 版本；对比对象 = 现在的 styles.css + 四个迁出文件。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const ORIG = process.argv[2] ?? 'HEAD:product/web/src/styles.css';
const SPLIT = [
  'web/src/styles.css',
  'web/src/features/sources/sources.css',
  'web/src/features/shelf/shelf.css',
  'web/src/features/reader/reader.css',
  'web/src/features/ai/ai.css',
];

function stripComments(t) {
  return t.replace(/\/\*[\s\S]*?\*\//g, '');
}
function rulesOf(t) {
  const src = stripComments(t);
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of src) {
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    cur += ch;
    if (depth === 0 && ch === '}') {
      out.push(cur.replace(/\s+/g, ' ').trim());
      cur = '';
    }
  }
  return out;
}

const original = execFileSync('git', ['show', ORIG], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const before = rulesOf(original);

const after = [];
for (const f of SPLIT) {
  const text = fs.readFileSync(f, 'utf8');
  // 只统计真正的规则（含花括号的 chunk），文件头注释已被 stripComments 去掉
  after.push(...rulesOf(text));
}

const count = (list) => {
  const m = new Map();
  for (const r of list) m.set(r, (m.get(r) ?? 0) + 1);
  return m;
};
const a = count(before);
const b = count(after);

const missing = [];
const added = [];
for (const [k, v] of a) {
  const got = b.get(k) ?? 0;
  if (got < v) missing.push(k);
}
for (const [k, v] of b) {
  const had = a.get(k) ?? 0;
  if (had < v) added.push(k);
}

console.log(`切分前规则 ${before.length} 条（${ORIG}）`);
console.log(`切分后规则 ${after.length} 条（${SPLIT.length} 个文件）`);
if (missing.length === 0 && added.length === 0) {
  console.log('OK：规则集合逐条一致，只发生了重排');
  process.exit(0);
}
console.log(`丢失 ${missing.length} 条：`);
for (const r of missing.slice(0, 10)) console.log('  -', r.slice(0, 120));
console.log(`新增/改动 ${added.length} 条：`);
for (const r of added.slice(0, 10)) console.log('  +', r.slice(0, 120));
process.exit(1);
