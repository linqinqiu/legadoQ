import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clampPan, clampScale, LIGHTBOX_MAX_SCALE, LIGHTBOX_MIN_SCALE, toggleScale, wheelScale, zoomAt } from '../src/features/reader/content/imageZoom'

describe('图片灯箱缩放算术', () => {
  it('缩放夹在 1×–6× 之间', () => {
    assert.equal(clampScale(0.2), LIGHTBOX_MIN_SCALE)
    assert.equal(clampScale(99), LIGHTBOX_MAX_SCALE)
    assert.equal(clampScale(Number.NaN), LIGHTBOX_MIN_SCALE)
  })

  it('以指针为不动点缩放：屏幕位置不变', () => {
    // 当前 pan=0、1×，指针在 (100, -40)。放大到 2× 后该点仍应落在 (100,-40)。
    const nextPan = zoomAt({ x: 0, y: 0 }, 1, 2, 100, -40)
    const contentX = (100 - 0) / 1
    assert.equal(nextPan.x + contentX * 2, 100)
    const contentY = (-40 - 0) / 1
    assert.equal(nextPan.y + contentY * 2, -40)
  })

  it('带已有平移时仍保持不动点', () => {
    const pan = { x: 30, y: 20 }
    const nextPan = zoomAt(pan, 2, 3, 60, 40)
    const contentX = (60 - pan.x) / 2
    const contentY = (40 - pan.y) / 2
    assert.equal(nextPan.x + contentX * 3, 60)
    assert.equal(nextPan.y + contentY * 3, 40)
  })

  it('滚轮向上放大、向下缩小，且不越界', () => {
    assert.ok(wheelScale(1, -1) > 1)
    assert.ok(wheelScale(2, 1) < 2)
    assert.equal(wheelScale(LIGHTBOX_MIN_SCALE, 1), LIGHTBOX_MIN_SCALE)
    assert.equal(wheelScale(LIGHTBOX_MAX_SCALE, -1), LIGHTBOX_MAX_SCALE)
  })

  it('图片比窗口小时平移归零，大图触边夹住', () => {
    assert.deepEqual(clampPan({ x: 50, y: 50 }, 1, 100, 100, 200, 200), { x: 0, y: 0 })
    // 2× 下内容 400×400、窗口 100×100 → 最大平移 (400-100)/2 = 150
    assert.deepEqual(clampPan({ x: 999, y: -999 }, 2, 200, 200, 100, 100), { x: 150, y: -150 })
    assert.deepEqual(clampPan({ x: Number.NaN, y: 10 }, 2, 200, 200, 100, 100), { x: 0, y: 10 })
  })

  it('双击 1×↔2×，回到 1× 时要求复位平移', () => {
    assert.deepEqual(toggleScale(1), { scale: 2, resetPan: false })
    assert.deepEqual(toggleScale(2), { scale: LIGHTBOX_MIN_SCALE, resetPan: true })
    assert.deepEqual(toggleScale(1.5), { scale: LIGHTBOX_MIN_SCALE, resetPan: true })
  })
})
