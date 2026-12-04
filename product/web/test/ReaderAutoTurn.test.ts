import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoTurnIntervalMs, autoTurnStep } from '../src/features/reader/content/autoTurn'

const base = {
  seconds: 3,
  pageMode: 'paginate' as const,
  isMangaMode: false,
  hidden: false,
  drawerOpen: false,
  editing: false,
  loading: false,
  ttsActive: false,
  selecting: false,
  remainingScroll: 1600,
  viewportHeight: 860,
}

test('关闭（0 秒）时不动，也不建定时器', () => {
  assert.equal(autoTurnIntervalMs(0), null)
  assert.deepEqual(autoTurnStep({ ...base, seconds: 0 }), { kind: 'idle' })
})

test('间隔按秒转毫秒：1 秒最小，上限一小时', () => {
  assert.equal(autoTurnIntervalMs(3), 3000)
  assert.equal(autoTurnIntervalMs(0.4), 1000)
  assert.equal(autoTurnIntervalMs(99999), 3600 * 1000)
})

test('任一暂停条件都静默跳过（后台/抽屉/编辑/加载/朗读/划词）', () => {
  for (const flag of ['hidden', 'drawerOpen', 'editing', 'loading', 'ttsActive', 'selecting'] as const) {
    assert.deepEqual(autoTurnStep({ ...base, [flag]: true }), { kind: 'idle' }, flag)
  }
})

test('分页模式与整页漫画都翻一页', () => {
  assert.deepEqual(autoTurnStep(base), { kind: 'nextPage' })
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', isMangaMode: true }), { kind: 'nextPage' })
})

test('连续滚动：还剩很多时滚一屏（至少 160px）', () => {
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', remainingScroll: 1600 }), { kind: 'scrollBy', delta: 731 })
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', viewportHeight: 120, remainingScroll: 1600 }), { kind: 'scrollBy', delta: 160 })
})

test('连续滚动：到底（含 8px 容差）才换章', () => {
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', remainingScroll: 8 }), { kind: 'nextChapter' })
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', remainingScroll: 0 }), { kind: 'nextChapter' })
  assert.deepEqual(autoTurnStep({ ...base, pageMode: 'scroll', remainingScroll: 9 }), { kind: 'scrollBy', delta: 731 })
})
