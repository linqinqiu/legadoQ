import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8')
const screen = read('src/features/reader/ReaderScreen.tsx')
const tocHook = read('src/features/reader/hooks/useReaderTocMaintenance.ts')
const mirrorHook = read('src/features/reader/hooks/useSessionMirror.ts')

/**
 * A3 的结构不变量：**当前章只有一个真源**。
 *
 * A3-2 阶段是「只允许一个写入口」；A3-3 之后外壳连可写的副本都没有了，
 * 所以判据从「只能 1 处」收紧成「整个 reader 目录里 0 处 `setChapterIndex`」。
 * 这类源码级断言比行为断言便宜，也比注释可靠：以后有人图省事加回一份 state，提交前就红。
 */

function readerSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return readerSources(full)
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return []
    return [full]
  })
}

test('A3-3 - 整个阅读器目录里不许再出现 setChapterIndex', () => {
  const offenders = readerSources(path.join(ROOT, 'src/features/reader')).filter(file =>
    readFileSync(file, 'utf8').includes('setChapterIndex'),
  )
  assert.deepEqual(offenders, [], '外壳状态已删除：当前章只能来自 core/session 模型')
})

test('A3-3 - chapterIndex 由 sessionMirror.currentIndex 派生，而不是 useState', () => {
  assert.match(
    screen,
    /const chapterIndex = sessionMirror\.currentIndex/,
    '派生而非持有：没有第二份可写的副本，就不存在两份不同步',
  )
  assert.ok(
    !/const \[chapterIndex,/.test(screen),
    '不许再 return 一份 useState 的 chapterIndex',
  )
})

test('A3-2 - goToChapter 只动模型（跳章的唯一动作）', () => {
  const start = screen.indexOf('const goToChapter')
  assert.ok(start > 0, '找不到 goToChapter')
  const end = screen.indexOf('}, [jumpSession])', start)
  const body = screen.slice(start, end)
  assert.ok(body.includes('jumpSession('), 'goToChapter 必须把新章交给模型')
  assert.ok(!body.includes('setChapterIndex('), 'goToChapter 里不许再直接改外壳状态')
})

test('A3-2 - 四种换章来源都在调用点上标了 reason', () => {
  for (const reason of ['change', 'source-switch', 'flow-advance', 'toc-repair']) {
    assert.ok(screen.includes(`'${reason}'`), `换章来源 ${reason} 没有出现在 ReaderScreen 里`)
  }
})

test('A3-2 - 目录维护 hook 拿不到 setState，只能通过窄接口换章', () => {
  assert.ok(!tocHook.includes('setChapterIndex'), 'useReaderTocMaintenance 不许收 setChapterIndex')
  assert.ok(tocHook.includes('goToChapter: (index: number) => void'), '依赖类型要写成窄接口')
})

test('A3-3 - 模型的首章来自恢复进度（initialChapterIndex），不是写死 0', () => {
  assert.ok(mirrorHook.includes('currentIndex: input.initialChapterIndex ?? 0'), '模型初始化要接受起始章')
  assert.ok(screen.includes('initialChapterIndex: startIndex'), 'ReaderScreen 要把恢复出来的 startIndex 传进去')
})
