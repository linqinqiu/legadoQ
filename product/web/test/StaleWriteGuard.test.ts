/**
 * 旧书回包不得写进新书：异步目录/正文维护路径的「发起时捕获身份 → 回包后核对」判据。
 *
 * 背景（2026-12 生态核对后的整改）：换书/换源之后，发起时闭包捕获的 `currentBook`
 * 仍是旧书，同一份迟到回包写回就会把别的书的目录/正文接进界面。`handleRefreshToc`
 * 早有同款兜底，本判据把其余三条路径钉在同一判据上：
 * - `ReaderScreen.prependPreviousChapter`：续接窗口「往前接上一章」；
 * - `useReaderTocMaintenance.reparseLocalBook`：本地书重切目录（两步 await）；
 * - `useReaderTocMaintenance.handleReplaceRulesChanged`：净化规则改完重取当前章。
 *
 * 手法与 `ProgressWriteGuardE2E` / `ReaderChapterNav` 一致：纯函数行为断言 +
 * 源码级结构断言（守卫必须在 await 之后、写状态之前，且书身份 ref 每帧刷新）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isSameBookIdentity } from '../src/features/reader/content/staleBookWriteGuard'

const read = (...parts: string[]) => fs.readFileSync(path.resolve(import.meta.dirname, '..', ...parts), 'utf8')

test('行为 - 同一本书（sourceId + bookUrl 都相同）才放行', () => {
  assert.equal(isSameBookIdentity({ sourceId: 's1', bookUrl: 'b1' }, { sourceId: 's1', bookUrl: 'b1' }), true)
})

test('行为 - bookUrl 不同（换书）不放行', () => {
  assert.equal(isSameBookIdentity({ sourceId: 's1', bookUrl: 'b1' }, { sourceId: 's1', bookUrl: 'b2' }), false)
})

test('行为 - sourceId 不同（换源/换书）不放行', () => {
  assert.equal(isSameBookIdentity({ sourceId: 's1', bookUrl: 'b1' }, { sourceId: 's2', bookUrl: 'b1' }), false)
})

test('结构 - 续接窗口往前接章：守卫在 await fetchContent 之后、setFlowHead 之前', () => {
  const screen = read('src', 'features', 'reader', 'ReaderScreen.tsx')
  const fn = screen.slice(screen.indexOf('const prependPreviousChapter'))
  assert.ok(fn.includes('await fetchContent(candidate.url)'))
  const guardAt = fn.indexOf('if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return false')
  const writeAt = fn.indexOf('setFlowHead(')
  assert.ok(guardAt > -1, 'await 之后必须有书身份核对')
  assert.ok(writeAt > -1 && guardAt < writeAt, '核对必须发生在写续接窗口之前')
})

test('结构 - 续接窗口：请求身份在 await 前捕获，ref 每帧刷新', () => {
  const screen = read('src', 'features', 'reader', 'ReaderScreen.tsx')
  assert.match(screen, /currentBookIdentityRef\.current = \{ sourceId: currentBook\.details\.sourceId, bookUrl: currentBook\.bookUrl \}/,
    '渲染期刷新：ref 永远指向"此刻在屏上的这本书"')
  const fn = screen.slice(screen.indexOf('const prependPreviousChapter'))
  const captureAt = fn.indexOf('const requestedIdentity = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }')
  const awaitAt = fn.indexOf('await fetchContent(candidate.url)')
  assert.ok(captureAt > -1 && awaitAt > -1 && captureAt < awaitAt, '身份捕获必须先于 await')
})

test('结构 - 重切目录：两步 await 之后、setCurrentBook 之前核对', () => {
  const hook = read('src', 'features', 'reader', 'hooks', 'useReaderTocMaintenance.ts')
  const fn = hook.slice(hook.indexOf('const reparseLocalBook'))
  const awaitOne = fn.indexOf('await tocRules.reparse(')
  const awaitTwo = fn.indexOf('await book.chapters(')
  const guardAt = fn.indexOf('if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return')
  const writeAt = fn.indexOf('setCurrentBook(next)')
  assert.ok(awaitOne > -1 && awaitTwo > -1 && awaitTwo > awaitOne)
  assert.ok(guardAt > awaitTwo, '两步 await 都要过了才许写')
  assert.ok(writeAt > guardAt, '核对必须在写回之前')
})

test('结构 - 净化规则重取：三个回写分支都先核书身份再核章 URL', () => {
  const hook = read('src', 'features', 'reader', 'hooks', 'useReaderTocMaintenance.ts')
  const fn = hook.slice(hook.indexOf('const handleReplaceRulesChanged'))
  const thenStart = fn.indexOf('.then(res => {')
  const catchStart = fn.indexOf('.catch(err => {')
  const finallyStart = fn.indexOf('.finally(() => {')
  const end = fn.indexOf('}, [chapter, currentBook.bookUrl')
  assert.ok(thenStart > -1 && catchStart > thenStart && finallyStart > catchStart && end > finallyStart, '三个分支齐全且有序')
  const branches = [fn.slice(thenStart, catchStart), fn.slice(catchStart, finallyStart), fn.slice(finallyStart, end)]
  for (const [i, branch] of branches.entries()) {
    const guardAt = branch.indexOf('if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return')
    assert.ok(guardAt > -1, `分支 ${i}（then/catch/finally）要有书身份核对`)
    const urlCheckAt = branch.indexOf('currentChapterUrlRef.current')
    assert.ok(urlCheckAt > -1 && guardAt < urlCheckAt, `分支 ${i} 先核书再核章`)
  }
})

test('结构 - 刷新目录的既有兜底仍在（回归）', () => {
  const hook = read('src', 'features', 'reader', 'hooks', 'useReaderTocMaintenance.ts')
  assert.match(hook, /if \(currentBookIdentityRef\.current\.sourceId !== sourceId[\s\S]{0,80}currentBookIdentityRef\.current\.bookUrl !== bookUrl\) return/,
    'handleRefreshToc 原有的内联核对不能被本次重构顺手丢掉')
})

test('结构 - 主正文加载：cancelled 在写状态之前拦截，cleanup 先置位再 abort', () => {
  // 换章中切书 / 取消后延迟响应：主加载 effect 是 useReaderChapterContent 里
  // 唯一直接写正文状态的路径；cancelled 置位后 apply 不许再 setContent。
  const hook = read('src', 'features', 'reader', 'useReaderChapterContent.ts')
  const fn = hook.slice(hook.indexOf('let cancelled = false'), hook.indexOf('}, [chapter, sourceId, bookUrl'))
  const cancelAt = fn.indexOf('let cancelled = false')
  const guardAt = fn.indexOf('if (cancelled) return')
  const writeAt = fn.indexOf('setContent(nextContent)')
  assert.ok(guardAt > -1 && guardAt < writeAt, 'apply 写正文前必须过 cancelled 闸')
  assert.ok(cancelAt < guardAt)
  const cleanupAt = fn.indexOf('return () => {')
  const flagAt = fn.indexOf('cancelled = true', cleanupAt)
  const abortAt = fn.indexOf('controller.abort()', cleanupAt)
  assert.ok(flagAt > -1 && abortAt > -1 && flagAt < abortAt, 'cleanup 要置位并掐掉本代请求，别让旧请求回写')
})

test('结构 - 续接尾窗：迟到回包过 cancelled 闸才许写 flowTail', () => {
  // 同一场景的另一半：换章时 tail effect 重跑，旧一趟的 for-await 循环若在飞，
  // 它的 setFlowTail 必须被 cancelled 压住（取消后延迟响应不接进新章的窗口）。
  const screen = read('src', 'features', 'reader', 'ReaderScreen.tsx')
  const start = screen.indexOf('let cancelled = false')
  // 结束标记从起点往后找：依赖数组文本在文件前段另有同款，从 0 找会量到前面去。
  const fn = screen.slice(start, screen.indexOf('}, [settings.pageMode', start))
  const guardAt = fn.indexOf('if (!cancelled) setFlowTail(filled)')
  const cleanupAt = fn.indexOf('return () => { cancelled = true }')
  assert.ok(guardAt > -1, '写续接窗口前要有 cancelled 核对')
  assert.ok(cleanupAt > guardAt, 'effect 清理要置位 cancelled')
})
