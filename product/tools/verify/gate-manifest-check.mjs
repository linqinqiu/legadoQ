#!/usr/bin/env node
// 真浏览器门禁的无参清单守卫：tools/verify 下每个检查脚本必须被 gate-manifest.json 归类。
// - run=full 的项由 gates.yml full job 用 `node tools/verify/gate-manifest-check.mjs --list`
//   读出的显式清单逐个执行，不再用通配 `*-check.mjs`；
// - run=manual 的项是需要参数/专用隔离环境的探针，必须写明调用方式与原因；
// - 目录里出现未归类的脚本、清单指向不存在的脚本、三项已知无参必失败的探针混进 full、
//   或 gates.yml 退回通配，都直接失败（漏列不能让测试静默消失）。
//
// 跑法：
//   node tools/verify/gate-manifest-check.mjs          # 校验清单与工作流绑定
//   node tools/verify/gate-manifest-check.mjs --list   # 供 CI 读取 full 清单（每行一个 tools/verify/... 路径）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../../..')
const MANIFEST_PATH = path.join(HERE, 'gate-manifest.json')
const GATES_WORKFLOW_PATH = path.join(REPO_ROOT, '.github/workflows/gates.yml')
const WORKFLOW_CALL = 'node tools/verify/gate-manifest-check.mjs --list'
const SELFCHECK = 'selfcheck.mjs'

// full 项允许声明的环境前提（与 gate-manifest.json 的 environments 对应）。
const FULL_TOKENS = new Set(['service', 'browser', 'vite', 'dist', 'jar', 'desktop', 'real-data'])
// manual 项必须至少有一条「为什么不能无参跑」的参数/环境前提。
const MANUAL_TOKEN = /^(?:arg|env):[A-Za-z0-9_.,-]+$/
// 三项已从源码确认「无参必失败」的探针：缺参数或缺专用隔离实例地址就退出/断言。
const KNOWN_MANUAL = [
  'backup-real-sample-check.mjs',
  'cache-range-check.mjs',
  'shelf-remove-offline-check.mjs',
]
// 这些纯静态无参检查是门禁的地基，不允许以任何理由从 full 清单里消失。
const REQUIRED_FULL = [
  'action-pins-check.mjs',
  'architecture-check.mjs',
  'delivery-check.mjs',
  'depth-check.mjs',
  'doc-hygiene-check.mjs',
  'feature-boundary-check.mjs',
  'gate-manifest-check.mjs',
  'md-table-check.mjs',
  'opensource-hygiene-check.mjs',
  'version-check.mjs',
]

function listScripts() {
  const scripts = fs.readdirSync(HERE)
    .filter(name => name.endsWith('-check.mjs') || name === SELFCHECK)
    .sort()
  return scripts
}

function inspect() {
  const errors = []
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    return { errors: [`无法读取或解析 ${path.relative(REPO_ROOT, MANIFEST_PATH)}：${error?.message ?? error}`], stats: null }
  }
  if (manifest?.schema !== 1 || !Array.isArray(manifest.entries)) {
    return { errors: ['gate-manifest.json 必须是 schema=1 且带 entries 数组'], stats: null }
  }
  const declaredTokens = new Set(Object.keys(manifest.environments ?? {}))
  const scripts = listScripts()
  const seen = new Set()
  const full = []
  const manual = []
  for (const entry of manifest.entries) {
    const file = entry?.file
    if (typeof file !== 'string' || !file || file.includes('/') || file.includes('\\')) {
      errors.push(`清单条目缺少合法 file：${JSON.stringify(entry)}`)
      continue
    }
    if (seen.has(file)) errors.push(`清单重复登记 ${file}`)
    seen.add(file)
    if (entry.run !== 'full' && entry.run !== 'manual') {
      errors.push(`${file}: run 只能是 full 或 manual，实际是 ${JSON.stringify(entry.run)}`)
      continue
    }
    const requires = Array.isArray(entry.requires) ? entry.requires : null
    if (!requires) {
      errors.push(`${file}: 必须声明 requires 数组（纯静态检查写 []）`)
      continue
    }
    if (entry.run === 'full') {
      for (const token of requires) {
        if (!FULL_TOKENS.has(token) || !declaredTokens.has(token)) {
          errors.push(`${file}: full 项声明了不受支持的环境前提 ${JSON.stringify(token)}（参数/专用地址类只能走 manual）`)
        }
      }
      full.push(entry)
    } else {
      const special = requires.filter(token => MANUAL_TOKEN.test(token))
      if (special.length === 0) errors.push(`${file}: manual 项必须在 requires 里写明 arg:... 或 env:... 原因`)
      for (const token of requires) {
        if (!special.includes(token) && !FULL_TOKENS.has(token)) errors.push(`${file}: manual 项声明了未知前提 ${JSON.stringify(token)}`)
      }
      if (typeof entry.invocation !== 'string' || !entry.invocation.trim()) errors.push(`${file}: manual 项必须写明 invocation`)
      if (typeof entry.why !== 'string' || !entry.why.trim()) errors.push(`${file}: manual 项必须写明 why（为什么不能无参跑）`)
      manual.push(entry)
    }
  }
  const disk = new Set(scripts)
  for (const file of scripts) {
    if (!seen.has(file)) errors.push(`tools/verify/${file} 未在 gate-manifest.json 归类：新增检查必须同时登记 full 或 manual`)
  }
  for (const file of seen) {
    if (!disk.has(file)) errors.push(`gate-manifest.json 登记了不存在的脚本 tools/verify/${file}`)
  }

  const manualFiles = manual.map(entry => entry.file).sort()
  if (JSON.stringify(manualFiles) !== JSON.stringify([...KNOWN_MANUAL].sort())) {
    errors.push(`manual 清单必须恰好是三项已知环境探针 [${KNOWN_MANUAL.join(', ')}]，实际 [${manualFiles.join(', ')}]：不允许悄悄把其它检查移出无参红线`)
  }
  const fullFiles = new Set(full.map(entry => entry.file))
  for (const file of REQUIRED_FULL) {
    if (!fullFiles.has(file)) errors.push(`${file} 必须留在 full 无参清单中（门禁地基，不允许静默消失）`)
  }

  // 工作流绑定：full job 必须从本清单读取，不得退回通配。
  let workflow = null
  try {
    workflow = fs.readFileSync(GATES_WORKFLOW_PATH, 'utf8').replace(/^\uFEFF/, '')
  } catch (error) {
    errors.push(`无法读取 .github/workflows/gates.yml：${error?.message ?? error}`)
  }
  if (workflow !== null) {
    if (!workflow.includes(`for f in $(${WORKFLOW_CALL})`)) {
      errors.push(`.github/workflows/gates.yml: full job 必须用 \`for f in $(${WORKFLOW_CALL})\` 读取显式清单`)
    }
    if (workflow.includes('tools/verify/*-check.mjs')) {
      errors.push('.github/workflows/gates.yml: 仍存在 tools/verify/*-check.mjs 通配，不得退回通配执行')
    }
  }

  return {
    errors,
    stats: {
      scripts: scripts.length,
      fullChecks: full.filter(entry => entry.file !== SELFCHECK).length,
      fullEntries: full.length,
      manual: manual.length,
    },
  }
}

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--list') || args.length > 1) {
  console.error('用法：node tools/verify/gate-manifest-check.mjs [--list]')
  process.exitCode = 2
} else {
  const { errors, stats } = inspect()
  if (errors.length > 0) {
    for (const error of errors) console.error(`FAIL  ${error}`)
    console.error(`\ngate-manifest-check: FAIL ${errors.length} 条清单问题`)
    process.exitCode = 1
  } else if (args[0] === '--list') {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8').replace(/^\uFEFF/, ''))
    for (const entry of manifest.entries) {
      if (entry.run === 'full') process.stdout.write(`tools/verify/${entry.file}\n`)
    }
  } else {
    console.log(`gate-manifest-check: PASS（tools/verify 共 ${stats.scripts} 个脚本全部归类：${stats.fullEntries} 个 full 无参项（含 ${stats.fullChecks} 个 *-check.mjs 与 selfcheck），${stats.manual} 个 manual 环境探针；gates.yml full 经 --list 读取）`)
  }
}
