import assert from 'node:assert/strict'
import test from 'node:test'
import { findViewportAnchor, gradeScrollLanding, type ParagraphBox } from '../src/features/reader/core/viewportAnchor.ts'

const box = (chapterIndex: number, paragraphIndex: number, rect: Partial<ParagraphBox['rect']>): ParagraphBox => ({
  chapterIndex,
  paragraphIndex,
  rect: { top: 0, bottom: 100, left: 0, right: 300, ...rect },
})

test('分页模式只认左边界在视口内的段，跨栏的上一页尾巴要跳过', () => {
  const viewport = { top: 10, bottom: 700, left: 300, right: 660 }
  const tail = box(0, 5, { left: 0, right: 340 })
  const first = box(0, 6, { left: 306, right: 640 })
  assert.equal(findViewportAnchor([tail, first], viewport, 'paginate')?.paragraphIndex, 6)
})

test('滚动模式按纵向起点判定，上方露出的半段不算页首', () => {
  const viewport = { top: 100, bottom: 900, left: 0, right: 700 }
  const above = box(1, 0, { top: 40, bottom: 140 })
  const first = box(1, 1, { top: 140, bottom: 240 })
  assert.equal(findViewportAnchor([above, first], viewport, 'scroll')?.paragraphIndex, 1)
})

test('完全在视口外的段一律不算，返回 null', () => {
  const viewport = { top: 0, bottom: 500, left: 0, right: 400 }
  assert.equal(findViewportAnchor([box(0, 0, { top: 600, bottom: 700 })], viewport, 'scroll'), null)
})

test('跨章时按 DOM 顺序返回第一个命中的段，章号原样带回', () => {
  const viewport = { top: 0, bottom: 500, left: 0, right: 400 }
  const boxes = [
    box(2, 0, { top: 10, bottom: 120 }),
    box(3, 0, { top: 130, bottom: 240 }),
  ]
  assert.equal(findViewportAnchor(boxes, viewport, 'scroll')?.chapterIndex, 2)
})

test('落点判定：容差带内算 exact，带外算 anchor，找不到算 none', () => {
  assert.equal(gradeScrollLanding({ top: 0, height: 40 }, 800), 'exact')
  assert.equal(gradeScrollLanding({ top: -16, height: 40 }, 800), 'exact')
  assert.equal(gradeScrollLanding({ top: 48, height: 40 }, 800), 'exact')
  assert.equal(gradeScrollLanding({ top: 49, height: 40 }, 800), 'anchor')
  assert.equal(gradeScrollLanding({ top: -17, height: 40 }, 800), 'anchor')
  assert.equal(gradeScrollLanding(null, 800), 'none')
})

test('零高（隐藏盒 / content-visibility 折叠）算 anchor 而不是 exact', () => {
  // 隐藏盒的 rect 常把 top 报成 0：只看 top 会误判成「刚好在视口顶」—— 这正是假成功。
  assert.equal(gradeScrollLanding({ top: 0, height: 0 }, 800), 'anchor')
})

test('视口高度很矮时上限跟着视口收，不会把屏外判成 exact', () => {
  assert.equal(gradeScrollLanding({ top: 38, height: 20 }, 40), 'exact')
  assert.equal(gradeScrollLanding({ top: 40, height: 20 }, 40), 'anchor')
})
