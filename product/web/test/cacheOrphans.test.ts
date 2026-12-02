import test from 'node:test'
import assert from 'node:assert/strict'
import { ORPHAN_PREVIEW_LIMIT, orphanExportFileName, orphanExportText, orphanPreview, orphanSummary } from '../src/lib/cacheOrphans'

/**
 * 「旧缓存」摘要（正文缓存身份模型 2026-12-02）。
 *
 * 关键口径只有一个：**目录未知时什么都不说**。服务端在拿不到目录时返回
 * `tocKnown=false` + 空列表；前端若把空列表当成「没有旧缓存」，用户会以为
 * 缓存是干净的，实际上服务端压根没判过。
 */

test('目录未知时不给结论，哪怕列表里恰好为空', () => {
  assert.equal(orphanSummary(undefined, []), null)
  assert.equal(orphanSummary(false, []), null)
  assert.equal(orphanSummary(false, [{ chapterUrl: 'c1' }]), null, 'tocKnown=false 时列表内容不可信')
})

test('目录已知且没有旧缓存：不打扰用户', () => {
  assert.equal(orphanSummary(true, []), null)
  assert.equal(orphanSummary(true, undefined), null)
})

test('目录已知且有旧缓存：报章数与总字数', () => {
  assert.equal(
    orphanSummary(true, [
      { chapterUrl: 'c1', wordCount: 2000 },
      { chapterUrl: 'c2', wordCount: 1500 },
    ]),
    '另有 2 章旧缓存已不在当前目录（约 3500 字）',
  )
})

test('字数缺失（旧服务端/没有正文）时只报章数，不报 0 字', () => {
  assert.equal(orphanSummary(true, [{ chapterUrl: 'c1' }]), '另有 1 章旧缓存已不在当前目录')
})

test('展开只列前几张，长书不会一次撑爆弹窗', () => {
  const orphans = Array.from({ length: ORPHAN_PREVIEW_LIMIT + 3 }, (_, i) => ({ chapterUrl: `c${i}` }))
  assert.equal(orphanPreview(orphans).length, ORPHAN_PREVIEW_LIMIT)
  assert.equal(orphanPreview(orphans)[0].chapterUrl, 'c0')
  assert.equal(orphanPreview(undefined).length, 0)
  assert.equal(orphanPreview(orphans, 0).length, 0, '上限为 0 时不列')
})

const stamp = new Date(2026, 11, 2, 9, 5)

test('导出文本每章带原地址：地址是把正文对回旧章节的唯一凭据', () => {
  const text = orphanExportText(
    '测试书',
    [
      { chapterUrl: 'https://src.com/book/1/c2', title: '第二章', content: '乙乙' },
      { chapterUrl: 'https://src.com/book/1/c3', title: '第三章', content: '   ' },
    ],
    stamp,
  )
  assert.match(text, /书名：测试书/)
  assert.match(text, /导出于：2026-12-02 09:05/)
  assert.match(text, /共 2 章旧缓存/)
  assert.match(text, /===== 第 1 章：第二章 =====/)
  assert.match(text, /原地址：https:\/\/src\.com\/book\/1\/c2/)
  assert.match(text, /乙乙/)
  assert.match(text, /（正文为空）/, '空白正文要显式说空，不能静默跳过')
})

test('导出文件名去掉路径与 Windows 非法字符，且带日期', () => {
  assert.equal(orphanExportFileName('a/b:c*?', stamp), 'a_b_c__-旧缓存-20261202.txt')
  assert.equal(orphanExportFileName('', stamp), '未知书籍-旧缓存-20261202.txt')
})
