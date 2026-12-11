import test from 'node:test'
import assert from 'node:assert/strict'
import { effectiveScrollPosition, hasRestorableBody, planRestore } from '../src/features/reader/content/restorePosition'

/**
 * 首屏恢复的优先级判据（A5-1：从 `ReaderScreen.handleChapterLoaded` 抽出的纯函数）。
 *
 * 这一组钉的是审计 §3.2 的「三套位置表示」口径：**逻辑位置（字符偏移 + 校验值）优先，
 * 滚动比例只作旧数据退路，续接推进不做任何定位**。以后要往「段落锚点单主键」收敛，
 * 改这里即可验证新优先级，不必进 2300 行的组件里读三元表达式。
 */

test('planRestore - 起始章有 charOffset+checksum：给逻辑位置，同时保留存下的滚动比例作首帧预置', () => {
  const plan = planRestore({
    advancing: false,
    alreadyRestored: false,
    isStartChapter: true,
    saved: { scrollPosition: 0.42, charOffset: 128, paragraphAnchor: 'p4', positionChecksum: 'abc' },
  })
  assert.deepEqual(plan.logical, { charOffset: 128, paragraphAnchor: 'p4', positionChecksum: 'abc' })
  assert.equal(plan.scrollPosition, 0.42, '逻辑位置可用时仍按原语义预置滚动比例（首帧不跳章首）')
})

test('planRestore - 有偏移但没 checksum：旧数据不可信，只退回滚动比例', () => {
  const plan = planRestore({
    advancing: false,
    alreadyRestored: false,
    isStartChapter: true,
    saved: { scrollPosition: 0.37, charOffset: 90, paragraphAnchor: 'p2', positionChecksum: '' },
  })
  assert.equal(plan.logical, null, '排版变过之后裸 charOffset 指的不是同一段（见 logicalPosition 的口径）')
  assert.equal(plan.scrollPosition, 0.37)
})

test('planRestore - 续接推进：不定位，滚动比例由 effectiveScrollPosition 变 null', () => {
  const plan = planRestore({
    advancing: true,
    alreadyRestored: false,
    isStartChapter: true,
    saved: { scrollPosition: 0.9, charOffset: 512, paragraphAnchor: 'p9', positionChecksum: 'abc' },
  })
  assert.equal(plan.logical, null)
  assert.equal(effectiveScrollPosition(plan, true), null, '跨章不得伴随 scrollTo（“章节是一体的”前提）')
})

test('planRestore - 已恢复过或不是起始章：不定位（章首）', () => {
  const saved = { scrollPosition: 0.66, charOffset: 256, paragraphAnchor: 'p6', positionChecksum: 'abc' }
  for (const input of [
    { alreadyRestored: true, isStartChapter: true },
    { alreadyRestored: false, isStartChapter: false },
  ]) {
    const plan = planRestore({ advancing: false, saved, ...input })
    assert.equal(plan.logical, null)
    assert.equal(plan.scrollPosition, 0)
  }
})

test('planRestore - 没有存过进度：从章首读', () => {
  const plan = planRestore({ advancing: false, alreadyRestored: false, isStartChapter: true, saved: undefined })
  assert.deepEqual(plan, { scrollPosition: 0, logical: null })
  assert.equal(effectiveScrollPosition(plan, false), 0)
})

/**
 * G1-02-A（A-lite）：存进度时的正文口径与当前不一致（简繁切换、换源、正文改写）时，
 * 不再拿旧字符偏移硬跳，而是降级到「同一段的段首」。校验值一致或调用方没给当前口径时，
 * 行为与旧版逐字节相同（不新增返回键）。
 */
const staleSaved = { scrollPosition: 0.5, charOffset: 2000, paragraphAnchor: 'p12', positionChecksum: 'old' }

test('A-lite T1 - 口径一致：仍给逻辑位置，不产生段号降级', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: staleSaved, currentChecksum: 'old', paragraphCount: 40,
  })
  assert.equal(plan.logical?.charOffset, 2000)
  assert.equal('anchorIndex' in plan, false, '口径没变就不该出现新字段')
})

test('A-lite T2 - 口径不一致且锚点合法：只给 anchorIndex，不再给旧偏移', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: staleSaved, currentChecksum: 'new', paragraphCount: 40,
  })
  assert.equal(plan.logical, null, '旧 charOffset 属于另一套正文，不能再用来定位')
  assert.equal(plan.anchorIndex, 12)
  assert.equal(plan.scrollPosition, 0.5, '比例保留作首帧预置；段号落地由调用方补')
})

test('A-lite T3 - 锚点越界（段数刚好少于锚点）→ 不夹取，退比例', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: staleSaved, currentChecksum: 'new', paragraphCount: 12,
  })
  assert.equal(plan.logical, null)
  assert.equal('anchorIndex' in plan, false, '不能把 p12 夹成 p11 之类的"看似有效"位置')
})

test('A-lite T4 - 空正文（段数 0）不产生伪造段号', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: staleSaved, currentChecksum: 'new', paragraphCount: 0,
  })
  assert.equal(plan.logical, null)
  assert.equal(plan.anchorIndex, undefined)
})

test('A-lite T5 - 锚点不是 p{n} 形式：忽略锚点，退比例', () => {
  for (const anchor of ['chapter-3', 'p', 'p1x', '  ', null]) {
    const plan = planRestore({
      advancing: false, alreadyRestored: false, isStartChapter: true,
      saved: { ...staleSaved, paragraphAnchor: anchor }, currentChecksum: 'new', paragraphCount: 40,
    })
    assert.equal(plan.anchorIndex, undefined, `锚点 ${String(anchor)} 不该被接受`)
    assert.equal(plan.logical, null)
    assert.equal(plan.scrollPosition, 0.5)
  }
})

test('A-lite T6 - 负数/小数段号不合法', () => {
  for (const anchor of ['p-3', 'p1.5', 'p01x']) {
    const plan = planRestore({
      advancing: false, alreadyRestored: false, isStartChapter: true,
      saved: { ...staleSaved, paragraphAnchor: anchor }, currentChecksum: 'new', paragraphCount: 40,
    })
    assert.equal(plan.anchorIndex, undefined)
  }
})

test('A-lite T7 - 不传新参数：返回形状与旧版逐字节一致（兼容性）', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true, saved: staleSaved,
  })
  assert.deepEqual(plan, {
    scrollPosition: 0.5,
    logical: { charOffset: 2000, paragraphAnchor: 'p12', positionChecksum: 'old' },
  })
  assert.deepEqual(Object.keys(plan).sort(), ['logical', 'scrollPosition'])
})

test('A-lite T8 - 简繁切换 = 口径变化：走 T2 的段首降级（浏览器判据见 browser 套件）', () => {
  // 这里只钉判定；"切到繁体后确实恢复到同一段段首"必须由真实 DOM/滚动验，见下面 browser 注释。
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: staleSaved, currentChecksum: 'traditional-checksum', paragraphCount: 40,
  })
  assert.equal(plan.anchorIndex, 12)
  assert.equal(plan.logical, null)
})

test('hasRestorableBody - 空正文且无媒体 = 空壳：不许烧掉唯一一次恢复机会', () => {
  assert.equal(hasRestorableBody('', null), false)
  assert.equal(hasRestorableBody('  \n\n\t ', ''), false)
})

test('hasRestorableBody - 有正文就算落版（与媒体有无无关）', () => {
  assert.equal(hasRestorableBody('正文', null), true)
})

test('hasRestorableBody - 无正文但有媒体地址（漫画/音频章）仍算落版', () => {
  assert.equal(hasRestorableBody('', 'https://example.test/a.jpg'), true)
})

/* ---- S3：v2 双指纹下的降级链，content-changed 必须能落到段落锚点 ---- */

const H = (ch: string) => ch.repeat(32)
const v2 = (contentHash: string, transformHash: string, anchor = 'p12') => ({
  scrollPosition: 0.5, charOffset: 2000, paragraphAnchor: anchor,
  positionChecksum: `v2:sha256-128:${contentHash}:${transformHash}`,
})
const identity = (contentHash: string, transformHash: string) => ({ contentHash, transformHash })

test('S3 - v2 content-changed（换源/正文重写）：段号可达，落段首而不是百分比', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: v2(H('a'), H('b')),
    currentChecksum: 'whatever',
    paragraphCount: 40,
    currentIdentity: identity(H('c'), H('b')),
    anchorOnContentChange: true,
  })
  assert.equal(plan.logical, null, '旧偏移在新正文里不可信')
  assert.equal(plan.anchorIndex, 12, '第 12 段在新正文里仍指向同一段起点')
  assert.equal(plan.scrollPosition, 0.5, '比例仍作首帧预置')
})

test('S3 - v2 transform-changed（字形换算）仍走段首（与原判据一致）', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: v2(H('a'), H('b')),
    currentChecksum: 'whatever',
    paragraphCount: 40,
    currentIdentity: identity(H('a'), H('c')),
  })
  assert.equal(plan.anchorIndex, 12)
  assert.equal(plan.logical, null)
})

test('S3 - 段号越界（正文缩到 5 段）：不硬套锚点，退回比例', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: v2(H('a'), H('b')),
    currentChecksum: 'whatever',
    paragraphCount: 5,
    currentIdentity: identity(H('c'), H('b')),
    anchorOnContentChange: true,
  })
  assert.equal(plan.anchorIndex, undefined)
  assert.equal(plan.logical, null)
  assert.equal(plan.scrollPosition, 0.5)
})

test('S3 - 未开启开关时 content-changed 仍只退比例（B 侧既有契约不变）', () => {
  const plan = planRestore({
    advancing: false, alreadyRestored: false, isStartChapter: true,
    saved: v2(H('a'), H('b')),
    paragraphCount: 40,
    currentIdentity: identity(H('c'), H('b')),
  })
  assert.equal(plan.anchorIndex, undefined)
  assert.equal(plan.logical, null)
})
