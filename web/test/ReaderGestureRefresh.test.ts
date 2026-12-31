import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { Chapter } from '../src/lib/api'
import { ReaderBody, type ReaderBodyProps } from '../src/features/reader/ReaderBody'
import { shouldFinishReaderGesture, shouldStartReaderGesture } from '../src/features/reader/interaction/readerGestures'

type ElementProps = {
  className?: string
  children?: ReactNode
  [key: string]: unknown
}

function elements(root: ReactNode): ReactElement<ElementProps>[] {
  const found: ReactElement<ElementProps>[] = []
  const visit = (node: ReactNode) => {
    if (!isValidElement<ElementProps>(node)) return
    found.push(node)
    Children.forEach(node.props.children, visit)
  }
  visit(root)
  return found
}

function bodyProps(pageMode: 'scroll' | 'paginate'): ReaderBodyProps {
  const chapter = { title: '第一章', url: 'https://mock.example/1', index: 0 } as Chapter
  const noop = () => undefined
  return {
    pageMode,
    uiV2: false,
    flowKey: chapter.url,
    refs: {
      main: { current: null }, viewport: { current: null }, body: { current: null },
      anchor: { current: null }, sentinel: { current: null },
    },
    events: {
      onMouseUp: noop, onPointerDown: noop, onPointerUp: noop, onPointerCancel: noop,
      onWheel: noop, onContextMenu: noop,
    },
    pagination: {
      pageIndex: 0, pageCount: 2, stride: 600, columnWidth: 580, columnGap: 20,
      isDoubleColumn: false, pageAnim: 'none', fading: false, slideAnimOn: false,
      coverTurn: null, coverEntered: false, onCoverTransitionEnd: noop, footerTitle: chapter.title,
    },
    content: {
      chapter, chapterIndex: 0, totalChapters: 2, head: [], tail: [], pageFillers: [],
      shownTitle: chapter.title, incomingTitle: '', stale: false, loading: false,
      hasContent: true, chapterLoaded: true, message: '', mediaSrc: null, sourceType: 0,
      isMangaMode: false, paragraphs: ['正文'], shownParagraphs: ['正文'], slowLoad: false,
      chunked: false, renderLimit: 1, nextChapterTitle: '', chapterProgress: 0,
      shownChapterIndex: 0, scrubIndex: null,
    },
    actions: {
      convert: text => text, splitBody: content => [content], renderLine: () => null,
      renderManga: () => null, onMediaEnded: noop, onNextChapter: noop, onMore: noop,
      onScrub: noop, onScrubCommit: noop, onRetryChapter: noop, onRecover: noop,
      recoveryLabel: '换源', onExit: noop,
    },
  }
}

test('两种正文形态都把 pointer 与右键监听挂在不会被 flowKey 替换的容器上', () => {
  for (const pageMode of ['scroll', 'paginate'] as const) {
    const props = bodyProps(pageMode)
    const tree = elements(ReaderBody(props))
    const main = tree.find(node => node.type === 'section' && node.props.className === 'reader-main')
    assert.ok(main, `${pageMode} 应有稳定正文容器`)
    for (const handler of ['onPointerDown', 'onPointerUp', 'onPointerCancel', 'onContextMenu'] as const) {
      assert.equal(main.props[handler], props.events[handler], `${pageMode} 的 ${handler} 应留在稳定容器`)
    }
    const keyedBody = tree.find(node => node.type === 'article' && node.key === props.flowKey)
    assert.ok(keyedBody, `${pageMode} 应有会随 flowKey 替换的正文节点`)
    for (const handler of ['onPointerDown', 'onPointerUp', 'onPointerCancel', 'onContextMenu'] as const) {
      assert.equal(keyedBody.props[handler], undefined, `${pageMode} 的 ${handler} 不应挂在会被替换的正文节点上`)
    }
  }
})

test('加载态只拦新手势；已开始的手势不因异步加载态在抬手时失效', () => {
  const idle = { button: 0, loading: false, drawerOpen: false, interactive: false }
  assert.equal(shouldStartReaderGesture(idle), true)
  assert.equal(shouldStartReaderGesture({ ...idle, loading: true }), false)
  assert.equal(shouldStartReaderGesture({ ...idle, drawerOpen: true }), false)
  assert.equal(shouldStartReaderGesture({ ...idle, button: 2 }), false)
  assert.equal(shouldStartReaderGesture({ ...idle, interactive: true }), false)

  const start = { hadSelection: false }
  const finish = { button: 0, interactive: false, startInteractive: false }
  assert.equal(shouldFinishReaderGesture(start, finish), true, '刷新只改变加载态，不应撤销按下时已成立的手势')
})

test('pointercancel、右键、交互目标和已有选区都不会完成翻页手势', () => {
  const finish = { button: 0, interactive: false, startInteractive: false }
  assert.equal(shouldFinishReaderGesture(null, finish), false, '取消后 start 被清空')
  assert.equal(shouldFinishReaderGesture({ hadSelection: false }, { ...finish, button: 2 }), false)
  assert.equal(shouldFinishReaderGesture({ hadSelection: false }, { ...finish, interactive: true }), false)
  assert.equal(shouldFinishReaderGesture({ hadSelection: false }, { ...finish, startInteractive: true }), false)
  assert.equal(shouldFinishReaderGesture({ hadSelection: true }, finish), false)
})

test('停靠目录只参与布局，不进入手势、推移、划词或 Esc 的遮挡门控', () => {
  const reader = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/features/reader/ReaderScreen.tsx'),
    'utf8',
  )
  assert.match(reader, /const overlayDrawer = dockedToc && activeDrawer === 'toc' \? null : activeDrawer/,
    '遮挡门控必须从 activeDrawer 派生，只排除「最上层是停靠目录」的情况')
  for (const wiring of [
    'if (overlayDrawer !== null) dismissMarkingMenuIfStale(\'drawer-open\')',
    'drawerOpen: overlayDrawer !== null',
    'if (!overlayDrawer) return',
    'if (settings.pageMode === \'paginate\' && overlayDrawer) return',
    'if (settings.pageMode !== \'paginate\' || overlayDrawer) return',
    'canOpenMarkingMenu({ activeDrawer: overlayDrawer, loading })',
  ]) {
    assert.ok(reader.includes(wiring), `门控接线丢失：${wiring}`)
  }
  assert.equal((reader.match(/drawerOpen: overlayDrawer !== null/g) ?? []).length, 3,
    '自动翻页、按下前与抬手时都必须使用同一个遮挡门控')
  assert.doesNotMatch(reader, /drawerOpen:\s*(?:!!)?activeDrawer/,
    '任一 reader 手势入口退回 activeDrawer 都会把停靠目录误当遮罩')
})
