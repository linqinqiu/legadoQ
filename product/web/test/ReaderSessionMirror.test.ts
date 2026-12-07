import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../src/features/reader/core/session'
import { chapterRefsOf, mirrorMatches, mirrorSession } from '../src/features/reader/hooks/useSessionMirror'
import type { SessionMirrorInput } from '../src/features/reader/hooks/useSessionMirror'
import type { ChapterRef } from '../src/features/reader/core/types'

/** 一份带卷分组头的目录：0 正文、1 卷头、2 正文、3 正文、4 正文。 */
const chapters = [
  { index: 0, url: 'c0', title: '第1章' },
  { index: 1, url: 'vol', title: '第一卷', isVolume: true },
  { index: 2, url: 'c2', title: '第2章' },
  { index: 3, url: 'c3', title: '第3章' },
  { index: 4, url: 'c4', title: '第4章' },
]

function input(overrides: Partial<SessionMirrorInput> = {}): SessionMirrorInput {
  return {
    bookUrl: 'book-1',
    sourceId: 'source-1',
    chapters,
    chapterIndex: 0,
    layout: 'scroll',
    ...overrides,
  }
}

test('chapterRefsOf：按当前顺序重排 index，保留卷头标记，不改入参', () => {
  const refs: ChapterRef[] = chapterRefsOf(chapters)
  assert.deepEqual(refs.map(ref => ref.index), [0, 1, 2, 3, 4])
  assert.deepEqual(refs.map(ref => ref.url), ['c0', 'vol', 'c2', 'c3', 'c4'])
  assert.equal(refs[1]?.isVolume, true)
  assert.equal(refs[0]?.isVolume, undefined)
  assert.equal(chapters[2]?.index, 2, '入参不应被改写')
})

test('目录顺序变化时 index 跟随新顺序，而不是沿用旧序号', () => {
  const reordered = [chapters[4]!, chapters[2]!, chapters[0]!]
  const refs = chapterRefsOf(reordered)
  assert.deepEqual(refs.map(ref => [ref.index, ref.url]), [[0, 'c4'], [1, 'c2'], [2, 'c0']])
})

test('A3-1 镜像：四个写入点场景下，模型当前章 == 外壳当前章', () => {
  const cases: Array<[string, SessionMirrorInput]> = [
    ['翻页到下一章（:1060）', input({ chapterIndex: 2 })],
    ['目录跳转（:1212）', input({ chapterIndex: 3 })],
    ['首屏恢复到上次位置（:1407）', input({ chapterIndex: 4 })],
    ['章末提示条进入下一章（:1614）', input({ chapterIndex: 2 })],
    ['切到分页布局', input({ chapterIndex: 3, layout: 'paginate' })],
  ]
  for (const [name, shell] of cases) {
    const mirrored = mirrorSession(createSession(shell.bookUrl, shell.sourceId), shell)
    assert.equal(mirrored.currentIndex, shell.chapterIndex, `${name}：当前章应一致`)
    assert.equal(mirrored.layout, shell.layout, `${name}：布局应一致`)
    assert.equal(mirrorMatches(mirrored, shell), true, `${name}：判据应通过`)
  }
})

test('A3-1 镜像：换源后目录变短，外壳夹住的下标与模型夹取结果一致', () => {
  const long = input({ chapters: Array.from({ length: 10 }, (_, index) => ({ index, url: `u${index}`, title: `第${index}章` })), chapterIndex: 8 })
  const first = mirrorSession(createSession(long.bookUrl, long.sourceId), long)
  assert.equal(mirrorMatches(first, long), true)

  const shortened = { ...long, chapters: long.chapters.slice(0, 3), chapterIndex: 2 }
  const second = mirrorSession(first, shortened)
  assert.equal(second.currentIndex, 2)
  assert.equal(mirrorMatches(second, shortened), true)
})

test('A3-1 镜像：空目录时不算漂移（没有"当前章"可比）', () => {
  const empty = input({ chapters: [], chapterIndex: 0 })
  const session = mirrorSession(createSession(empty.bookUrl, empty.sourceId), empty)
  assert.equal(session.chapters.length, 0)
  assert.equal(mirrorMatches(session, empty), true)
})

test('mirrorMatches 真能抓到漂移（否则这个判据就是空的）', () => {
  const shell = input({ chapterIndex: 3 })
  const mirrored = mirrorSession(createSession(shell.bookUrl, shell.sourceId), shell)
  assert.equal(mirrorMatches(mirrored, shell), true)

  const drifted = { ...mirrored, currentIndex: 2 }
  assert.equal(mirrorMatches(drifted, shell), false)

  const wrongLayout = { ...mirrored, layout: 'paginate' as const }
  assert.equal(mirrorMatches(wrongLayout, shell), false)
})
