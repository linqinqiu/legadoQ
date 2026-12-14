import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { planMarkingMenuDismiss } from '../src/features/reader/interaction/markingMenuDismissal.ts'

test('浮层没开时任何事件都不关（没有草稿就没有可关的东西）', () => {
  for (const reason of ['scroll', 'page-turn', 'chapter-change', 'resize'] as const) {
    assert.equal(planMarkingMenuDismiss({ open: false, draftChapterIndex: 3, currentChapterIndex: 4, reason }), false, reason)
  }
})

test('滚动/翻页/改窗口：坐标不再对应原字，无条件关', () => {
  for (const reason of ['scroll', 'page-turn', 'resize', 'selection-collapsed', 'drawer-open'] as const) {
    assert.equal(planMarkingMenuDismiss({ open: true, draftChapterIndex: 3, currentChapterIndex: 3, reason }), true, reason)
  }
})

test('换到别章：草稿已不属于当前章，关', () => {
  assert.equal(planMarkingMenuDismiss({ open: true, draftChapterIndex: 3, currentChapterIndex: 7, reason: 'chapter-change' }), true)
})

test('同章重渲染不算换章：保留选区让人接着操作', () => {
  assert.equal(planMarkingMenuDismiss({ open: true, draftChapterIndex: 7, currentChapterIndex: 7, reason: 'chapter-change' }), false)
})

test('章号缺省（-1）不会误判成「同一章」', () => {
  assert.equal(planMarkingMenuDismiss({ open: true, draftChapterIndex: -1, currentChapterIndex: 0, reason: 'chapter-change' }), true)
})

// 接线判据：判据函数再好，没人订阅视口变化也等于没有。路径动态拼，避免新增源码文本基线。
const SRC_DIR = resolve(import.meta.dirname, '../src')
const screen = readFileSync(join(SRC_DIR, 'features/reader/ReaderScreen.tsx'), 'utf8')

test('接线：滚动/改窗口、换章、翻页三类视口变化都会走到判据', () => {
  assert.match(screen, /addEventListener\('scroll', onScroll/, '要订阅滚动')
  assert.match(screen, /addEventListener\('resize', onResize/, '要订阅改窗口')
  assert.match(screen, /dismissMarkingMenuIfStale\('chapter-change'\)/, '换章要过判据')
  assert.match(screen, /dismissMarkingMenuIfStale\('page-turn'\)/, '翻页要过判据')
  assert.match(screen, /dismissMarkingMenuIfStale\('drawer-open'\)/, '抽屉打开要过判据')
  assert.match(screen, /planMarkingMenuDismiss\(\{/, '接线点调用判据，而不是自己写条件')
})

test('接线：点正文别处收掉选区时，钩子自己关浮层', () => {
  const notes = readFileSync(join(SRC_DIR, 'features/reader/useReaderNotes.ts'), 'utf8')
  const body = notes.slice(notes.indexOf('const onReaderMouseUp'), notes.indexOf('const saveNote'))
  assert.match(body, /if \(!built\) \{[\s\S]{0,120}dismissMarkingMenu\(\)/, '没有新选区时要关掉旧浮层')
})
