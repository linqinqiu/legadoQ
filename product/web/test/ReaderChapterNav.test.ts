import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8')
const screen = read('src/features/reader/ReaderScreen.tsx')
const tocHook = read('src/features/reader/hooks/useReaderTocMaintenance.ts')

/**
 * A3-2 的结构不变量：换章只有一个写入口。
 *
 * 这些是源码级判据（不是行为判据）—— 行为判据交给 reader-progress-check 第 11 条。
 * 它们守的是"以后有人图省事又加一处 setChapterIndex"：那种改动在单测里看得见、在浏览器门禁里
 * 也看得见（模型与外壳会错开），但只有在提交前就拦住才便宜。
 */

test('A3-2 - ReaderScreen 里 setChapterIndex 的调用只能有一处（goToChapter 内部）', () => {
  const calls = [...screen.matchAll(/setChapterIndex\(/g)]
  assert.equal(calls.length, 1, `期望 1 处，实际 ${calls.length} 处：换章必须收敛到 goToChapter`)
  const funnel = screen.slice(screen.indexOf('const goToChapter'))
  const bodyEnd = funnel.indexOf('}, [jumpSession])')
  assert.ok(bodyEnd > 0, '找不到 goToChapter 的函数体')
  assert.ok(
    funnel.slice(0, bodyEnd).includes('setChapterIndex('),
    'goToChapter 内部必须调用 setChapterIndex',
  )
})

test('A3-2 - goToChapter 先动模型再动外壳（顺序写错就没意义了）', () => {
  const start = screen.indexOf('const goToChapter')
  const end = screen.indexOf('}, [jumpSession])', start)
  const body = screen.slice(start, end)
  const jumpAt = body.indexOf('jumpSession(')
  const setAt = body.indexOf('setChapterIndex(')
  assert.ok(jumpAt >= 0 && setAt >= 0)
  assert.ok(jumpAt < setAt, '先 jumpSession 再 setChapterIndex：模型是写入的先行者')
})

test('A3-2 - 四种换章来源都在调用点上标了 reason', () => {
  for (const reason of ['change', 'source-switch', 'flow-advance', 'toc-repair']) {
    assert.ok(
      screen.includes(`'${reason}'`) || screen.includes(`'${reason}'),`),
      `换章来源 ${reason} 没有出现在 ReaderScreen 里`,
    )
  }
})

test('A3-2 - 目录维护 hook 拿不到 setState，只能通过窄接口换章', () => {
  assert.ok(!tocHook.includes('setChapterIndex'), 'useReaderTocMaintenance 不许再收 setChapterIndex')
  assert.ok(tocHook.includes('goToChapter: (index: number) => void'), '依赖类型要写成窄接口')
})
