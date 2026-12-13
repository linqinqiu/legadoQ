import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/**
 * H4 冻结判据：**阅读器的落点只能来自打开时注入的 `progress`**。
 *
 * R2 研究卡里的 H4（「异步恢复 vs 用户已开始滚动」）经 2026-12-13 核查，前提在阅读器内
 * 已不成立：`useSessionMirror` 用 `initialChapterIndex` 同步种下初始章，唯一的
 * `/api/reading-progress` 读取发生在 `src/main.tsx` 从书架打开、`openReader({ progress })`
 * 之前，那时用户还不可能滚动。
 *
 * 这条判据不证明「恢复永远不出错」，只冻结「阅读器打开之后不再异步读服务端进度」这个契约：
 * 若以后有人把恢复改回阅读器内异步拉取，这里立刻变红，H4 必须重新开卡补判据。
 * 扫描的是 `src/features/reader/` 全部源码（含注释剥离后的代码），不做 ESLint。
 */

const READER = path.resolve(import.meta.dirname, '..', 'src', 'features', 'reader')

/** 只去掉注释，保留字符串字面量——`/api/reading-progress` 出现在字符串里同样算读取。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

const READER_FILES = walk(READER)

test('阅读器打开后不再读取服务端进度（H4 冻结：落点只来自注入的 progress）', () => {
  assert.ok(READER_FILES.length > 30, `阅读器目录扫描异常，只找到 ${READER_FILES.length} 个文件`)

  const offenders: string[] = []
  for (const file of READER_FILES) {
    const code = stripComments(fs.readFileSync(file, 'utf8'))
    if (/\bapi\.progress\s*\(/.test(code) || /\/api\/reading-progress/.test(code)) {
      offenders.push(path.relative(READER, file))
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `阅读器内出现服务端进度读取：${offenders.join(', ')}；H4 的「恢复必须是同步注入」契约被打破，请先补 red-green 判据再改`,
  )
})

test('初始章仍由 opening payload 同步种入模型', () => {
  const mirror = fs.readFileSync(path.join(READER, 'hooks', 'useSessionMirror.ts'), 'utf8')
  assert.match(mirror, /initialChapterIndex\s*\?\?\s*0/, 'useSessionMirror 不再用 initialChapterIndex 同步种初始章')
})
