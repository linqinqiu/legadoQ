import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type RefObject } from 'react'
import { ReaderBody, type ReaderBodyProps } from '../src/features/reader/ReaderBody'
import type { Chapter } from '../src/lib/api'

/**
 * 连续自动翻页的接线判据（2026-12-08）。
 *
 * hook 每帧直接写 `--reader-auto-offset`，不经过 React；所以这里只钉三件静态事实：
 * ① 主轨道用 `--reader-page` / `--reader-stride` 算位移，不再写死 inline transform；
 * ② 连续档挂 `is-auto-continuous`（CSS 用它关掉 240ms 过渡）；
 * ③ 连续档才渲染底部进度线。
 */

const chapter: Chapter = { url: 'ch-1', title: '第一章', index: 0 }
const ref = <T,>(value: T | null): RefObject<T | null> => ({ current: value })

function props(autoActive: boolean): ReaderBodyProps {
  return {
    pageMode: 'paginate',
    uiV2: false,
    flowKey: 'book-1',
    refs: {
      main: ref<HTMLElement>(null),
      viewport: ref<HTMLDivElement>(null),
      body: ref<HTMLDivElement>(null),
      anchor: ref<HTMLElement>(null),
      sentinel: ref<HTMLElement>(null),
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
      pageIndex: 3,
      pageCount: 10,
      stride: 640,
      columnWidth: 600,
      columnGap: 40,
      isDoubleColumn: false,
      pageAnim: 'none',
      fading: false,
      slideAnimOn: false,
      coverTurn: null,
      coverEntered: false,
      onCoverTransitionEnd: () => {},
      footerTitle: chapter.title,
      autoActive,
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
      hasContent: true,
      chapterLoaded: true,
      message: '',
      mediaSrc: null,
      sourceType: 0,
      isMangaMode: false,
      paragraphs: ['正文'],
      shownParagraphs: ['正文'],
      slowLoad: false,
      chunked: false,
      renderLimit: 40,
      nextChapterTitle: '',
      chapterProgress: 0,
      shownChapterIndex: 0,
      scrubIndex: null,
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
  } as ReaderBodyProps
}

test('连续自动翻页：轨道用 CSS 变量算位移，不再写死 inline transform', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props(true)))
  assert.match(html, /--reader-page:3/)
  assert.match(html, /--reader-stride:640px/)
  assert.doesNotMatch(html, /translateX\(/)
})

test('连续自动翻页：挂 is-auto-continuous 并渲染底部进度线', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props(true)))
  assert.match(html, /reader-paginated-track is-auto-continuous/)
  assert.match(html, /class="reader-auto-progress"/)
})

test('非连续档：不挂类名，也不渲染进度线', () => {
  const html = renderToStaticMarkup(createElement(ReaderBody, props(false)))
  assert.doesNotMatch(html, /is-auto-continuous/)
  assert.doesNotMatch(html, /reader-auto-progress/)
})
