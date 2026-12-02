import test from 'node:test'
import assert from 'node:assert/strict'
import { ORPHAN_PREVIEW_LIMIT, orphanPreview, orphanSummary } from '../src/lib/cacheOrphans'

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
