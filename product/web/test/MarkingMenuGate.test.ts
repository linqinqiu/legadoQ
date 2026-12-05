import assert from 'node:assert'
import { test } from 'node:test'
import { canOpenMarkingMenu } from '../src/features/reader/notes/markingMenuGate.ts'

test('抽屉都关着且正文就绪时才弹快捷条', () => {
  assert.equal(canOpenMarkingMenu({ activeDrawer: null, loading: false }), true)
})

test('目录或设置抽屉开着时不弹', () => {
  for (const drawer of ['toc', 'settings', 'other']) {
    assert.equal(canOpenMarkingMenu({ activeDrawer: drawer, loading: false }), false, drawer)
  }
})

test('正文还在加载时不弹', () => {
  assert.equal(canOpenMarkingMenu({ activeDrawer: null, loading: true }), false)
  assert.equal(canOpenMarkingMenu({ activeDrawer: 'toc', loading: true }), false)
})
