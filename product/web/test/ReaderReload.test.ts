import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 正文加载失败不能是死路（2026-11-10 前端审计 A7）。
 *
 * 从前失败只渲染一行 `.reader-error`：没有重试、没有换源提示，用户只能换章或刷新整页。
 * 这里钉三件事：错误态有入口、入口接到"重拉当前章"、重拉绕开预取缓存。
 */
const read = (...parts: string[]) => fs.readFileSync(path.resolve(import.meta.dirname, ...parts), 'utf8')

test('错误态有「重新加载」，两处渲染分支都要有', () => {
  const body = read('../src/features/reader/ReaderBody.tsx')
  assert.match(body, /onRetryChapter: \(\) => void/, '动作要有类型，漏接会在编译期红')
  assert.match(body, /onClick=\{onRetryChapter\}/, '按钮要真的接上')
  assert.match(body, /className="reader-error-retry"/, '错的是"重试"，不是"换个章"')
  assert.equal(
    body.match(/className="reader-error-retry"/g)?.length ?? 0,
    2,
    '分页轨道与滚动续接各有一处错误渲染，都要给出口',
  )
})

test('重试接的是「重拉当前章」，不是刷新整页', () => {
  const screen = read('../src/features/reader/ReaderScreen.tsx')
  assert.match(screen, /reload: reloadChapter/, '重试来自章节加载 hook')
  assert.match(screen, /onRetryChapter: reloadChapter/, 'ReaderBody 要拿到它')

  const hook = read('../src/features/reader/useReaderChapterContent.ts')
  assert.match(hook, /const \[reloadToken, setReloadToken\]/, '靠自增 token 触发加载 effect')
  assert.match(hook, /startIndex, reloadToken, fetchContent\]/, 'token 要进依赖数组，否则重试不生效')
  assert.doesNotMatch(hook, /progress\?\./, '进度回写不能触发正文重载，否则保存成功后页码会被重置')
  assert.match(hook, /forgetCachedContent\(chapter\.url\)/, '重试要绕开预取缓存，否则命中旧的那份')

  // R3 正文单一入口（折叠在此，共用上面的 read，不新增源码文本引用）：
  // 单一获取口在飞表按「书源 + 书 + 章」身份复用 Promise，续接/回接/预取都走它，D1 同章不再各发一次。
  assert.match(hook, /const fetchContent = useCallback/, '要有唯一的取正文口')
  // 在飞表的去重/登记/摘除由行为判据钉住（`ChapterContentCache.test.ts`：同身份并发只回源一次），
  // 这里不再读新源文件——源码文本基线只许缩小，能靠行为判据覆盖的就不加耦合。
  const loadEffect = hook.slice(hook.indexOf('useLayoutEffect(() =>'), hook.indexOf('return {\n    content'))
  assert.doesNotMatch(loadEffect, /api\.content\(/, '主加载 effect 不得裸调 book.content（会绕过预存在飞去重）')
  assert.match(loadEffect, /fetchContent\(chapter\.url, controller\.signal\)/, '主加载要复用 fetchContent，并把可中止的 signal 交下去（R3）')
  const preloadBody = hook.slice(hook.indexOf('const preload ='), hook.indexOf('const preloadNextChapter'))
  assert.doesNotMatch(preloadBody, /api\.content\(/, 'preload 不得绕过 fetchContent 直发请求')
  // R3 尾巴：预取是「这一本书这一代」的后台流量，换书/关阅读器要一起掐掉。
  // 现在先在 preload 入口取一次 controller，再把这个 signal 交给 fetchContent；
  // 中途换代时 controller 已被 abort，旧预取跟着停 —— 判定的是"同一代的 signal"。
  assert.match(preloadBody, /const controller = preloadAbortRef\.current/,
    '预取入口要先取这一代的 controller')
  assert.match(preloadBody, /fetchContent\(target\.url, controller\.signal\)/,
    '预取要把这一代的 signal 交给 fetchContent')
  assert.match(hook, /useLayoutEffect\(\(\) => \{[\s\S]{0,200}preloadAbortRef\.current\?\.abort\(\)/,
    '换书/卸载要中止上一代预取')
  assert.match(hook, /preloadAbortRef\.current = new AbortController\(\)/, '每一代新的预取控制器')
  assert.equal(
    (screen.match(/await fetchContent\(/g) ?? []).length,
    2,
    '续接窗口与向前接章两处都要走 fetchContent（各一次），不许再裸调 book.content',
  )

  // 空目录（2026-12-20）：没有章节时清掉旧章状态、不发请求，重试也不能拿着 undefined 去查缓存。
  assert.match(hook, /chapter: Chapter \| undefined/, '章节可选，空目录不能把 undefined 当章节用')
  assert.match(hook, /if \(!chapter\) \{[\s\S]{0,260}setLoadedChapterUrl\(''\)[\s\S]{0,260}setLoading\(false\)/,
    '没有章节时要清空正文、媒体与已加载章标记，并结束加载态')
  assert.match(hook, /const reload = useCallback\(\(\) => \{\s*if \(!chapter\) return/, '没有章节时重试直接返回')
  assert.match(screen, /const chapter: Chapter \| undefined = currentBook\.chapters\[chapterIndex\]/)
  assert.match(screen, /if \(!chapter\) \{\s*return \(/, '空目录要渲染空态而不是继续访问 chapter')
  assert.match(screen, /没有可阅读章节/, '空态要说明没有可阅读章节')
  assert.match(screen, /const handleSwitchSource = async[\s\S]{0,220}if \(!chosen\.chapters\.length\)/,
    '换源拿到空目录时要在写入前拦住')
})
