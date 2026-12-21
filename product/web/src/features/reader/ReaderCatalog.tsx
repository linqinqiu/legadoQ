import React, { useDeferredValue, useMemo, useState, useSyncExternalStore } from 'react'
import { filterToc, orderToc, readStoredTocReverse, storeTocReverse } from './content/tocFilter'
import type { BookNote, Chapter } from '../../lib/api'
import { Icon } from '../../icons'
import { NotesPanel } from './notes/NotesPanel'
import { TocDrawerHeader } from './dialogs/TocDrawerHeader'
import { VirtualChapterList } from './VirtualChapterList'
import { TOC_ROW_HEIGHT } from './interaction/readerInteractions'
import { getProgress, subscribeProgress, tocProgressSummary } from './content/readerProgress'
import type { NoteExportMeta } from './notes/noteExport'

/**
 * 目录抽屉：标题栏 + 章节搜索 + 虚拟列表 +（可切换的）笔记面板。
 *
 * 从 `ReaderScreen` 抽出（0.2.15 架构重排第二步）：
 * 这一整块只跟「这本书的章节表」有关，与翻页、正文、分页测量、朗读都不相干。
 *
 * **搜索与倒序状态住在组件内部**：它们是抽屉自己的界面态，别处没有读取者
 * （快捷键不聚焦这个输入框，跳章统一走 `onSelectChapter`）。
 * 把这两个 useState 留在 `ReaderScreen` 只会让父组件多背两个无关变量。
 */
export interface ReaderCatalogProps {
  /** 抽屉是否展开（决定 aside 的 open 类，与内容渲染无关）。 */
  open: boolean
  /** 当前章标题（已过简繁转换）；空表示还没定位到章。 */
  chapterTitle: string | null
  chapters: Chapter[]
  chapterIndex: number
  cachedUrlsSet: Set<string>
  wordCounts: ReadonlyMap<string, number>
  convertTitle: (text: string) => string
  /** 选中某一章：父组件负责切章并关抽屉。 */
  onSelectChapter: (index: number) => void
  onCloseDrawer: () => void

  // —— 标题栏上的开关 ——
  notesPanel: boolean
  onBackToToc: () => void
  onOpenSourceSwitch: () => void
  onRefreshToc?: () => void
  onOpenRefresh?: () => void
  inShelf: boolean
  onToggleShelf: () => void

  // —— 笔记面板 ——
  notes: BookNote[]
  onJumpNote: (note: BookNote) => void
  /** 在当前位置加 / 取消书签；窄屏顶栏放不下，这个入口挂在笔记面板上。 */
  onBookmarkHere?: () => void
  bookMeta: NoteExportMeta
  chapterTitles: Record<number, string>

  /** 抽屉打开时置 1，让列表把当前章滚进视野。 */
  autoScrollKey: number
}

/**
 * 目录底部进度条（原型 `.tocfoot`）。
 *
 * 只展示真实的章节位置进度；全书总字数与可靠阅读速度都没有数据来源，
 * 因此这里不显示“剩余约 N 小时”这类估算。进度自订阅 store，随滚动/翻页更新，
 * 不让整张虚拟目录跟着重渲染。
 */
function TocProgressFooter({ chapterIndex, total }: { chapterIndex: number; total: number }) {
  const progress = useSyncExternalStore(subscribeProgress, getProgress, getProgress)
  const summary = tocProgressSummary(progress, chapterIndex, total)
  if (summary.total <= 0) return null
  return (
    <div className="drawer-footer reader-toc-footer" title="按章节位置估算，不代表字数比例">
      <div
        className="reader-toc-progress"
        role="progressbar"
        aria-label="阅读进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={summary.percent}
      >
        <i style={{ width: `${summary.percent}%` }} />
      </div>
      <span className="reader-toc-progress-text">进度 {summary.percent}% · 第 {summary.chapter} / {summary.total} 章</span>
    </div>
  )
}

export function ReaderCatalog({
  open,
  chapterTitle,
  chapters,
  chapterIndex,
  cachedUrlsSet,
  wordCounts,
  convertTitle,
  onSelectChapter,
  onCloseDrawer,
  notesPanel,
  onBackToToc,
  onOpenSourceSwitch,
  onRefreshToc,
  onOpenRefresh,
  inShelf,
  onToggleShelf,
  notes,
  onJumpNote,
  onBookmarkHere,
  bookMeta,
  chapterTitles,
  autoScrollKey,
}: ReaderCatalogProps) {
  const [chapterQuery, setChapterQuery] = useState('')
  const deferredQuery = useDeferredValue(chapterQuery)

  const filteredChapters = useMemo(() => filterToc(chapters, deferredQuery), [deferredQuery, chapters])

  // 目录倒序（借鉴 Legado TocActivity 的 reverse_toc）：只影响显示顺序，跳转仍用章节原始 index。
  const [tocReverse, setTocReverse] = useState(() => readStoredTocReverse(globalThis.localStorage))
  const toggleTocReverse = () => setTocReverse((value) => { const next = !value; storeTocReverse(next, globalThis.localStorage); return next })
  const tocList = useMemo(() => orderToc(filteredChapters, tocReverse), [filteredChapters, tocReverse])

  return (
    <aside className={`reader-drawer reader-drawer-left ${open ? 'open' : ''}`} aria-label="目录抽屉">
      <TocDrawerHeader
        chapterTitle={chapterTitle}
        chapterCount={chapters.length}
        tocReverse={tocReverse}
        onToggleReverse={toggleTocReverse}
        notesPanel={notesPanel}
        onBackToToc={onBackToToc}
        onOpenSourceSwitch={onOpenSourceSwitch}
        onRefreshToc={onRefreshToc}
        onOpenRefresh={onOpenRefresh}
        inShelf={inShelf}
        onToggleShelf={onToggleShelf}
        onClose={onCloseDrawer}
      />
      {notesPanel ? (
        /* 这本书的全部划线 / 备注，点一条跳到那一章。
           导出需要书名与章名：书名从 bookMeta 取，章名用章节标题表，
           缺章名时导出那边会退回「第 N 章」，不编造。 */
        <NotesPanel
          notes={notes}
          onJump={onJumpNote}
          meta={bookMeta}
          onBookmarkHere={onBookmarkHere}
        />
      ) : (
        <>
          <div className="chapter-search">
            <Icon name="search" />
            <input
              value={chapterQuery}
              onChange={(event) => setChapterQuery(event.target.value)}
              placeholder="搜索章节"
            />
          </div>
          <VirtualChapterList
            chapters={tocList}
            activeChapterIndex={chapterIndex}
            cachedUrlsSet={cachedUrlsSet}
            wordCounts={wordCounts}
            onSelect={(index) => onSelectChapter(index)}
            itemHeight={TOC_ROW_HEIGHT}
            overscan={8}
            convertTitle={convertTitle}
            autoScrollKey={autoScrollKey}
          />
          <TocProgressFooter chapterIndex={chapterIndex} total={chapters.length} />
        </>
      )}
    </aside>
  )
}
