#!/usr/bin/env node
/**
 * 简繁词表的构建期指纹（G1-02-B / P5，ADR-03）。
 *
 * `openccData.ts` 由 opencc-js 的数据生成，五张表按固定顺序参与序列化；
 * 本脚本只读这张产物、算出 `sha256-128:<32hex>` 写回 `openccRevision.ts` 的
 * `VOCABULARY_REVISION`，不改任何表项。
 *
 *   node tools/gen-script-dict.mjs           # 重算并写回
 *   node tools/gen-script-dict.mjs --check   # 只比较，不一致退出 1（可进 CI）
 *
 * 约定：哈希对象是 `[S2T_CHARS, S2T_PHRASES, S2T_TW_CHARS, T2S_CHARS, T2S_PHRASES]`
 * 的 JSON 序列化（表顺序固定、字符串逐字节），因此与文件排版无关，只与内容有关。
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const dataPath = join(here, '../web/src/features/reader/dict/openccData.ts')
const revisionPath = join(here, '../web/src/features/reader/dict/openccRevision.ts')
const NAMES = ['S2T_CHARS', 'S2T_PHRASES', 'S2T_TW_CHARS', 'T2S_CHARS', 'T2S_PHRASES']

/** 取 `export const NAME = [ ... ]` 的数组字面量内容（字符串感知，避免被表里的 `]` 截断）。 */
function arrayLiteral(text, name) {
  const start = text.indexOf(`export const ${name} = [`)
  if (start < 0) throw new Error(`找不到 ${name}`)
  let i = text.indexOf('[', start) + 1
  let quote = null
  for (; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === ']') return text.slice(start + `export const ${name} = `.length, i + 1)
  }
  throw new Error(`${name} 没有闭合`)
}

function vocabularyRevision() {
  const text = readFileSync(dataPath, 'utf8')
  const tables = NAMES.map(name => {
    const literal = arrayLiteral(text, name).trim().replace(/^\[/, '').replace(/\]$/, '').replace(/,\s*$/, '')
    // openccData 里每张表是 `[...].join('|')`：先把字面量数组拼回与运行时一致的整串。
    return JSON.parse(`[${literal}]`).join('|')
  })
  const digest = createHash('sha256').update(JSON.stringify(tables)).digest('hex').slice(0, 32)
  return `sha256-128:${digest}`
}

const next = vocabularyRevision()
const current = readFileSync(revisionPath, 'utf8').match(/export const VOCABULARY_REVISION = '([^']*)'/)?.[1]
if (current == null) throw new Error('openccRevision.ts 里没有 VOCABULARY_REVISION')

if (process.argv.includes('--check')) {
  if (current !== next) {
    console.error(`词表指纹不一致：文件=${current} 实算=${next}`)
    console.error('请运行 node tools/gen-script-dict.mjs 后重跑')
    process.exit(1)
  }
  console.log(`词表指纹一致：${next}`)
} else {
  if (current === next) {
    console.log(`词表指纹未变：${next}`)
  } else {
    const updated = readFileSync(revisionPath, 'utf8')
      .replace(/export const VOCABULARY_REVISION = '[^']*'/, `export const VOCABULARY_REVISION = '${next}'`)
    writeFileSync(revisionPath, updated)
    console.log(`词表指纹已更新：${current} → ${next}`)
  }
}
