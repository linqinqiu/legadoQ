import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { autoTurnBlocked, autoTurnIntervalMs, continuousProgressStep, continuousScrollDelta, continuousTurnEnabled, type AutoTurnState } from '../src/features/reader/content/autoTurn'

const idle: AutoTurnState = {
  hidden: false,
  drawerOpen: false,
  editing: false,
  loading: false,
  ttsActive: false,
  selecting: false,
}

describe('自动翻页契约', () => {
  it('安静阅读时放行', () => {
    assert.equal(autoTurnBlocked(idle), false)
  })

  it('六个暂停条件各自单独成立时都阻断', () => {
    const keys: (keyof AutoTurnState)[] = ['hidden', 'drawerOpen', 'editing', 'loading', 'ttsActive', 'selecting']
    for (const key of keys) {
      assert.equal(autoTurnBlocked({ ...idle, [key]: true }), true, `${key} 应当阻断自动翻页`)
    }
  })

  it('0/负数/NaN 表示关闭', () => {
    assert.equal(autoTurnIntervalMs(0), null)
    assert.equal(autoTurnIntervalMs(-10), null)
    assert.equal(autoTurnIntervalMs(Number.NaN), null)
    assert.equal(autoTurnIntervalMs(Number.POSITIVE_INFINITY), null)
  })

  it('秒换算成毫秒，小数取整', () => {
    assert.equal(autoTurnIntervalMs(10), 10_000)
    assert.equal(autoTurnIntervalMs(20), 20_000)
    assert.equal(autoTurnIntervalMs(0.4), 1_000)
  })

  it('上限一小时，防手写配置写出荒谬间隔', () => {
    assert.equal(autoTurnIntervalMs(3600), 3_600_000)
    assert.equal(autoTurnIntervalMs(9999), 3_600_000)
  })
})

describe('连续自动翻页契约', () => {
  it('分页进度按「秒数滚完一页」推进，并夹在 0..1', () => {
    assert.equal(continuousProgressStep(0, 5_000, 10), 0.5)
    assert.equal(continuousProgressStep(0.5, 5_000, 10), 1)
    assert.equal(continuousProgressStep(0.95, 1_000, 10), 1)
    assert.equal(continuousProgressStep(0.2, 100_000, 10), 1, '一帧最多推进到 1，不越界')
  })

  it('分页进度遇到非法参数时原样返回，不把页面甩走', () => {
    assert.equal(continuousProgressStep(0.3, 0, 10), 0.3)
    assert.equal(continuousProgressStep(0.3, -5, 10), 0.3)
    assert.equal(continuousProgressStep(0.3, 100, 0), 0.3)
    assert.equal(continuousProgressStep(0.3, 100, Number.NaN), 0.3)
    assert.equal(continuousProgressStep(Number.NaN, 100, 10), 0)
  })

  it('滚动像素按视口高度 / 秒数换算，N 秒正好滚一屏', () => {
    assert.equal(continuousScrollDelta(1000, 1_000, 10), 100)
    assert.equal(continuousScrollDelta(1000, 10_000, 10), 1000)
    assert.equal(continuousScrollDelta(1000, 0, 10), 0)
    assert.equal(continuousScrollDelta(0, 1_000, 10), 0)
    assert.equal(continuousScrollDelta(1000, 1_000, 0), 0)
  })

  it('漫画与「减少动态效果」时连续档不可用，退回整页定时', () => {
    assert.equal(continuousTurnEnabled('continuous', false, false), true)
    assert.equal(continuousTurnEnabled('continuous', true, false), false)
    assert.equal(continuousTurnEnabled('continuous', false, true), false)
    assert.equal(continuousTurnEnabled('page', false, false), false)
  })
})
