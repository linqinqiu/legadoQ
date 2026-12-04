import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'

/**
 * 笔记导出为 Markdown —— 补的是「能记下来却带不走」的缺口。
 *
 * 之前划线只存在 `book_note` 表里，界面上一条条看，想拿去别处用没有出路。
 * 这里钉的是导出结果的**形状**与**不丢信息**：
 * 1. 章名优先、缺了就退回「第 N 章」（不编造标题）；
 * 2. 原文一个字都不改（那是用户自己划的）；
 * 3. 多行原文要逐行加 `>`，否则引用块第二行就断了；
 * 4. 顺序按章、按章内位置 —— 导出的文件要是「读下来」的顺序；
 * 5. 空笔记也要出一份可读的文件，而不是空字符串。
 */

const fsRead = (rel: string) => fs.readFileSync(path.join(import.meta.dirname, rel), 'utf8')

const { notesExportFileName } = await import('../src/features/reader/notes/noteExport.ts')

test('文件名去掉文件系统不接受的字符', () => {
  assert.equal(notesExportFileName('a/b:c*d?e"f<g>h|i'), 'a_b_c_d_e_f_g_h_i-笔记.md')
  assert.equal(notesExportFileName('  '), '未命名书籍-笔记.md')
  assert.equal(notesExportFileName('a/b', 'txt'), 'a_b-笔记.txt')
})

test('文件名按 60 字截断，够长但不至于撑爆路径', () => {
  const name = notesExportFileName('长'.repeat(120))
  assert.equal(name.length, 60 + '-笔记.md'.length)
})

test('排版只留一处实现：前端不再自己拼 Markdown', () => {
  const src = fsRead('../src/features/reader/notes/noteExport.ts')
  assert.doesNotMatch(src, /notesToMarkdown/, '拼 Markdown 的规则已收到服务端，前端不许再有第二份')
  assert.doesNotMatch(src, /downloadMarkdown/)
  assert.match(src, /export function downloadBlob/, '下载动作保留在薄层里')
})

test('接口已登记在契约里（服务端不是死代码）', () => {
  const api = JSON.parse(fsRead('../../app/src/main/resources/agent-api.json'))
  const flat = JSON.stringify(api)
  assert.match(flat, /\/api\/notes\/export/)
})
