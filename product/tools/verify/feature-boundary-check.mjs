#!/usr/bin/env node
/**
 * 前端模块边界门禁（③ 工程化）
 *
 * 为什么需要：`src/` 下已经有 7 个顶层目录（app / components / features / i18n / lib / plugins / ui），
 * 但"谁能 import 谁"一直只写在文档里。实测当前有 2 处 `plugins -> features` 的反向依赖，
 * 都是历史欠账；没有门禁时这两处会缓慢复制，最后 plugins 与 features 互相咬合成一团。
 *
 * 规则（方向 = 允许的依赖方向）：
 *   R1 plugins/** 不得 import features/**         —— 插件依赖功能内部实现，等于把插件焊死在某个 feature 上
 *   R2 lib|ui|components|i18n 不得 import features|app|plugins —— 底层不得反向依赖上层
 *   R3 features/X 不得 import features/Y（X≠Y）    —— 跨 feature 走 lib/ 暴露的契约
 *   R4 features/** 不得 import app/**              —— app 是装配层，feature 不能反向知道路由/页面
 *
 * 存量负债不掩盖：既有的 2 处写在 `feature-boundary-baseline.json` 里，门禁只拦**新增**。
 * 基线只缩不放 —— 修好一处就把那一行删掉；新增违规必须当场修，不许往基线里加。
 *
 * 用法：
 *   node product/tools/verify/feature-boundary-check.mjs          # 校验（CI 用）
 *   node product/tools/verify/feature-boundary-check.mjs --report # 只报告，不因新增失败（本地排查）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '../..')
const SRC = path.join(WEB, 'web', 'src')
const BASELINE = path.join(HERE, 'baselines', 'feature-boundary.json')
const REPORT_ONLY = process.argv.includes('--report')

const LAYERS = ['app', 'components', 'features', 'i18n', 'lib', 'plugins', 'ui']
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g

/** 从 src 出发，把相对路径 import 解到 `src/` 下的实际文件（去掉扩展名）。 */
function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null // 裸模块（react/@/…）不参与边界判断
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return path.relative(SRC, candidate).split(path.sep).join('/')
  }
  return null
}

function layerOf(rel) {
  const first = rel.split('/')[0]
  return LAYERS.includes(first) ? first : null
}

function featureOf(rel) {
  const parts = rel.split('/')
  return parts[0] === 'features' ? parts[1] : null
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

function ruleViolation(fromRel, toRel) {
  const from = layerOf(fromRel)
  const to = layerOf(toRel)
  if (!from || !to) return null
  if (from === 'plugins' && to === 'features') return 'R1 plugins→features'
  if ((from === 'lib' || from === 'ui' || from === 'components' || from === 'i18n') && (to === 'features' || to === 'app' || to === 'plugins')) return `R2 ${from}→${to}`
  if (from === 'features' && to === 'features') {
    const a = featureOf(fromRel)
    const b = featureOf(toRel)
    if (a && b && a !== b) return `R3 features/${a}→features/${b}`
  }
  if (from === 'features' && to === 'app') return 'R4 features→app'
  return null
}

const violations = []
for (const file of walk(SRC)) {
  const fromRel = path.relative(SRC, file).split(path.sep).join('/')
  const text = fs.readFileSync(file, 'utf8')
  for (const match of text.matchAll(IMPORT_RE)) {
    const toRel = resolveImport(file, match[1])
    if (!toRel) continue
    const rule = ruleViolation(fromRel, toRel)
    if (rule) violations.push({ file: fromRel, target: toRel, rule, key: `${fromRel} -> ${toRel}` })
  }
}

const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : { entries: [] }
const baselineKeys = new Set(baseline.entries.map(e => e.key))
const known = violations.filter(v => baselineKeys.has(v.key))
const fresh = violations.filter(v => !baselineKeys.has(v.key))
const stale = baseline.entries.filter(e => !violations.some(v => v.key === e.key))

for (const v of violations) {
  const mark = baselineKeys.has(v.key) ? '基线' : '新增'
  console.log(`[${mark}] ${v.rule}: ${v.file} -> ${v.target}`)
}
if (stale.length) {
  const lines = stale.map(e => `  ${e.key}  ← 已消除，请从基线删除`).join('\n')
  console.log(`\n基线里有 ${stale.length} 条已不再违反（基线只缩不放）：\n${lines}`)
}

console.log(`\nfeature-boundary: 违规 ${violations.length}（基线 ${known.length} + 新增 ${fresh.length}），已消除 ${stale.length}`)
const failed = fresh.length > 0 || stale.length > 0
if (failed && !REPORT_ONLY) {
  console.log('\nFAIL：新增越界依赖或基线未同步，见上方 [新增] / 已消除 行。')
  process.exit(1)
}
console.log(REPORT_ONLY && failed ? 'REPORT-ONLY：未以失败退出' : 'PASS')
