import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { autoTurnBlocked, autoTurnIntervalMs, type AutoTurnState } from '../src/features/reader/content/autoTurn'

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
