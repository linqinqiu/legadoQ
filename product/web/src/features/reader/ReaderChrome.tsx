import type { BookNote, Chapter, TocRuleOption } from '../../lib/api'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ExtensionSlot } from '../../plugins/ExtensionSlot'
import { Md3BottomBar, Md3TopBar } from './Md3Chrome'
import { ReaderCatalog } from './ReaderCatalog'
import { ReaderHeader } from './ReaderHeader'
import { TapZoneEditor } from './interaction/TapZoneEditor'
import type { TapMap } from './interaction/tapZones'
import { resetTtsBarPosition } from './tts/ttsBarPosition'
import type { TtsPlayState } from './tts/ttsEngine'
import { ReaderSettingsSheet } from './settingsPanel/ReaderSettingsSheet'
import type { ReaderSettings } from './settingsPanel/readerSettings'
import type { ReaderUiMode } from './readerUiMode'
import { isPanelOpen } from './interaction/readerPanelState'
import type { ReaderPanelId } from './interaction/readerPanelState'

export interface ReaderChromeProps {
  /** 界面代号（B1 开关）：v4 时顶栏按桌面端原型排版。 */
  readerUiMode: ReaderUiMode
  uiV2: boolean
  activeDrawer: ReaderPanelId | null
  /** v4：左右两层可以同时开着；v3 不传，保持「同时只有一层」。 */
  openPanels?: ReaderPanelId[]
  onClosePanel?: (panel: ReaderPanelId) => void
  onCloseAllPanels?: () => void
  /** v4 分栏：目录抽屉右缘的拖动手柄（v3/窄窗不渲染）。 */
  panelResizing?: boolean
  onPanelResizeStart?: (event: ReactPointerEvent<HTMLDivElement>) => void
  bookName: string
  bookAuthor: string
  sourceId: string
  chapter: Chapter
  chapterIndex: number
  totalChapters: number
  isFullscreen: boolean
  mediaDisabled: boolean
  ttsActive: boolean
  ttsPlayState: TtsPlayState
  notesCount: number
  notesPanel: boolean
  inShelf: boolean
  tapZoneEditing: boolean
  readingLeft: number
  settings: ReaderSettings
  chapters: Chapter[]
  cachedChapterUrls: Set<string>
  chapterWordCounts: ReadonlyMap<string, number>
  convert: (text: string) => string
  notes: BookNote[]
  chapterTitles: Record<number, string>
  localBook: { name: string; tocRule: string | null } | null
  tocRuleOptions: TocRuleOption[]
  actions: {
    onBack: () => void
    onToggleToc: () => void
    onToggleSettings: () => void
    onToggleFullscreen: () => void
    onToggleTts: () => void
    onBookSearch: () => void
    onToggleNotes: () => void
    onToggleBookmark: () => void
    onPrevChapter: () => void
    onNextChapter: () => void
    onSelectChapter: (index: number) => void
    onCloseDrawer: () => void
    onBackToToc: () => void
    onOpenSourceSwitch: () => void
    onRefreshToc?: () => void
    onOpenRefresh?: () => void
    onToggleShelf: () => void
    onJumpNote: (note: BookNote) => void
    onOpenReplaceRules: () => void
    onEditTapZones: () => void
    onCloseTapZone: () => void
    onTapZoneMap: (map: TapMap) => void
    onTapZoneMode: (mode: ReaderSettings['pageMode']) => void
    onTapZonePreset: (paginate: TapMap, scroll: TapMap) => void
    onSettingsChange: (next: ReaderSettings) => void
    onReparseLocal?: (ruleKey: string) => Promise<string | null>
    onOpenStats: () => void
  }
}

/**
 * 阅读器外壳：顶栏（MD3 / legacy）、底栏、目录抽屉、设置抽屉/弹层、抽屉遮罩、点击区域编辑器。
 *
 * 从 `ReaderScreen.tsx` 搬出来的展示层。两条外壳并存是刻意的：
 * `uiV2` 开时用 MD3 顶栏 + 底栏，关时回旧浮动工具栏；章节导航在 MD3 下走点按区/键盘/目录，
 * 所以底栏只留窄屏动作 pill。抽屉遮罩只有目录抽屉两种界面都要，设置抽屉在 MD3 下由弹层自带遮罩。
 */
export function ReaderChrome({
  uiV2,
  readerUiMode,
  activeDrawer,
  openPanels,
  onClosePanel,
  onCloseAllPanels,
  panelResizing,
  onPanelResizeStart,
  bookName,
  bookAuthor,
  sourceId,
  chapter,
  chapterIndex,
  totalChapters,
  isFullscreen,
  mediaDisabled,
  ttsActive,
  ttsPlayState,
  notesCount,
  notesPanel,
  inShelf,
  tapZoneEditing,
  readingLeft,
  settings,
  chapters,
  cachedChapterUrls,
  chapterWordCounts,
  convert,
  notes,
  chapterTitles,
  localBook,
  tocRuleOptions,
  actions,
}: ReaderChromeProps) {
  return (
    <>
      {/* 顶栏：MD3 外壳（PROPOSAL-020）或旧浮动工具栏，由 uiV2 开关切换 */}
      {uiV2 ? <Md3TopBar
        bookName={bookName}
        bookAuthor={bookAuthor}
        v4={readerUiMode === 'v4' || readerUiMode === 'v5'}
        v5={readerUiMode === 'v5'}
        chapterTitle={chapter?.title ? convert(chapter.title) : null}
        menuItems={settings.menuItems}
        isFullscreen={isFullscreen}
        mediaDisabled={mediaDisabled}
        ttsActive={ttsActive}
        ttsPlayState={ttsPlayState}
        onBack={actions.onBack}
        onToggleToc={actions.onToggleToc}
        onToggleSettings={actions.onToggleSettings}
        onToggleFullscreen={actions.onToggleFullscreen}
        onToggleTts={actions.onToggleTts}
        onResetTtsBar={resetTtsBarPosition}
        onBookSearch={actions.onBookSearch}
        onToggleNotes={actions.onToggleNotes}
        notesCount={notesCount}
        onToggleBookmark={actions.onToggleBookmark}
      /> : <ReaderHeader
        bookName={bookName}
        chapterIndex={chapterIndex}
        totalChapters={totalChapters}
        menuItems={settings.menuItems}
        isFullscreen={isFullscreen}
        mediaDisabled={mediaDisabled}
        ttsActive={ttsActive}
        ttsPlayState={ttsPlayState}
        onBack={actions.onBack}
        onToggleToc={actions.onToggleToc}
        onPrevChapter={actions.onPrevChapter}
        onNextChapter={actions.onNextChapter}
        onToggleSettings={actions.onToggleSettings}
        onToggleFullscreen={actions.onToggleFullscreen}
        onToggleTts={actions.onToggleTts}
        onResetTtsBar={resetTtsBarPosition}
        onToggleBookmark={actions.onToggleBookmark}
      />}

      {/* 扩展槽位：第三方/用户可在此注入自定义组件（如统计卡片、快捷工具等）。 */}
      <ExtensionSlot name="reader.toolbar.right" />

      {/* v5：桌面底栏（上一章 / 朗读 / 下一章 + 章节进度 + 字号 / 设置 / 全屏） */}
      {readerUiMode === 'v5' && <Md3BottomBar
        v5
        notesCount={notesCount}
        ttsActive={ttsActive}
        chapterIndex={chapterIndex}
        totalChapters={totalChapters}
        fontSize={settings.fontSize}
        isFullscreen={isFullscreen}
        onPrevChapter={actions.onPrevChapter}
        onNextChapter={actions.onNextChapter}
        onFontStep={delta => actions.onSettingsChange({ ...settings, fontSize: Math.max(10, Math.min(48, settings.fontSize + delta)) })}
        onToggleToc={actions.onToggleToc}
        onToggleTts={actions.onToggleTts}
        onToggleSettings={actions.onToggleSettings}
        onToggleFullscreen={actions.onToggleFullscreen}
      />}

      {/* MD3 底栏：只剩窄屏那一排动作 pill（宽屏整条不渲染）。 */}
      {uiV2 && readerUiMode !== 'v5' && <Md3BottomBar
        notesCount={notesCount}
        ttsActive={ttsActive}
        onToggleToc={actions.onToggleToc}
        onToggleNotes={actions.onToggleNotes}
        onToggleTts={actions.onToggleTts}
        onToggleSettings={actions.onToggleSettings}
        onBookSearch={actions.onBookSearch}
      />}

      {/* TOC Drawer (Left)：桌面与移动统一为覆盖式抽屉，不挤压正文；内容在 ReaderCatalog 里 */}
      <ReaderCatalog
        open={isPanelOpen(openPanels, activeDrawer, 'toc')}
        chapterTitle={chapter?.title ? convert(chapter.title) : null}
        chapters={chapters}
        chapterIndex={chapterIndex}
        cachedUrlsSet={cachedChapterUrls}
        wordCounts={chapterWordCounts}
        convertTitle={convert}
        onSelectChapter={actions.onSelectChapter}
        onCloseDrawer={() => (openPanels ? onClosePanel?.('toc') : actions.onCloseDrawer)}
        notesPanel={notesPanel}
        onBackToToc={actions.onBackToToc}
        onOpenSourceSwitch={actions.onOpenSourceSwitch}
        onRefreshToc={actions.onRefreshToc}
        onOpenRefresh={actions.onOpenRefresh}
        inShelf={inShelf}
        onToggleShelf={actions.onToggleShelf}
        notes={notes}
        onJumpNote={actions.onJumpNote}
        onBookmarkHere={actions.onToggleBookmark}
        bookMeta={{ bookName, author: bookAuthor, sourceId }}
        chapterTitles={chapterTitles}
        autoScrollKey={isPanelOpen(openPanels, activeDrawer, 'toc') ? 1 : 0}
      />

      {/* v4 分栏：目录抽屉右缘的拖动手柄。宽度真源在 ReaderScreen 的 panelWidth，
          这里只负责「按下去」；移动/抬手由那边的 window 监听接。 */}
      {openPanels?.includes('toc') && onPanelResizeStart && (
        <div
          className={`reader-panel-resize${panelResizing ? ' is-resizing' : ''}`}
          onPointerDown={onPanelResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="调整目录宽度"
        />
      )}

      {/* 阅读设置：弹层（MD3）或右侧抽屉（旧界面），内容与标签页在 ReaderSettingsSheet 里 */}
      <ReaderSettingsSheet
        uiV2={uiV2}
        open={isPanelOpen(openPanels, activeDrawer, 'settings')}
        settings={settings}
        onSettingsChange={actions.onSettingsChange}
        onClose={() => (openPanels ? onClosePanel?.('settings') : actions.onCloseDrawer)}
        onOpenReplaceRules={actions.onOpenReplaceRules}
        onEditTapZones={actions.onEditTapZones}
        localBook={localBook}
        tocRuleOptions={tocRuleOptions}
        onReparseLocal={actions.onReparseLocal}
        onOpenStats={actions.onOpenStats}
      />

      {/* Backdrop for Drawers：目录抽屉两种界面都用；设置抽屉在 MD3 下改由弹层自带遮罩 */}
      {(openPanels
        ? openPanels.length > 0
        : Boolean(activeDrawer) && (activeDrawer === 'toc' || !uiV2)) && (
        <div
          className="reader-drawer-backdrop"
          onClick={openPanels ? onCloseAllPanels : actions.onCloseDrawer}
          aria-hidden="true"
        />
      )}

      {/* 点击区域编辑层：盖在正文之上（正文仍渲染，看得见字），只编当前翻页方式那张表。 */}
      {tapZoneEditing && (
        <TapZoneEditor
          map={settings.pageMode === 'paginate' ? settings.tapZones.paginate : settings.tapZones.scroll}
          mode={settings.pageMode}
          left={readingLeft}
          onMap={actions.onTapZoneMap}
          onMode={actions.onTapZoneMode}
          onPreset={actions.onTapZonePreset}
          onClose={actions.onCloseTapZone}
        />
      )}
    </>
  )
}
