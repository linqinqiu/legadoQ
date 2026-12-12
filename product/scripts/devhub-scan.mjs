#!/usr/bin/env node
/**
 * devhub-scan.mjs —— 生成「历史成果」manifest，供人工确认后提交给
 * POST /api/devhub/import-manifest。
 *
 * 只读：不写库、不改工作树、不提交。输出是一份 JSON，人先删改（补充专项、
 * 去掉不该入库的条目）再导出给看板。
 *
 * 用法：
 *   node product/scripts/devhub-scan.mjs                     # 打印到 stdout
 *   node product/scripts/devhub-scan.mjs --out manifest.json  # 写到文件
 *   node product/scripts/devhub-scan.mjs --limit 20           # 先抽样看看
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

const argv = process.argv.slice(2)
const outIndex = argv.indexOf('--out')
const limitIndex = argv.indexOf('--limit')
const outPath = outIndex >= 0 ? argv[outIndex + 1] : null
const limit = limitIndex >= 0 ? Number(argv[limitIndex + 1]) || 0 : 0

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** 只认相对路径，且必须在 docs/ 下：manifest 是给「历史成果」用的，不是通用文件索引。 */
function classify(path) {
  const kind = path.includes('/research/') ? 'DOC'
    : path.includes('/sessions/') ? 'REPORT'
    : path.includes('/engineering/') ? 'DOC'
    : path.includes('/development/') ? 'DOC'
    : 'DOC'
  const tag = path.includes('/research/') ? '研究'
    : path.includes('/sessions/') ? '会话'
    : path.includes('/engineering/') ? '工程'
    : path.includes('/development/') ? '规范'
    : '文档'
  const specialties = ['reader', 'source', 'data', 'toc', 'cache', 'backup', 'ui', 'agent', 'devhub', 'sandbox', 'tts']
  const specialty = specialties.find((key) => basename(path).toLowerCase().includes(key))?.toUpperCase() ?? 'ENG'
  return { kind, tag, specialty }
}

function history(path) {
  // 一次 git log 拿全：首行最新、末行最早；`--` 防止路径被当成 rev。
  const lines = git('log', '--format=%H%x00%aI', '--', path).split('\n').filter(Boolean)
  const last = lines[0]?.split('\0') ?? []
  const first = lines[lines.length - 1]?.split('\0') ?? []
  return {
    firstCommit: first[0] ?? null,
    lastCommit: last[0] ?? null,
    lastDate: last[1] ?? null,
  }
}

const files = git('ls-files', 'docs').split('\n').filter((f) => f.endsWith('.md'))
const items = []
for (const path of files.slice(0, limit || undefined)) {
  const bytes = readFileSync(resolve(path))
  const { kind, tag, specialty } = classify(path)
  const hist = history(path)
  items.push({
    path,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    kind,
    specialty,
    tag,
    ...hist,
  })
}

const manifest = {
  generatedAt: new Date().toISOString(),
  baseCommit: git('rev-parse', 'HEAD'),
  scanned: items.length,
  items,
}
const text = JSON.stringify(manifest, null, 2) + '\n'
if (outPath) {
  writeFileSync(resolve(outPath), text, 'utf8')
  console.error(`[devhub-scan] 已写出 ${outPath}：${items.length} 份文档（人工确认后 POST /api/devhub/import-manifest）`)
} else {
  process.stdout.write(text)
}
