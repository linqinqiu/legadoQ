#!/usr/bin/env node
/**
 * R03 观测期的只读汇总：把 `server.log` 里的 `progress-conflict would-overwrite` 行数成判据能用的数。
 *
 * 只读日志、不连服务、不写任何东西。判据口径见
 * `docs/research/ecosystem/07-legadoq/附-R03-切on判据-2026-12-11.md`：
 *   观测 ≥7 天、would-conflict ≥10 次且分布 ≥3 本书、单书 ≤30%、旧客户端占比 ≤20%。
 *
 * 用法：
 *   node scripts/progress-conflict-report.mjs                    # 默认读 product/server.log
 *   node scripts/progress-conflict-report.mjs --log <path>       # 指定日志
 *   node scripts/progress-conflict-report.mjs --json             # 机器可读
 *
 * 日志行由 `Database.saveProgressChecked` 的 dry-run 分支产出（`ReadingDao.kt`）：
 *   progress-conflict would-overwrite source=… book=… expected=… current=… chapter=旧->新
 */

import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const LINE = /progress-conflict would-overwrite source=(\S+) book=(\S+) expected=(\S+) current=(\S+) chapter=(-?\d+)->(-?\d+)/

/** 判据阈值（与 R03 附文档 §3 同源；改这里要同时改文档）。 */
export const THRESHOLDS = {
  minDays: 7,
  minEvents: 10,
  minBooks: 3,
  maxSingleBookShare: 0.3,
  maxLegacyShare: 0.2,
}

export function parseLines(text) {
  const events = []
  for (const line of text.split(/\r?\n/)) {
    const m = LINE.exec(line)
    if (!m) continue
    events.push({
      sourceId: m[1],
      bookUrl: m[2],
      expected: m[3] === 'null' ? null : Number(m[3]),
      current: m[4] === 'null' ? null : Number(m[4]),
      fromChapter: Number(m[5]),
      toChapter: Number(m[6]),
    })
  }
  return events
}

export function summarize(events) {
  const books = new Map()
  const deltas = new Map()
  let missingExpected = 0
  for (const e of events) {
    books.set(e.bookUrl, (books.get(e.bookUrl) ?? 0) + 1)
    if (e.expected == null) missingExpected += 1
    const delta = Math.abs(e.toChapter - e.fromChapter)
    deltas.set(delta, (deltas.get(delta) ?? 0) + 1)
  }
  const total = events.length
  const sortedBooks = [...books.entries()].sort((a, b) => b[1] - a[1])
  return {
    total,
    books: sortedBooks.length,
    topBook: sortedBooks[0] ?? null,
    topBookShare: total > 0 && sortedBooks[0] ? sortedBooks[0][1] / total : 0,
    chapterJumps: Object.fromEntries([...deltas.entries()].sort((a, b) => a[0] - b[0])),
    multiChapterJumps: [...deltas.entries()].filter(([d]) => d >= 2).reduce((n, [, c]) => n + c, 0),
    // 日志里没有「无 If-Match」的写计数；这里只能给「expected 为空」的冲突行，仅供参考。
    missingExpected,
  }
}

export function verdicts(summary, thresholds = THRESHOLDS) {
  return [
    {
      key: 'events',
      label: `would-conflict ≥ ${thresholds.minEvents} 次`,
      pass: summary.total >= thresholds.minEvents,
      detail: `${summary.total} 次`,
    },
    {
      key: 'books',
      label: `分布 ≥ ${thresholds.minBooks} 本书`,
      pass: summary.books >= thresholds.minBooks,
      detail: `${summary.books} 本`,
    },
    {
      key: 'concentration',
      label: `单书占比 ≤ ${Math.round(thresholds.maxSingleBookShare * 100)}%`,
      pass: summary.total === 0 || summary.topBookShare <= thresholds.maxSingleBookShare,
      detail: summary.topBook ? `${Math.round(summary.topBookShare * 100)}%（最热一本）` : '无事件',
    },
    {
      key: 'days',
      label: `观测时长 ≥ ${thresholds.minDays} 天`,
      pass: null,
      detail: '日志无时间戳，需人工按首末行日期核对',
    },
  ]
}

function main(argv) {
  const at = argv.indexOf('--log')
  const logPath = resolve(at >= 0 && argv[at + 1] ? argv[at + 1] : 'product/server.log')
  if (!existsSync(logPath)) {
    console.error(`[report] 找不到日志：${logPath}`)
    console.error('[report] 用 --log <path> 指定；桌面版默认是 <安装目录>/server.log')
    process.exitCode = 2
    return
  }
  const events = parseLines(readFileSync(logPath, 'utf8'))
  const summary = summarize(events)
  const checks = verdicts(summary)
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ log: logPath, summary, checks }, null, 2))
    return
  }
  console.log(`日志：${logPath}`)
  console.log(`would-conflict：${summary.total} 次，涉及 ${summary.books} 本书`)
  if (Object.keys(summary.chapterJumps).length) {
    console.log(`章差分布（|新-旧|）：${JSON.stringify(summary.chapterJumps)}`)
    console.log(`跨 ≥2 章的冲突：${summary.multiChapterJumps} 次（护栏的合法目标）`)
  }
  console.log('判据：')
  for (const c of checks) {
    const mark = c.pass === null ? '?' : c.pass ? '✔' : '✘'
    console.log(`  ${mark} ${c.label} —— ${c.detail}`)
  }
  const allPass = checks.every((c) => c.pass !== false)
  console.log(allPass ? '结论：判据未出现不满足项（仍需人工核对观测天数）。' : '结论：尚未达到切 on 的判据。')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2))
}
