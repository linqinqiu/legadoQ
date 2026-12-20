import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findTtsChapter } from '../src/features/reader/tts/ttsChapterScope'

test('朗读章节 scope 在分页与滚动模式下都按章节身份定位', () => {
  const selectors: string[] = []
  const root = {
    querySelector(selector: string) {
      selectors.push(selector)
      return { selector }
    },
  } as unknown as ParentNode

  findTtsChapter(root, 'paginate', 7)
  findTtsChapter(root, 'scroll', 3)

  assert.equal(
    selectors[0],
    '.reader-paginated-column-body .reader-page-chapter[data-chapter-index="7"]',
  )
  assert.equal(
    selectors[1],
    '.reading-content .reader-flow-chapter[data-chapter-index="3"]',
  )
})

test('朗读起始定位的标题和段落都来自 findTtsChapter，不再取 first-of-type', () => {
  const source = readFileSync(
    resolve('src/features/reader/tts/useReaderTts.ts'),
    'utf8',
  )
  assert.match(source, /const chapterEl = findTtsChapter\(scope, settings\.pageMode, chapter\?\.index \?\? chapterIndex\)/)
  assert.match(source, /chapterEl\?\.querySelector<HTMLElement>\('h1'\)/)
  assert.match(source, /chapterEl\?\.querySelectorAll<HTMLElement>\('\[data-paragraph-index\]'\)/)
  assert.doesNotMatch(source, /\.reader-page-chapter:first-of-type|\.reader-flow-chapter:first-of-type/)
})
