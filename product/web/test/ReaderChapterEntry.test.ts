import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 阅读器「换章单入口」契约（零依赖，`node:test`，随 `test/run-all.ts` 目录扫描自动登记）。
 *
 * 审计 `docs/engineering/audit/PROJECT_STATUS_AUDIT_2026-12-09.md` §3.2 的 P1：
 * `goToChapter` 的注释写着「必须走这里」，但**合规全靠人守规矩** —— 谁都能再 `jumpSession`
 * 一次，或把 `chapterIndex` 塞回 `useState`，两条都不会有判据变红。A3-2/A3-3 已经把
 * 外壳状态收敛掉了，这份判据把收敛结果钉住，防止重构时悄悄退回去：
 *
 * 1. `jumpSession` 在 `features/reader/**` 里**只有一处调用**，且在 `goToChapter` 体内；
 * 2. 当前章从 `sessionMirror.currentIndex` 派生，外壳不再持有自己的 chapter state；
 * 3. 直接调用 `goToChapter` 的入口**冻结**成四条（各带显式 reason）。新增入口必须先改这份
 *    判据 —— 让「又开了一个口子」成为一次显式决定，而不是一次顺手。
 *
 * 为什么是静态扫描而不是真浏览器判据：真浏览器能抓「模型和画面不一致」，
 * 但抓不到「将来有人又写了一个写入点」——后者要的是源码事实。两层各管一段。
 */

const READER = path.resolve(import.meta.dirname, '..', 'src', 'features', 'reader')
const SCREEN = path.join(READER, 'ReaderScreen.tsx')
const screen = fs.readFileSync(SCREEN, 'utf8')

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

test('换章单入口：jumpSession 在 features/reader 里只有一处调用（goToChapter 内）', () => {
  const hits = walk(READER).flatMap(file => {
    const text = fs.readFileSync(file, 'utf8')
    // 注释里可以出现这个词（ReaderScreen 的说明就提到它），只认真正的调用表达式。
    return [...text.matchAll(/jumpSession\s*\(/g)].map(match => ({ file, index: match.index ?? 0 }))
  })
  assert.equal(hits.length, 1, `jumpSession 应只有一个调用点，实际：${JSON.stringify(hits.map(hit => path.relative(READER, hit.file)))}`)
  assert.equal(path.basename(hits[0]!.file), 'ReaderScreen.tsx', '唯一调用点应在 ReaderScreen.tsx')

  const bodyStart = screen.indexOf('const goToChapter = useCallback')
  const bodyEnd = screen.indexOf('}, [jumpSession])')
  assert.ok(bodyStart >= 0 && bodyEnd > bodyStart, '找不到 goToChapter 的函数体边界（判据需要随实现更新）')
  assert.ok(hits[0]!.index > bodyStart && hits[0]!.index < bodyEnd,
    'jumpSession 必须在 goToChapter 体内调用；在别处直接调用等于绕开单入口')
})

test('外壳不再持有 chapterIndex：当前章从 sessionMirror 派生', () => {
  assert.match(screen, /const chapterIndex = sessionMirror\.currentIndex/,
    '当前章必须从模型派生（A3-3），不能退回外壳自己的 state')
  assert.ok(!/setChapterIndex/.test(screen), '不该再有 setChapterIndex：外壳不写当前章')
  assert.ok(!/useState<[^>]*>\s*\(\s*(?:startIndex|initialChapterIndex)/.test(screen),
    '起始章应经 useSessionMirror 的 initialChapterIndex 进模型，而不是 useState 种值')
})

test('换章入口冻结：只有四条直接调用，每条带显式 reason', () => {
  // 只认「goToChapter(..., 'reason')」形态；reason 是 ChapterNavReason 的字面量。
  const reasons = [...screen.matchAll(/goToChapter\([^;]*?'(change|source-switch|flow-advance|toc-repair)'/g)]
    .map(match => match[1]!)
    .sort()
  assert.deepEqual(reasons, ['change', 'flow-advance', 'flow-advance', 'source-switch', 'toc-repair'],
    '直接换章入口的数量或出处变了。新增入口是显式决定：先确认它确实需要绕开 changeChapter'
    + '（例如目录自愈、换源重置、连续流顶格），再更新本判据与 ChapterNavReason 的说明。')
})

test('ChapterNavReason 的取值集合与上面冻结的 reason 一一对应', () => {
  const union = /export type ChapterNavReason\s*=\s*([^\n]+)/.exec(screen)?.[1] ?? ''
  const values = [...union.matchAll(/'([^']+)'/g)].map(match => match[1]!).sort()
  assert.deepEqual(values, ['change', 'flow-advance', 'source-switch', 'toc-repair'],
    'reason 是给诊断用的分类；新增一类要先想清楚它和已有四类有什么不同')
})
