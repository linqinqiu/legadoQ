#!/usr/bin/env node
// 从 docs/ai/00-全局指令.md 的 ENTRY 区段生成根 AGENTS.md（幂等）。
// 用法：node product/scripts/ai/gen-entry.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = path.join(repoRoot, 'docs/ai/00-全局指令.md');
const OUT = path.join(repoRoot, 'AGENTS.md');
const BEGIN = '<!-- ENTRY:BEGIN -->';
const END = '<!-- ENTRY:END -->';

export function extractEntry(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  if (start < 0 || end < 0 || end <= start) throw new Error('00-全局指令.md 缺少 ENTRY 区段');
  return text.slice(start + BEGIN.length, end).replace(/\r\n/g, '\n').trim();
}

export function renderAgents(entry) {
  return [
    '# AGENTS.md — Agent 入口（自动生成，勿手改）',
    '',
    '> 权威源：`docs/ai/00-全局指令.md`（改它，别改我）。生成：`node product/scripts/ai/gen-entry.mjs`',
    '> 本文逐字节复制该文件 `ENTRY` 区段；`ai-check` 的 A1 比对一致性。',
    '',
    entry,
    '',
    '---',
    '> 角色与权限：`docs/ai/01-权限与角色.md`　授权表：`docs/ai/REGISTRY.md`　自检：`node product/scripts/ai/ai-check.mjs`',
    '',
  ].join('\n');
}

export function expectedAgents() {
  return renderAgents(extractEntry(fs.readFileSync(SRC, 'utf8')));
}

// 只有被直接执行时才写文件：ai-check 会 import 本模块，import 期间不得有副作用。
function main(argv) {
  const expected = expectedAgents();
  if (argv.includes('--check')) {
    const actual = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (actual !== expected) {
      console.error('[gen-entry] FAIL：AGENTS.md 与 00-全局指令.md 的 ENTRY 区段不一致，跑 node product/scripts/ai/gen-entry.mjs 重新生成');
      return 1;
    }
    console.log('[gen-entry] OK：AGENTS.md 与 ENTRY 区段一致');
    return 0;
  }
  fs.writeFileSync(OUT, expected);
  console.log('[gen-entry] 已生成 AGENTS.md');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
