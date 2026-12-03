import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type RefObject } from 'react'
import { ReaderBody, type ReaderBodyProps } from '../src/features/reader/ReaderBody'
import type { Chapter } from '../src/lib/api'

/**
 * 正文区的「状态 → 可见元素」判据（审计缺口②：ReaderBody 是用户盯着看的那块，
 * 但此前只有 SSR 冒烟，改坏了看不到）。
 *
 * 只钉三件事，都是用户真实抱怨过的：
 * ① 正文没回来要显示骨架屏，而不是白屏；
 * ② 卡了 8 秒要给「返回书架」这条出路（不止骨架屏）；
 * ③ 报错要翻译成人话 + 给「重新加载 / 换源」。
 */

const chapter: Chapter = { url: 'ch-1', title: '第一章', index: 0 }

function ref<T>(value: T | null): RefObject<T | null> {
  return { current: value }
}

function props(overrides: Partial<ReaderBodyProps['content']> = {}, extra: Partial<ReaderBodyProps> = {}): ReaderBodyProps {
  return {
    pageMode: 'scroll',
    uiV2: false,
    flowKey: 'book-1',
    refs: {
      main: ref<HTMLElement>(null),
      viewport: ref<HTMLDivElement>(null),
      body: ref<HTMLDivElement>(null),
      anchor: ref<HTMLElement>(null),
      sentinel: ref<HTMLDivElement>(null),
    },
    events: {
      onMouseUp: () => {},
      onPointerDown: () => {},
      onPointerUp: () => {},
      onPointerCancel: () => {},
      onWheel: () => {},
      onContextMenu: () => {},
    },
    pagination: {
      pageIndex: 0,
      pageCount: 1,
      stride: 0,
      columnWidth: 600,
      columnGap: 40,
      isDoubleColumn: false,
      pageAnim: 'none',
      fading: false,
      slideAnimOn: false,
      coverTurn: null,
      coverEntered: false,
      onCoverTransitionEnd: () => {},
      footerTitle: '',
    },
    content: {
      chapter,
      chapterIndex: 0,
      totalChapters: 1,
      head: [],
      tail: [],
      pageFillers: [],
      shownTitle: chapter.title,
      incomingTitle: '',
      stale: false,
      loading: false,
      hasContent: false,
      chapterLoaded: true,
      message: '',
      mediaSrc: null,
      sourceType: 0,
      isMangaMode: false,
      paragraphs: [],
      shownParagraphs: [],
      slowLoad: false,
      chunked: false,
      renderLimit: 40,
      nextChapterTitle: '',
      chapterProgress: 0,
      shownChapterIndex: 0,
      scrubIndex: null,
      ...overrides,
    },
    actions: {
      convert: text => text,
      splitBody: content => content.split(/\n+/).filter(Boolean),
      renderLine: (line, index) => createElement('p', { key: index }, line),
      renderManga: () => null,
      onMediaEnded: () => {},
      onNextChapter: () => {},
      onMore: () => {},
      onScrub: () => {},
      onScrubCommit: () => {},
      onRetryChapter: () => {},
      onRecover: () => {},
      recoveryLabel: '换用备选源',
      onExit: () => {},
    },
    ...extra,
  } as ReaderBodyProps
}

test('正文没回来时铺骨架屏，不显示空画布', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props({ loading: true })))
  assert.match(html, /正在从书源拉取正文/)
  assert.match(html, /reader-skeleton-paragraphs/)
})

test('卡住（8 秒）时给「返回书架」这条出路', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props({ loading: true, slowLoad: true })))
  assert.match(html, /正文还没拉回来/)
  assert.match(html, /返回书架/)
  assert.match(html, /换用备选源/)
})

test('报错翻译成人话并给重试/换源', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props({ loading: false, message: '上游返回 HTTP 503' })))
  assert.match(html, /role="alert"/)
  assert.match(html, /重新加载/)
  assert.match(html, /换用备选源/)
  assert.doesNotMatch(html, /reader-skeleton-paragraphs/)
})

test('正文到位后渲染段落，并显示跨章「正在载入」提示', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props({
    loading: true,
    hasContent: true,
    stale: true,
    incomingTitle: '第二章',
    paragraphs: ['第一段', '第二段'],
    shownParagraphs: ['第一段', '第二段'],
  })))
  assert.match(html, /第一段/)
  assert.match(html, /正在载入：第二章/)
  assert.doesNotMatch(html, /reader-skeleton-paragraphs/)
})

test('漫画模式渲染的是漫画容器而不是段落', () => {
  const base = props({ isMangaMode: true, hasContent: true, paragraphs: ['第一段'], shownParagraphs: ['第一段'] })
  const html = renderToStaticMarkup(createElement(ReaderBody, {
    ...base,
    actions: { ...base.actions, renderManga: () => createElement('div', { className: 'manga-page' }, '漫画') },
  }))
  assert.match(html, /manga-page/)
  assert.doesNotMatch(html, /第一段/)
})
