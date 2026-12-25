// React 默认导入是正文要的：`React.ReactNode` / `React.TransitionEvent` / `React.WheelEvent`
// 这些类型引用挂在它身上。（AGENTS §5 那个 classic JSX 的同形坑：`VirtualChapterList` 被
// `renderToStaticMarkup` 静态渲染才需要默认 React 在作用域里 —— 那件组件已拆进
// `VirtualChapterList.tsx`，那条理由与它的默认导入一起搬过去了。）
import React, { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookDetails, BookNote, BookSearchHit, Chapter, SearchResult, SourceSummary, TocRuleOption, bookshelf, bookMedia, book, tocRules, notes } from '../../lib/api'
import { getBrand } from '../../lib/brandStore'
import { isDesktopUi, readReaderUiMode } from './readerUiMode'
import { fitPanelWidth, invalidateEffectivePanelWidth, planPanelEscape, readEffectivePanelWidth, resolveReaderLayout, storePanelWidth, type ReaderPanelId } from './interaction/readerPanelState'
import { registerAppBusy, READER_BUSY_SOURCE } from '../../lib/appBusy'
import { ContextMenuItem, showContextMenu } from '../../components/ContextMenu'
import { matchBestChapter } from '../../components/SourceSwitchModal'
import { Icon } from '../../icons'
import { contentImageUrl, findFirstFullyVisibleParagraphIndex, isAtBottomBoundary, isAtTopBoundary, isInteractiveReaderTarget, isSameSiteAsset, isTapGesture, paginateWheelStep, swipeDirection, ViewportBounds } from './interaction/readerInteractions'
import { onReaderScroll, readReaderScrollMetrics, readerContentCoordinate, readerContentTop, readerViewportCoordinate, readerViewportOffset, scrollReaderBy, scrollReaderTo } from './core/readerViewport'
import { shouldStartReaderGesture, type ReaderGestureStart } from './interaction/readerGestures'
import { planPointerUp } from './interaction/pointerUpPlan'
import { planMarkingMenuDismiss, type MarkingMenuDismissReason } from './interaction/markingMenuDismissal'
import { planContextMenu, type ContextMenuAction } from './interaction/bodyContextMenu'
import { contentRecoveryLabel, resolveContentRecovery } from '../../lib/shelfSourceFallback'
import { confirmSwitchImpact } from '../../lib/switchImpactConfirm'
import { describeSwitchMigration, toTocHints } from '../../lib/switchMigration'
import { readerImageSrc } from './content/readerImage'
import { TapAction, zoneAt } from './interaction/tapZones'
import { tapIntent } from './interaction/tapIntent'
import { isMediaType } from '../../lib/bookType'
import { canOpenMarkingMenu } from './notes/markingMenuGate'
import { chapterEdgePage } from './core/chapterEdgePage'
import { useReaderBookmark } from './useReaderBookmark'
import { splitByTerm } from './searchTerm'
import { performanceMonitor } from '../../lib/performance'
import { setSelection, setSelectionFromDraft } from '../../lib/selectionStore'
import { ReaderBody } from './ReaderBody'
import { reportProgress } from './content/readerProgress'
import { ReaderChrome } from './ReaderChrome'
import { ReaderOverlays } from './ReaderOverlays'
import { NotesFloat } from './notes/NotesFloat'
import { shouldFloatNotes } from './notes/floatPlacement'
import { clampScrollPosition, effectiveReaderFontFamily, isBuiltinSkinHidden, readerBackgroundVars, ReaderSettings, resolveTheme, scrollPosition, themeClassNames, ttsSessionKey, TtsEngineType, BUILTIN_SKINS } from './settingsPanel/readerSettings'
import { stepFontSize } from './content/fontSizeControl'
import { ReaderMenuAction } from './interaction/readerMenu'
import { IDENTITY_CONVERTER, loadScriptConverter, type ScriptConverter } from './content/scriptConvert'
import { readableIndexTowards } from './core/session'
import { coverDirection, planNextPage, planPrevPage } from './interaction/pageTurn'
import { buildWindow, normalizeEntryWindow } from './core/flow'
import { flowAdvance, holdScroll, pageProgress, pageWindowShift, prependLandingPage, sectionAtPage, sectionProgress } from './content/readerFlow'
import { findFirstIntersectingParagraphIndex } from './interaction/readerInteractions'
import { buildParagraphStarts, caretOffsetWithin, checksumText, offsetToParagraph, paragraphAnchor, textOffsetRect, type ChapterPositionMeta, type LogicalPosition } from './content/logicalPosition'
import { effectiveScrollPosition, hasRestorableBody, planRestore } from './content/restorePosition'
import { shouldSuppressProgressWrite } from './content/progressWriteGuard'
import { findViewportAnchor, gradeScrollLanding, type ParagraphBox, type ScrollLanding } from './core/viewportAnchor'
import { cleanAuthor, cleanTitle } from '../../lib/searchFilters'
import { toast } from '../../components/Toast'
import { useReaderCacheStatus } from './useReaderCacheStatus'
import { useReaderChapterContent } from './useReaderChapterContent'
import { useReaderPageTurn } from './useReaderPageTurn'
import { usePaginationMeasurement } from './usePaginationMeasurement'
import { useReadingLog } from './useReadingLog'
import { useReaderNotes } from './useReaderNotes'
import { useReaderPositionJump } from './useReaderPositionJump'
import { resolveJumpReturnChapter } from './jumpReturn'
import { useReaderProgress } from './useReaderProgress'
import { useReaderAutoTurn } from './useReaderAutoTurn'
import { useReaderTocMaintenance } from './hooks/useReaderTocMaintenance'
import { useBoundaryNotice } from './hooks/useBoundaryNotice'
import { useReaderModeRestore } from './hooks/useReaderModeRestore'
import { useTypographyAnchor } from './hooks/useTypographyAnchor'
import { useWindowResizeAnchor } from './hooks/useWindowResizeAnchor'
import { useSessionMirror } from './hooks/useSessionMirror'
import { useReaderImages } from './hooks/useReaderImages'
import { renderParagraphContent as renderParagraph } from './components/ReaderParagraphContent'
import { renderContentImage, renderMangaPage, type ReaderImageBlockContext } from './components/ReaderImageBlocks'
import { removeBookFromShelfAndDevice } from '../../lib/shelfRemoval'
import { renderNoteHighlights } from './NoteHighlights'
import { TtsContext } from './tts/ReaderTtsContext'
import { useReaderTts } from './tts/useReaderTts'
import { ITtsEngine, WebSpeechEngine, HttpAudioTtsEngine, TtsSpeakMode, isPlayInterruptedError } from './tts/ttsEngine'
import { isTypingTarget, normalizeKey, READER_SHORTCUTS, shortcutFor } from './interaction/shortcuts'
import { warmContentImages } from './content/contentImages'
import { splitParagraphs } from './content/paragraphs'
import { contentHashOf, encodeIdentity, positionMatches, transformHashOf, type PositionIdentity } from './content/contentIdentity'
import { isSameBookIdentity } from './content/staleBookWriteGuard'
import { ALGORITHM_VERSION, ENGINE_VERSION, VOCABULARY_REVISION } from './dict/openccRevision'

/**
 * 落库用的校验值：有双指纹就写 v2（读侧可判精确/降级），没有就退回旧 8 位。
 * 这一段在 P3 之后是**唯一**的写入口，别在别处再拼 `positionChecksum`。
 */
function persistChecksum(meta: { checksum: string; identity?: PositionIdentity | null }): string {
  return meta.identity ? encodeIdentity(meta.identity.contentHash, meta.identity.transformHash) : meta.checksum
}

/** 当前口径的双指纹：content 只算一次（splitParagraphs 结果复用），transform 按四字段。 */
function identityOf(lines: readonly string[], scriptMode: string): PositionIdentity {
  return {
    contentHash: contentHashOf(lines),
    transformHash: transformHashOf({
      engineVersion: ENGINE_VERSION,
      algorithmVersion: ALGORITHM_VERSION,
      scriptMode,
      vocabularyRevision: VOCABULARY_REVISION,
    }),
  }
}
import { CHUNK_SIZE, ensureLimit, growLimit, shouldChunk } from './content/chunkedRender'
import { citationOf } from './notes/citation'
import { mangaFraction, mangaIndexAtOffset, mangaNextStart, mangaPageLabel, mangaPages, mangaPrevStart, mangaSpreadPages, mangaSpreadSize, mangaSpreadStart } from './content/mangaPages'
import { noteHighlightVars } from './content/noteHighlight'
import type { OpenBook } from '../../lib/openBook'
import {
  downloadChaptersToOffline,
} from '../../lib/offlineStorage'

type ReaderScreenProps = {
  openBook: OpenBook
  startIndex: number
  settings: ReaderSettings
  onSettingsChange: (next: ReaderSettings) => void
  onClose: () => void
  /**
   * 本机书源表，只用来回答"读不出来的时候有没有现成的备选可以一键换过去"。
   * 缺省空数组：那样只会给"在已拥有的书源里找"（换源弹窗自己会去拉表），
   * 所以不传也不会出现"点了没反应"。
   */
  sources?: SourceSummary[]
}

/** A3-2：换章的来源。只用于诊断与文档，不参与逻辑分支。 */
export type ChapterNavReason = 'change' | 'source-switch' | 'flow-advance' | 'toc-repair'

export function ReaderScreen({ openBook, startIndex, settings, onSettingsChange, onClose, sources = [] }: ReaderScreenProps) {
  const [currentBook, setCurrentBook] = useState<OpenBook>(openBook)
  /**
   * 简繁转换（用户 2026-10-11 的 A–F 里 C 项）。词表 200KB 上下，只有开了才去拉 chunk，
   * 所以这里是"先恒等、载好了再换"——没开的人一点代价都不付。
   *
   * 声明放在最前面：章名、正文、目录、页脚、浏览器标题栏、朗读都过它，
   * 摆在中途会让前半段的调用撞上暂时性死区。
   *
   * **转换器是函数，凡是被 React 当"值"收的地方都要包一层**：
   * ① 初始化器 `useState(() => IDENTITY_CONVERTER)` —— 直接写 `useState(IDENTITY_CONVERTER)`
   *    会被当**惰性初始化器**调用一次（`IDENTITY_CONVERTER()` 无参 → 返回 `undefined`），
   *    于是 `convert` 是 `undefined`，正文一渲染就 `convert is not a function`、整屏"阅读器崩了"。
   * ② `setConvert(() => loaded)` —— 直接 `setConvert(loaded)` 会被当 updater 调用（入参是上一轮
   *    state），表现为"设置开了但正文没变"。两处是同一个坑的两面。
   */
  const [convert, setConvert] = useState<ScriptConverter>(() => IDENTITY_CONVERTER)
  useEffect(() => registerAppBusy(READER_BUSY_SOURCE), [])
  useEffect(() => {
    let alive = true
    loadScriptConverter(settings.scriptMode)
      .then(loaded => { if (alive) setConvert(() => loaded) })
      // 词表拉不下来（离线首开、chunk 404）就退回原文：读得慢总好过读不了
      .catch(() => { if (alive) setConvert(() => IDENTITY_CONVERTER) })
    return () => { alive = false }
  }, [settings.scriptMode])

  /** 可选的目录规则清单（只在读本地书时取一次）；取不到就不摆这一档控件。 */
  const [tocRuleOptions, setTocRuleOptions] = useState<TocRuleOption[]>([])
  /**
   * 滚动模式的续接窗口（用户 2026-10-02：「章节间的连接还是不对，怎么能跳转呢，不是一体的吗」）。
   * 锚点章之后已经取到正文的章节，渲染在同一个滚动容器里 —— 读完一章是"顶上来"，不是"跳过去"。
   */
  const [flowTail, setFlowTail] = useState<{ chapter: Chapter; content: string }[]>([])
  // 切模式落点时如果文档高度不够（scrollTo 被夹在底部），先把续接窗口多挂一章再落点。
  const [tailTarget, setTailTarget] = useState(2)
  /** 跨过章边界摘掉顶部那几章时，新锚点该停在屏幕上哪（null = 这一帧不需要校正）。 */
  const pendingKeepRef = useRef<number | null>(null)
  /** 正在"续接推进"（不是用户主动跳章）：这一帧不许 scrollTo，也不许重放进场动画。 */
  const flowAdvanceRef = useRef(false)
  /** 容器 key：只有主动跳章/换源/换书才换；续接推进不换，否则每跨一章白闪一次。 */
  const [flowKey, setFlowKey] = useState(() => openBook.chapters[startIndex]?.url || openBook.bookUrl)
  /** 朗读按段落索引找节点必须限定在锚点那一章里，否则会挑到续接进来的下一章。 */
  const anchorSectionRef = useRef<HTMLElement | null>(null)
  // 滚动回调是长期存在的闭包，读续接窗口要经 ref（与 currentChapterUrlRef 同一手法）
  const flowTailRef = useRef<{ chapter: Chapter; content: string }[]>([])
  /**
   * 续接窗口的**前面一半**（用户 2026-10-04：「你只是在两章之间起作用了，往回怎么办」）。
   *
   * 原来窗口只有尾巴：往回翻到第 0 页就 `changeChapter(-1,'last')` —— 换锚点、清空窗口、
   * 再按"当时量到的页数"跳到最后一页。而那一刻尾章还没挂上来、垫栏还没补上，页数还在变，
   * 于是落点算的是**旧窗口**的页码。实测（双栏、书「像素游戏成真了…」）：
   * 前进是 `8/15 → 1/16`（一步一页），后退一步却落到 `4/15` —— 第 11 章在这一窗里占 1–8 页，
   * 该回的是 8，落在中间就是"往回翻不知道自己在哪"。
   *
   * 现在改成与前进对称：往回翻到窗口开头时，把上一章**接到窗口前面**，页码整体加上它的页数，
   * 眼前这一页一个字都不动，"上一页"就真的只是上一页。不需要任何"猜最后一页"的算术。
   */
  const [flowHead, setFlowHead] = useState<{ chapter: Chapter; content: string }[]>([])
  const flowHeadRef = useRef<{ chapter: Chapter; content: string }[]>([])
  /** 刚把某一章接到窗口前面：先记着是哪一章，量完 DOM 才知道它占几页、页码要后移多少。 */
  const pendingPrependRef = useRef<string | null>(null)
  /** 同一个手法：判断"只能往前顶"要读当前的那一个，不能闭包里那个早就过期的数字。 */
  /**
   * A3-1：把外壳的当前章/布局镜像进 `core/session`（只读，不回写）。
   * 渲染到 `data-session-index` 上，真浏览器判据据此比对「模型里的章 == 看到的章」。
   */
  const { session: sessionMirror, jump: jumpSession } = useSessionMirror({
    bookUrl: currentBook.bookUrl,
    sourceId: currentBook.details.sourceId,
    chapters: currentBook.chapters,
    layout: settings.pageMode,
    initialChapterIndex: startIndex,
  })
  /**
   * A3-3：**当前章的唯一真源是模型**。
   *
   * 外壳不再持有 `chapterIndex` state：它每次渲染都从 `sessionMirror.currentIndex` 派生。
   * 于是「模型先行」不再是纪律而是结构 —— 没有第二份可写的副本，就不存在两份不同步。
   */
  const chapterIndex = sessionMirror.currentIndex
  const chapterIndexRef = useRef(chapterIndex)
  chapterIndexRef.current = chapterIndex
  /**
   * A3-2：**换章的唯一入口**。
   *
   * 外壳里所有「当前章变了」都必须走这里：先让 `core/session` 的模型动（`jumpSession`），
   * 再改外壳状态。写入口从 5 处收敛成 1 处，且顺序固定为「模型先行、外壳跟随」——
   * 绕过它的写法会让模型与外壳错开，被判据 11（`data-session-index` vs 屏幕首段所在章）直接抓到。
   *
   * `reason` 只进诊断：它决定这属于哪一类换章（用户翻页/换源/续接推进/目录自愈），
   * 出问题时能从同一个入口看出是谁动的。
   */
  const goToChapter = useCallback((next: number, reason: ChapterNavReason) => {
    if (import.meta.env.DEV) {
      console.debug('[reader] 换章', reason, chapterIndexRef.current, '->', next)
    }
    jumpSession(next)
  }, [jumpSession])
  /** 目录维护 hook 只用这一种换章（自愈：把越界的下标夹回来），单独给一个窄接口。 */
  const repairChapterIndex = useCallback((index: number) => goToChapter(index, 'toc-repair'), [goToChapter])
  /**
   * 抽屉状态。v3 是互斥的：同一时刻只有一层（`activeDrawerV3`）。
   * v4 拆成两层：目录在左、设置在右，可以同时开着 —— 原型就是这么摆的
   * （`resolveReaderLayout` 只在窄屏退化成单列）。
   *
   * `activeDrawer` 仍取「最上面那层」，所以所有拿它当布尔用的地方（遮罩、翻页屏蔽、
   * 划词菜单、Escape）语义不变：v3 下的行为一个字都没改。
   */
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth))
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const splitReader = resolveReaderLayout(viewportWidth) === 'split'
  const [openPanels, setOpenPanels] = useState<ReaderPanelId[]>([])
  const [activeDrawerV3, setActiveDrawerV3] = useState<ReaderPanelId | null>(null)
  const readerUiMode = useMemo(() => readReaderUiMode(), [])

  /** v4 浮动笔记：状态放在这里而不是笔记 hook 里 —— 它只是「显示形态」，不影响笔记数据。 */
  const [notesFloatOpen, setNotesFloatOpen] = useState(false)
  const activeDrawer = isDesktopUi(readerUiMode)
    ? (openPanels[openPanels.length - 1] ?? null)
    : activeDrawerV3
  /**
   * v5（原型 `.toc` 那种形态）：目录不是抽屉，而是正文左边常驻的一列，首屏就展开，
   * 用户按 `.tochead` 的收起按钮才关掉。关掉时 `activeDrawer` 为 null、第一列宽度回 0、
   * 正文占满。所以拿 `activeDrawer` 当「有面板盖住了」用的地方都要排除「目录已停靠」，
   * 否则翻页与划词会被自己的目录挡死。
   */
  const dockedToc = readerUiMode === 'v5' && splitReader && openPanels.includes('toc')
  const overlayToc = readerUiMode === 'v5' && !splitReader && openPanels.includes('toc')
  // 停靠目录与正文并排，不是盖在正文上的抽屉。只有覆盖式面板才屏蔽手势、
  // 自动翻页、划词和 Esc；停靠目录本身不能被当成这层遮挡。
  // 注意只在「最上层就是停靠目录」时排除：停靠目录之上再开设置等覆盖面板时，
  // 遮挡仍然成立（v5 分栏下 openPanels 形如 ['toc', 'settings']）。
  const overlayDrawer = dockedToc && activeDrawer === 'toc' ? null : activeDrawer
  useEffect(() => {
    if (readerUiMode !== 'v5') return
    setOpenPanels(prev => (splitReader ? (prev.length > 0 ? prev : ['toc']) : prev.filter(panel => panel !== 'toc')))
  }, [readerUiMode, splitReader])
  /**
   * v4 面板宽度：拖动中直接写 state（每帧跟手），抬手才落 localStorage；
   * Escape 回退到拖动前的宽度、不落存储。v3 不渲染手柄，这段状态也不会被用到。
   */
  const [panelWidth, setPanelWidth] = useState<number>(() => readEffectivePanelWidth())
  const [panelDrag, setPanelDrag] = useState<{ startX: number; startWidth: number } | null>(null)
  /** 切换/关闭：v4 走栈（null 只关最上面一层），v3 落到原来的单值 state。 */
  const setActiveDrawer = useCallback(
    (next: ReaderPanelId | null | ((prev: ReaderPanelId | null) => ReaderPanelId | null)) => {
      if (!isDesktopUi(readerUiMode)) {
        setActiveDrawerV3(prev => (typeof next === 'function' ? next(prev) : next))
        return
      }
      if (readerUiMode === 'v5' && !splitReader) {
        setOpenPanels(prev => {
          const top = prev[prev.length - 1] ?? null
          const want = typeof next === 'function' ? next(top) : next
          if (want === null) return []
          if (want === top) return prev
          return [want]
        })
        return
      }
      setOpenPanels(prev => {
        const top = prev[prev.length - 1] ?? null
        const want = typeof next === 'function' ? next(top) : next
        if (want === top) return prev
        if (want === null) return prev.slice(0, -1)
        return prev.includes(want) ? prev.filter(panel => panel !== want) : [...prev, want]
      })
    },
    [readerUiMode, splitReader],
  )
  /** 面板自己的 × 关自己那一层 —— 不能复用「关最上面一层」。 */
  const closePanel = useCallback((panel: ReaderPanelId) => {
    setOpenPanels(prev => prev.filter(item => item !== panel))
  }, [])
  /** 遮罩点击一次全关：两层都开着时，点空白只想回到阅读。 */
  const closeAllPanels = useCallback(() => {
    setOpenPanels([])
    setActiveDrawerV3(null)
  }, [])
  /** 「在正文上编辑点击区域」那层开着没有（见 TapZoneEditor）。 */
  const [tapZoneEditing, setTapZoneEditing] = useState(false)
  const [toolbarsVisible, setToolbarsVisible] = useState(false)
  // PROPOSAL-020：MD3 阅读外壳，**默认开启**；`?ui=legacy` 或 localStorage 置 0 时回旧界面（回退用）。
  const [uiV2] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('ui')
      if (q === 'legacy') return false
      if (q === 'md3') return true
      return window.localStorage.getItem('reader-ui-v2') !== '0'
    } catch { return true }
  })
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null)
  const [showSourceSwitch, setShowSourceSwitch] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void document.documentElement.requestFullscreen().catch(() => undefined)
  }
  const [showReplaceRules, setShowReplaceRules] = useState(false)
  const [showRefreshChapters, setShowRefreshChapters] = useState(false)

  // Pagination states
  const [pageIndex, setPageIndex] = useState(0)
  const columnGap = 40

  // 翻页动画（slide / fade / cover）整段收进 hook；这里只拿渲染要用的值。
  const {
    pageAnim,
    fading,
    slideAnimOn,
    coverTurn,
    setCoverTurn,
    coverEntered,
    onCoverTransitionEnd,
  } = useReaderPageTurn({
    pageMode: settings.pageMode,
    pageAnim: settings.pageAnim,
    pageIndex,
    setPageIndex,
  })

  const currentRef = useRef<{ chapter: Chapter; position: number } | null>(null)
  const restoredRef = useRef(false)
  // S4：取样被压掉时只记一次，避免逐帧刷屏。
  const writeSkipLoggedRef = useRef(false)
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const lastScrollYRef = useRef(0)
  /**
   * 比例恢复要跨过一次“短正文首帧 -> 续载后变高”的窗口。
   * 只在滚动容量真的增长时重放；用户一旦操作立即撤销，避免把读者拽回旧位置。
   */
  const pendingProportionRestoreRef = useRef<{
    ratio: number
    chapterIndex: number
    lastMax: number
    lastTop: number
    startedAt: number
  } | null>(null)
  /** 翻页模式切换的落点：切走前在旧布局量到的屏首第一段，切完在新布局里滚回去。 */
  const pendingModePositionRef = useRef<(LogicalPosition & { chapterIndex: number }) | null>(null)
  const pageStartsRef = useRef<Map<number, { chapterIndex: number; chapterUrl?: string; charOffset: number }>>(new Map())
  /** `pageIndex` 的 ref 版：窗口宽度变化时，测量要取「旧排版这一页的首段」当锚点。 */
  const pageIndexRef = useRef(0)
  pageIndexRef.current = pageIndex
  const pointerStartRef = useRef<(ReaderGestureStart & { x: number; y: number; target: EventTarget | null }) | null>(null)
  const targetInitialPageRef = useRef<'first' | 'last' | null>(null)
  const initialPagePositionRef = useRef<number | null>(null)
  /** 首屏要恢复的语义位置；与 fraction 同时准备，语义位置校验通过时优先。 */
  const initialLogicalPositionRef = useRef<(LogicalPosition & { chapterIndex: number }) | null>(null)
  /** 从笔记面板跳过来、还在等正文加载的那一条（跨章跳转用）。 */
  const pendingNoteJumpRef = useRef<(LogicalPosition & { chapterIndex: number }) | null>(null)
  const wheelTimerRef = useRef<number | null>(null)
  // 滚轮增量累计量（像素）与"没在滚了就清零"的定时器：见 readerInteractions.paginateWheelStep
  const wheelAccumRef = useRef(0)
  const wheelIdleRef = useRef<number | null>(null)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  /** 分页主轨道：连续自动翻页直接写 `--reader-auto-offset`，避免每帧重渲染。 */
  const autoTrackRef = useRef<HTMLDivElement | null>(null)
  /** 连续自动翻页的底部 1px 进度线。 */
  const autoProgressRef = useRef<HTMLDivElement | null>(null)
  /** 正文区（.reader-main）：点击分区按它的矩形算，不按整窗算。 */
  const readerMainRef = useRef<HTMLElement | null>(null)

  const chapter: Chapter | undefined = currentBook.chapters[chapterIndex]
  // 异步回调里判断「这一章还是不是当前章」必须用 ref：闭包捕获的 chapter 是发起请求那一刻的。
  const currentChapterUrlRef = useRef('')
  currentChapterUrlRef.current = chapter?.url ?? ''
  // 同一手法的「这一本还是不是当前书」：目录/正文维护回包写回前必须核对，
  // 否则换书/换源后迟到的结果会把旧书的章节接进新书的界面。
  const currentBookIdentityRef = useRef({ sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl })
  currentBookIdentityRef.current = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }
  // AI 闭环：记住「本章原始正文」（AI 覆盖应用之前的那一版），用于「撤销」回滚。
  // 只在正常加载正文时写入；AI 覆盖走 setContent 直接改，不会污染这里。
  const chapterBaseContentRef = useRef('')
  const bookName = currentBook.details.name || '书籍正文'

  // 离线缓存状态（书架记录 + 本地 IndexedDB）整段收进 hook，阅读器只消费它的返回值。
  const {
    cacheStatus,
    cachedChapterUrls,
    setCachedChapterUrls,
    chapterWordCounts,
    setChapterWordCounts,
    inShelf,
    setInShelf,
    shelfTocRule,
    setShelfTocRule,
    syncCacheStatus,
  } = useReaderCacheStatus({
    bookName,
    sourceId: currentBook.details.sourceId,
    bookUrl: currentBook.bookUrl,
    chapterCount: currentBook.chapters.length,
  })

  /**
   * 正文落地后的簿记：字数、缓存标记、图片预热、首屏定位。
   *
   * 状态与请求本身在 `useReaderChapterContent` 里；这里只保留"阅读器才知道"的那几件事
   * （续接推进标记、首屏恢复锚点、当前章 ref）。回调放在 hook 的 ref 里，所以它每次渲染
   * 换身份不会让加载 effect 重跑。
   */
  const handleChapterLoaded = useCallback((nextContent: string, nextMediaUrl: string | null, loadedChapter: Chapter) => {
    chapterBaseContentRef.current = nextContent
    // 「当获取到内容的时候」就把这一章的字数记进表里：服务端这一刻同时把正文写进了缓存
    // （BookContentRoutes 的 cacheBookContent），但界面不该等下一轮同步才显示出眼前这一章的字数。
    if (nextContent.length > 0) {
      setChapterWordCounts(prev => {
        if (prev.get(loadedChapter.url) === nextContent.length) return prev
        const nextMap = new Map(prev)
        nextMap.set(loadedChapter.url, nextContent.length)
        return nextMap
      })
      // 同一刻这一章在服务端已经落库，云朵该立刻熄掉。缓存标记的轮询只在 `state==='caching'`
      // 时才跑，平时读到的新章不会有人再来拉 —— "读着读着云还挂着"就是这条断链。
      setCachedChapterUrls(prev => (prev.has(loadedChapter.url) ? prev : new Set(prev).add(loadedChapter.url)))
    }
    // 漫画/图文章节：趁用户看首屏，把正文里的图片提前喂给服务端代理取回落盘缓存。
    warmContentImages(nextContent, loadedChapter.url, currentBook.details.sourceId)
    // 续接推进时 position 给 null：下面那个定位 effect 见到 null 就直接返回，
    // 于是"跨章"不再伴随任何 scrollTo —— 这正是"不是一体的吗"要的答案。
    const advancing = flowAdvanceRef.current
    flowAdvanceRef.current = false
    // 「逻辑位置优先、滚动比例退路」的优先级收在 content/restorePosition 的纯函数里，
    // 这里只负责把四个事实喂进去（A5-1：恢复策略从 2300 行组件里搬出来）。
    // 当前口径必须从**这一章刚到的正文**现算：`content` state 此刻可能还是上一章。
    const nextLines = splitParagraphs(nextContent)
    const nextChecksum = nextContent.length > 0 ? checksumText(`${settings.scriptMode}\n${nextLines.join('\n')}`) : ''
    const nextIdentity = nextContent.length > 0 ? identityOf(nextLines, settings.scriptMode) : null
    const plan = planRestore({
      advancing,
      alreadyRestored: restoredRef.current,
      isStartChapter: loadedChapter.index === startIndex,
      saved: currentBook.progress,
      currentChecksum: nextChecksum || null,
      paragraphCount: nextLines.length,
      currentIdentity: nextIdentity,
      // S3：换源/正文重写时按段落号降级（B 侧默认仍按比例，见 restorePosition 的类型注释）。
      anchorOnContentChange: true,
    })
    const position = effectiveScrollPosition(plan, advancing)
    // 口径变了（简繁/换源/正文改写）而锚点可用：落到同一段的段首。
    // 合成一个"checksum 就等于当前口径"的逻辑位置，让两条消费路径（滚动/分页）
    // 既有的 `positionChecksum === 当前` 守卫原样生效，不改它们的判据。
    let logical = plan.logical
    if (plan.anchorIndex != null) {
      // 只带段号：旧口径的 charOffset 不可信，消费端会用当前排版的 starts 解析成字符位置。
      // `-1` 是「没有可用字符偏移」的显式占位，不是合法位置。
        logical = {
        charOffset: -1,
        paragraphAnchor: paragraphAnchor(plan.anchorIndex),
        positionChecksum: nextChecksum,
        ...(nextIdentity ?? {}),
      }
    }
    initialLogicalPositionRef.current = logical
      ? { chapterIndex: loadedChapter.index, ...logical }
      : null
    // 正文没到（离线失败 / 源失效 / 204 / 章节被清空）：这一章只是空壳。
    // 不置 `restoredRef` —— 否则用户重试成功后已经「恢复过」，不会再按存档落点，
    // 位置就被永久钉在章首。空壳也不预置首帧位置，避免把 0 当成存下来的比例。
    if (!hasRestorableBody(nextContent, nextMediaUrl)) {
      restoredRef.current = false
      initialLogicalPositionRef.current = null
      initialPagePositionRef.current = null
      currentRef.current = { chapter: loadedChapter, position: position ?? 0 }
      return
    }
    restoredRef.current = true
    currentRef.current = { chapter: loadedChapter, position: position ?? 0 }
    const saved = currentBook.progress
    const hasSavedPosition = saved != null && (
      Number.isFinite(saved.scrollPosition)
      || Number.isFinite(saved.charOffset)
      || Boolean(saved.paragraphAnchor)
      || Boolean(saved.positionChecksum)
    )
    /*
      `planRestore` 对“没有存档”也返回比例 0。把这个 0 当成待恢复比例会让新书首屏
      持续持有一次异步比例恢复；用户刚滚开后，续接章挂载又把它拉回章首，甚至提前落一条
      进度。只有服务端确实带回位置字段时才登记首屏比例。
    */
    initialPagePositionRef.current = position !== null && hasSavedPosition ? position : null
  }, [currentBook.details.sourceId, currentBook.progress, setCachedChapterUrls, setChapterWordCounts, settings.scriptMode, startIndex])

  const {
    content,
    setContent,
    mediaUrl,
    setMediaUrl,
    loadedChapterUrl,
    setLoadedChapterUrl,
    message,
    setMessage,
    loading,
    setLoading,
    fetchContent,
    forgetCachedContent,
    preloadNextChapter,
    preloadPrevChapter,
    clearPreload,
    reload: reloadChapter,
  } = useReaderChapterContent({
    chapter,
    chapters: currentBook.chapters,
    sourceId: currentBook.details.sourceId,
    bookUrl: currentBook.bookUrl,
    startIndex,
    progress: currentBook.progress,
    onLoaded: handleChapterLoaded,
  })

  // 阅读记录：停留计时与 30 秒分段上报收进 hook。
  useReadingLog({
    sourceId: currentBook.details.sourceId,
    bookUrl: currentBook.bookUrl,
    bookName: currentBook.details.name,
    chapterIndex,
    chapterUrl: chapter?.url,
  })

  /** 读本地书时才去取规则清单；取不到就整档不出现，不摆一个点了没反应的控件。 */
  useEffect(() => {
    if (currentBook.details.sourceId !== 'loc_book' || tocRuleOptions.length > 0) return
    void tocRules.list().then(list => setTocRuleOptions(list.options)).catch(() => undefined)
  }, [currentBook.details.sourceId, tocRuleOptions.length])

  // 目录与正文维护（本地书重切规则、站源书刷新目录、刷新正文、净化规则改后重载）整段收进 hook。
  const {
    reparseLocalBook,
    handleRefreshToc,
    handleChaptersRefreshed,
    handleReplaceRulesChanged,
  } = useReaderTocMaintenance({
    currentBook,
    setCurrentBook,
    chapterIndex,
    goToChapter: repairChapterIndex,
    setFlowKey,
    setFlowTail,
    setFlowHead,
    setShelfTocRule,
    clearPreload,
    forgetCachedContent,
    syncCacheStatus,
    chapter,
    flowTailRef,
    flowHeadRef,
    currentChapterUrlRef,
    chapterBaseContentRef,
    setContent,
    setMediaUrl,
    setLoadedChapterUrl,
    setLoading,
    setMessage,
    setCachedChapterUrls,
    setChapterWordCounts,
  })

  useEffect(() => {
    // 名字读单一来源而不是写死「legadoQ」：用户改了应用名之后，
    // 这里若照旧硬编码，一进阅读器标签页就把新名字冲回去（"改了又变回去"最难查）。
    const brandName = getBrand().displayName
    const shown = chapter?.title ? convert(chapter.title) : ''
    const title = shown ? `${bookName} - ${shown} | ${brandName}` : `${bookName} | ${brandName}`
    document.title = title
    return () => {
      document.title = getBrand().displayName
    }
  }, [bookName, chapter?.title, convert])

  // 灯箱 + 配图取失败重取：整簇收进 hook，逻辑未改。
  const {
    lightboxSrc,
    setLightboxSrc,
    imageGeneration,
    failedImages,
    setFailedImages,
    refetchChapterImage,
  } = useReaderImages()

  // 拖动进度条时的临时读数：松手/键盘抬起才真正切章，避免拖一格发一次正文请求。
  const [scrubIndex, setScrubIndex] = useState<number | null>(null)
  const shownChapterIndex = scrubIndex ?? chapterIndex
  const chapterProgress = currentBook.chapters.length > 1 ? (shownChapterIndex / (currentBook.chapters.length - 1)) * 100 : 0

  const isCurrentChapterLoaded = loadedChapterUrl === chapter?.url && !loading
  // content 与 loadedChapterUrl 在 applyContent 里成对写入，所以 loadedChapterUrl 就是
  // "屏幕上这段正文属于哪一章"。切章瞬间它与 chapter 不一致 = 正在过渡：旧正文继续挂着（变暗 +
  // 顶部一条「正在载入」），而不是被骨架屏挖空。
  const isStaleContent = loading && !!content && loadedChapterUrl !== (chapter?.url ?? '')

  /**
   * 续接进来的章（`flowHead` / `flowTail`）也走这条：**拆段之后逐段转**，不是把整章转完再拆。
   * 词组的匹配范围因此止于段内 —— 不会让上一段末尾和下一段开头凑出一个词组来。
   */
  const splitBody = useCallback((text: string) => splitParagraphs(text).map(convert), [convert])
  const paragraphs = useMemo(() => (content ? splitBody(content) : []), [content, splitBody])
  /**
   * 超大章节分块渲染：普通章节不受影响（阈值 400 段）。
   * 分页模式不参与 —— 它要把整章量成列，缺段就量不出总页数。
   */
  const chunked = shouldChunk(settings.pageMode, paragraphs.length)
  const [renderLimit, setRenderLimit] = useState(CHUNK_SIZE)
  const chunkSentinelRef = useRef<HTMLDivElement | null>(null)
  const shownParagraphs = chunked ? paragraphs.slice(0, renderLimit) : paragraphs
  /** 换章 / 换正文就回到第一块：分块状态不能跨章带走。 */
  useEffect(() => { setRenderLimit(CHUNK_SIZE) }, [content, chapter?.index])
  /** 要把某一段挂出来（跳笔记 / 搜索命中 / 朗读跟读）：按块对齐地补，不多挂。 */
  const revealParagraph = useCallback((index: number) => {
    setRenderLimit(limit => ensureLimit(limit, index, paragraphs.length))
  }, [paragraphs.length])
  /** 滚到这一块末尾就自动补下一块；IntersectionObserver 不可用时下面的按钮也能补。 */
  useEffect(() => {
    if (!chunked || renderLimit >= paragraphs.length) return
    const node = chunkSentinelRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setRenderLimit(limit => growLimit(limit, paragraphs.length))
    }, { rootMargin: '800px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [chunked, renderLimit, paragraphs.length])

  /**
   * 漫画阅读模式。
   *
   * 漫画源（`bookSourceType === 2`）的一章正文就是一串 `![图片](地址)` 占位行。默认把它们
   * 一屏一张地铺开、按图翻页：长图不会被文本分页从中间切开，跨页衔接也更接近漫画阅读器。
   * 关掉（`settings.mangaSinglePage === false`）就退回普通图文混排。
   *
   * 宽屏可以双页对开（`mangaSpread`），顺序按 `mangaDirection` 决定前一张在左还是在右；
   * 窄屏一律单页 —— 两张并排各自不到 300px，不如一张大图。
   */
  const mangaPageList = useMemo(() => mangaPages(paragraphs), [paragraphs])
  const mangaImages = useMemo(() => mangaPageList.map(page => page.url), [mangaPageList])
  const isMangaMode = currentBook.details.sourceType === 2 && settings.mangaSinglePage && mangaImages.length > 0
  const [mangaIndex, setMangaIndex] = useState(0)
  const mangaSpread = mangaSpreadSize(settings.mangaSpread, viewportWidth)
  /** 双页时把页号吸到这一屏的第一张：翻到第 3 张也要从第 2 张开始配对，跨屏不串页。 */
  const mangaStart = mangaSpreadStart(Math.min(mangaIndex, Math.max(0, mangaImages.length - 1)), mangaSpread)
  /** `readLogicalPosition` 是长期闭包：当前屏经 ref 取，免得把 persist 的依赖搅乱。 */
  const mangaRef = useRef({ start: 0, pages: mangaPageList })
  mangaRef.current = { start: mangaStart, pages: mangaPageList }
  /** 换章后落在哪一屏：`last` = 往回翻跨章落到末屏，`first` = 从章首开始。 */
  const mangaTargetRef = useRef<'first' | 'last' | null>(null)
  /** 已经按存档恢复过的章地址：同一章正文刷新（重取）不再跳回第一张。 */
  const mangaRestoredRef = useRef('')
  // 预取下一屏：翻页时直接命中服务端 7 天缓存，不等网络。
  useEffect(() => {
    if (!isMangaMode) return
    const upcoming = mangaImages.slice(mangaStart + mangaSpread, mangaStart + mangaSpread * 2)
    for (const next of upcoming) {
      const image = new Image()
      image.decoding = 'async'
      image.src = readerImageSrc(next, chapter?.url, imageGeneration[next] ?? 0, currentBook.details.sourceId)
    }
  }, [isMangaMode, mangaStart, mangaSpread, mangaImages, chapter?.url, imageGeneration, currentBook.details.sourceId])

  // 笔记 / 划线的状态与增删改在 useReaderNotes 里；本组件只保留与渲染/导航相关的划线高亮与跳转。
  // （加载、重锚 effect 与 buildSelectionDraft / save / remove / openNote 等已搬进 hook）
  /** 每一段在**本章原文**里的起始字符偏移（段与段之间按一个换行算）。 */
  const paragraphStarts = useMemo(() => {
    if (!content) return [] as number[]
    const starts: number[] = []
    let running = 0
    for (const line of splitParagraphs(content)) { starts.push(running); running += line.length + 1 }
    return starts
  }, [content])
  /**
   * 校验值只回答"这一章的内容还是不是保存时那一份"。
   * 简繁模式也计入：切换字形后同一 charOffset 指向的字会变，宁可退回 scrollPosition。
   * 不把换算后的正文拼进来——词表是异步加载的，等它到位会把首屏恢复拖到第二帧。
   */
  const contentMeta = useMemo(() => {
    if (!content) return { checksum: '', identity: null as PositionIdentity | null }
    const lines = splitParagraphs(content)
    return { checksum: checksumText(`${settings.scriptMode}\n${lines.join('\n')}`), identity: identityOf(lines, settings.scriptMode) }
  }, [content, settings.scriptMode])
  const positionChecksum = contentMeta.checksum
  // persist / 首屏恢复都是长期闭包：经 ref 读当前章的段起点、校验值与双指纹，避免搅乱 persist 依赖。
  const logicalMetaRef = useRef({ starts: paragraphStarts, checksum: positionChecksum, identity: contentMeta.identity })
  logicalMetaRef.current = { starts: paragraphStarts, checksum: positionChecksum, identity: contentMeta.identity }

  // 笔记状态与增删改收进 hook；toggleBookmark 已抽到 useReaderBookmark（位置算法由本组件传入），
  // renderNoteHighlights/jumpToNote 仍留在渲染路径与导航原语旁，通过 notesApi 复用状态。
  const notesApi = useReaderNotes({
    currentBook, bookName, chapter, content, paragraphStarts, positionChecksum, chapterIndex,
    // 转换/净化开着时正文是转写后的文字，段内偏移与 paragraphStarts 不同空间（AUD-07）。
    offsetTrusted: settings.scriptMode === 'off',
  })

  /**
   * 划词浮层贴的是视口坐标：滚动/翻页/换章/改窗口后必须关（判据在
   * `interaction/markingMenuDismissal.ts`）。只在这里接线，不塞进 `useReaderNotes`——
   * 那层管笔记状态，不知道滚动容器和页码。
   */
  const noteDraftRef = useRef(notesApi.noteDraft)
  noteDraftRef.current = notesApi.noteDraft
  const dismissMarkingMenuRef = useRef(notesApi.dismissMarkingMenu)
  dismissMarkingMenuRef.current = notesApi.dismissMarkingMenu
  const dismissMarkingMenuIfStale = useCallback((reason: MarkingMenuDismissReason) => {
    const draft = noteDraftRef.current
    if (!draft) return
    if (!planMarkingMenuDismiss({
      open: true,
      draftChapterIndex: draft.chapterIndex,
      currentChapterIndex: chapterIndexRef.current,
      reason,
    })) return
    dismissMarkingMenuRef.current()
  }, [])
  useEffect(() => {
    const onScroll = () => dismissMarkingMenuIfStale('scroll')
    const onResize = () => dismissMarkingMenuIfStale('resize')
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [dismissMarkingMenuIfStale])
  // 换章/翻页只认「真的变了」：草稿重算或分页测量回写 pageIndex 不等于用户翻了页。
  const prevChapterIndexRef = useRef(chapterIndex)
  useEffect(() => {
    const previous = prevChapterIndexRef.current
    prevChapterIndexRef.current = chapterIndex
    if (previous !== chapterIndex) dismissMarkingMenuIfStale('chapter-change')
  }, [chapterIndex, dismissMarkingMenuIfStale])
  const prevPageIndexRef = useRef(pageIndex)
  useEffect(() => {
    const previous = prevPageIndexRef.current
    prevPageIndexRef.current = pageIndex
    if (previous !== pageIndex) dismissMarkingMenuIfStale('page-turn')
  }, [pageIndex, dismissMarkingMenuIfStale])
  useEffect(() => {
    if (overlayDrawer !== null) dismissMarkingMenuIfStale('drawer-open')
  }, [overlayDrawer, dismissMarkingMenuIfStale])

  /**
   * 窗口里现在挂着哪些章 —— 顺序必须和 DOM 里 `.reader-page-chapter` 的顺序一致，
   * 因为量出来的 `pageSpansRef` 是按 DOM 排的。前面接的章、锚点、后面续的章三段拼成一条。
   */
  const visibleFlowWindow = useMemo(() => normalizeEntryWindow(
    { head: flowHead, current: chapter, tail: flowTail },
    {
      entryOf: item => item.chapter,
      indexOf: item => item.index,
      keyOf: item => item.url,
    },
  ), [chapter, flowHead, flowTail])
  // 滚动推进、回接和翻页补偿都按 DOM 中的可见窗口取章。原始 head/tail 在换锚点
  // 的过渡帧里可能仍含重复或倒序项，直接按它算下标会把推进落到错误章节。
  flowHeadRef.current = visibleFlowWindow.head
  flowTailRef.current = visibleFlowWindow.tail
  const chapterContentUrl = loadedChapterUrl || chapter?.url || ''
  /**
   * 窗口里每一章各有一份位置口径。分页/滚动同时挂着 head + current + tail 时，
   * 段起点表必须按正文实际所属章节取；只留锚点章一份，邻章段号越界就会被算成 0。
   */
  const chapterPositionMeta = useMemo(() => {
    const metaOfContent = (text: string): ChapterPositionMeta => {
      if (!text) return { starts: [], checksum: '', identity: null }
      const lines = splitParagraphs(text)
      return {
        starts: buildParagraphStarts(lines),
        checksum: checksumText(`${settings.scriptMode}\n${lines.join('\n')}`),
        identity: identityOf(lines, settings.scriptMode),
      }
    }
    const map = new Map<string, ChapterPositionMeta>()
    for (const item of visibleFlowWindow.head) map.set(item.chapter.url, metaOfContent(item.content))
    for (const item of visibleFlowWindow.tail) map.set(item.chapter.url, metaOfContent(item.content))
    if (chapterContentUrl) {
      map.set(chapterContentUrl, {
        starts: paragraphStarts,
        checksum: positionChecksum,
        identity: contentMeta.identity,
      })
    }
    return map
  }, [visibleFlowWindow, chapterContentUrl, paragraphStarts, positionChecksum, contentMeta.identity, settings.scriptMode])
  const chapterPositionMetaRef = useRef(chapterPositionMeta)
  chapterPositionMetaRef.current = chapterPositionMeta
  /** section 上写着正文实际所属章节的 URL；缺失时退回锚点章旧口径。 */
  const metaForSection = useCallback((section: HTMLElement | null | undefined): ChapterPositionMeta => {
    const url = section?.dataset.chapterUrl
    return (url ? chapterPositionMetaRef.current.get(url) : undefined) ?? logicalMetaRef.current
  }, [])

  // 分页测量：DOM 排成几栏、每章占哪几页、页码落在哪，全在 hook 里；这里只消费结果。
  const {
    pageCount,
    pageFillers,
    columnWidth,
    stride,
    isDoubleColumn,
    measurePagination,
    pageSpansRef,
    measuredStartsRef,
    columnsPerPageRef,
    pageAlignedRef,
    pendingPageRef,
  } = usePaginationMeasurement({
    viewportRef,
    bodyRef,
    loading,
    content,
    columnMode: settings.columnMode,
    columnGap,
    setPageIndex,
    targetInitialPageRef,
    initialPagePositionRef,
    initialLogicalPositionRef,
    logicalMetaRef,
    chapterMetaRef: chapterPositionMetaRef,
    pageStartsRef,
    pageIndexRef,
  })
  /**
   * 漫画换章后的落点：往回翻跨章要落在**上一章末屏**（原来一律回到第一张，等于白翻）；
   * 正常进入这一章则按存档的字符偏移换回页号，读到哪里就从哪里继续。
   * 只在"这一章第一次挂上图片"时做一次 —— 同一章重取正文不动当前页。
   */
  useEffect(() => {
    if (!isMangaMode) {
      setMangaIndex(0)
      mangaRestoredRef.current = ''
      return
    }
    const url = chapter?.url ?? ''
    if (!isCurrentChapterLoaded || mangaRestoredRef.current === url || !mangaImages.length) return
    const pending = pendingNoteJumpRef.current
    if (pending && currentBook.chapters[pending.chapterIndex]?.url === url) {
      mangaRestoredRef.current = url
      return
    }
    mangaRestoredRef.current = url
    const target = mangaTargetRef.current
    mangaTargetRef.current = null
    if (target === 'last') { setMangaIndex(mangaImages.length - 1); return }
    if (target === 'first') { setMangaIndex(0); return }
    const saved = currentBook.progress
    if (saved && saved.chapterIndex === chapter?.index && saved.charOffset != null) {
      setMangaIndex(mangaIndexAtOffset(paragraphStarts, mangaPageList, saved.charOffset))
      return
    }
    setMangaIndex(0)
  }, [chapter?.url, chapter?.index, currentBook.chapters, currentBook.progress, isCurrentChapterLoaded, isMangaMode, mangaImages.length, mangaPageList, paragraphStarts])
  /** 本书正文检索弹窗（搜索本书 feature，只在已缓存章节正文里找）。 */
  const [bookSearchOpen, setBookSearchOpen] = useState(false)
  /** 段评浮层（只读详情层，第三阶段第一刀）。地址取当前章节，选中文字只是入口。 */
  const [reviewsOpen, setReviewsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  /** 刚跳过来的搜索命中：在正文里临时高亮几秒，过期自动清掉（见下面的 effect）。 */
  const [searchFlash, setSearchFlash] = useState<{ chapterIndex: number; offset: number; term: string } | null>(null)

  // 标记快捷条动作（划线 / 笔记 / 复制 / 发 AI / 关闭）与 openNote 已搬进 useReaderNotes；
  // 笔记/搜索命中跳转的导航原语收进 useReaderPositionJump（见下方 hook 调用）。
  // 下方 ReaderOverlays / ReaderChrome 接线改用 notesApi.*。

  // 划线高亮渲染搬进 ./noteHighlights（纯函数，收 notes + onOpenNote），不再闭包本组件状态。
  // 朗读管线只认"当前这一章已经到位"的正文，过渡期间给空数组，避免读进上一章剩下的段落。
  // 非文本章节（音频/视频/文件）：这一章的"正文"其实是一个媒体地址，不能当段落排出来。
  // 优先用服务端给的 `mediaUrl`；离线缓存没有它，但音频源的 `content` 本身就是那串地址，故兜底。
  const sourceType = currentBook.details.sourceType ?? 0
  const mediaSrc = useMemo(() => {
    if (!chapter) return null
    // 服务端嗅出来的地址优先认：社区书源里 `bookSourceType` 填错的一大把（写着 0 文本、正文却是 m3u8），
    // 只按声明类型放行的话，这些源永远排成一段文字。自己兜底嗅那条只在离线缓存没有 mediaUrl 时用。
    if (!mediaUrl && !isMediaType(sourceType)) return null
    // 优先用服务端给的 mediaUrl；离线缓存没有它，但音频源的 content 本身就是那串地址，故兜底。
    const raw = mediaUrl ? mediaUrl : (() => {
      const trimmed = content.trim()
      return /^https?:\/\/\S+$/.test(trimmed) ? trimmed : null
    })()
    if (!raw) return null
    // 外域地址走服务端媒体代理（注入 Referer + 转发 Range），本站内的原样返回。
    if (isSameSiteAsset(raw)) return raw
    return bookMedia.url(raw, chapter.url)
  }, [sourceType, mediaUrl, content, chapter?.url])
  // 过渡期间大标题跟着正文走（挂着上一章的标题），新章名只出现在「正在载入」那条里 ——
  // 标题是新的、正文是旧的，比两者都旧更容易让人以为串了章。
  const shownChapterTitle = isStaleContent ? (currentRef.current?.chapter.title || chapter?.title) : chapter?.title
  const windowChapters = useMemo(() => buildWindow({
    head: visibleFlowWindow.head.map(item => item.chapter),
    current: visibleFlowWindow.current,
    tail: visibleFlowWindow.tail.map(item => item.chapter),
  }), [visibleFlowWindow])
  const windowChaptersRef = useRef<Chapter[]>(windowChapters)
  windowChaptersRef.current = windowChapters
  /**
   * 页脚那一格要说的是**你眼前这一页属于哪一章**，不是"这一窗口锚在哪一章"。
   * 窗口里挂着两三章，用锚点名就会连着几页都写着上一章的名字 —— 用户截图里
   * 「第4章 生活」配着满屏的「第5章 片刻喘息」就是这一条（2026-10-03）。
   */
  const paginatedFooterTitle = (() => {
    const spans = pageSpansRef.current
    if (spans.length <= 1) return shownChapterTitle ?? ''
    return windowChapters[sectionAtPage(spans, pageIndex)]?.title ?? shownChapterTitle ?? ''
  })()
  const incomingChapterTitle = isStaleContent ? chapter?.title : ''
  // 章末那条「下一章」提示要写出真实章名，跳过卷分组头与没有地址的条目（与预载走同一套判据）。
  const nextChapterTitle = useMemo(() => {
    for (let j = chapterIndex + 1; j < currentBook.chapters.length; j++) {
      const c = currentBook.chapters[j]
      if (!c.isVolume && c.url) return c.title
    }
    return ''
  }, [chapterIndex, currentBook.chapters])

  /**
   * 从当前视口读一个逻辑位置。
   *
   * 只认**锚点章自己的 section**：滚动模式的 flowHead/flowTail 也带 `data-chapter-index`，
   * 全局查会把上一章/下一章的段号混进来。取"第一段相交"而不是"第一段完整可见"——
   * 页首常有一段只露下半截，跳过它会让下次恢复往前跳一段。
   *
   * 简繁打开时段内偏移不做：词表可能让同一段少/多几个 UTF-16 码元，段首仍然稳定，
   * 段内偏移反而不稳；这条只在默认"原文"模式追求行级精度。
   */
  const readLogicalPosition = useCallback((targetChapter: Chapter): LogicalPosition | null => {
    /*
      漫画模式没有 `[data-paragraph-index]`（一屏是图片，不是段落），DOM 量不出位置。
      但每一页都知道自己是正文里的第几段，于是页号可以换成一个稳定的字符偏移 ——
      与文本位置共用同一套进度模型，关掉再开就回到同一张。
    */
    if (isMangaMode) {
      const page = mangaRef.current.pages[mangaRef.current.start]
      if (!page) return null
      const meta = logicalMetaRef.current
      if (!meta.starts.length || !meta.checksum) return null
      return {
        charOffset: meta.starts[page.paragraph] ?? 0,
        paragraphAnchor: paragraphAnchor(page.paragraph),
        positionChecksum: meta.checksum,
      }
    }
    const scope = settings.pageMode === 'paginate'
      ? bodyRef.current
      : document.querySelector<HTMLElement>('.reading-content')
    const section = scope?.querySelector<HTMLElement>(`[data-chapter-index="${targetChapter.index}"]`)
    if (!section) return null
    const meta = metaForSection(section)
    if (!meta.starts.length || !meta.checksum) return null
    const els = Array.from(section.querySelectorAll<HTMLElement>('[data-paragraph-index]'))
    if (!els.length) return null
    const viewport = settings.pageMode === 'paginate'
      ? viewportRef.current?.getBoundingClientRect()
      : (() => {
          const metrics = readReaderScrollMetrics(readerMainRef.current)
          const root = metrics.root
          const bounds = root?.getBoundingClientRect()
          return {
            top: bounds?.top ?? metrics.rootTop,
            bottom: bounds?.bottom ?? metrics.rootTop + metrics.viewport,
            left: bounds?.left ?? 0,
            right: bounds?.right ?? window.innerWidth,
          }
        })()
    if (!viewport) return null
    const rects = els.map(el => {
      const r = el.getBoundingClientRect()
      return {
        index: Number(el.dataset.paragraphIndex ?? 0),
        rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
      }
    })
    const index = findFirstIntersectingParagraphIndex(rects, viewport)
    const target = els.find(el => Number(el.dataset.paragraphIndex ?? 0) === index) ?? els[0]
    const r = target.getBoundingClientRect()
    const within = settings.scriptMode === 'off'
      ? caretOffsetWithin(target, Math.max(r.left, viewport.left) + 2, Math.max(r.top, viewport.top) + 2) ?? 0
      : 0
    return {
      charOffset: (meta.starts[index] ?? 0) + within,
      paragraphAnchor: paragraphAnchor(index),
      positionChecksum: meta.checksum,
    }
  }, [settings.pageMode, settings.scriptMode, isMangaMode, metaForSection])

  // 书签动作（查重/拼 payload/写库/提示）收进 hook；位置算法仍由本组件读分页测量结果后传入。
  const { toggleBookmark } = useReaderBookmark({
    chapter: chapter ?? null,
    content,
    bookName,
    sourceId: currentBook.details.sourceId,
    bookUrl: currentBook.bookUrl,
    readLogicalPosition,
    notesApi,
  })

  /**
   * 读「当前视口第一段」的跨章位置。
   *
   * 分页一屏可能横跨窗口里的多章（head/current/tail），而 `readLogicalPosition` 只认锚点章自己的
   * section，页首落在上一章时会被算成 current 的 p0。翻页模式切换要的是「用户此刻看到的第一段」，
   * 所以这里按 DOM 顺序扫所有章节 section，取第一个与视口相交的段落。
   */
  const readViewportPosition = useCallback((): (LogicalPosition & { chapterIndex: number; chapterUrl?: string }) | null => {
    if (isMangaMode) {
      if (!isCurrentChapterLoaded || !chapter) return null
      const page = mangaRef.current.pages[mangaRef.current.start]
      if (!page) return null
      const meta = logicalMetaRef.current
      if (!meta.starts.length || !meta.checksum) return null
      return {
        chapterIndex,
        charOffset: meta.starts[page.paragraph] ?? 0,
        paragraphAnchor: paragraphAnchor(page.paragraph),
        positionChecksum: meta.checksum,
      }
    }
    const scope = settings.pageMode === 'paginate'
      ? bodyRef.current
      : document.querySelector<HTMLElement>('.reading-content')
    if (!scope) return null
    const viewport: { top: number; bottom: number; left: number; right: number } =
      settings.pageMode === 'paginate'
        ? (viewportRef.current?.getBoundingClientRect() ?? { top: 0, bottom: 0, left: 0, right: 0 })
        : (() => {
            const metrics = readReaderScrollMetrics(readerMainRef.current)
            const bounds = metrics.root?.getBoundingClientRect()
            return {
              top: bounds?.top ?? metrics.rootTop,
              bottom: bounds?.bottom ?? metrics.rootTop + metrics.viewport,
              left: bounds?.left ?? 0,
              right: bounds?.right ?? window.innerWidth,
            }
          })()
    const sections = Array.from(scope.querySelectorAll<HTMLElement>('section[data-chapter-index]'))
    const boxes: ParagraphBox[] = []
    for (const section of sections) {
      const chapterIndex = Number(section.dataset.chapterIndex ?? 0)
      for (const el of Array.from(section.querySelectorAll<HTMLElement>('[data-paragraph-index]'))) {
        const rect = el.getBoundingClientRect()
        boxes.push({
          chapterIndex,
          paragraphIndex: Number(el.dataset.paragraphIndex ?? 0),
          rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
        })
      }
    }
    const anchorBox = findViewportAnchor(boxes, viewport, settings.pageMode)
    if (!anchorBox) return null
    const section = sections.find(node => Number(node.dataset.chapterIndex ?? -1) === anchorBox.chapterIndex)
    if (!section) return null
    const meta = metaForSection(section)
    if (!meta.starts.length || !meta.checksum) return null
    const target = section.querySelector<HTMLElement>(
      `[data-paragraph-index="${anchorBox.paragraphIndex}"]`,
    )
    /*
      分页正文里一个段落可能从上一页的末栏继续到当前页。元素的整体矩形仍与当前页相交，
      但矩形左/上边界可能落在上一页；若把锚点记成这个段落的段首，改字号或宽度后就会
      落回上一页。取当前页内这段文字的可视起点，才能把页内字符位置一起保留下来。
    */
    const within = target && settings.pageMode === 'paginate' && settings.scriptMode === 'off'
      ? (() => {
          const rect = target.getBoundingClientRect()
          return caretOffsetWithin(
            target,
            Math.max(rect.left, viewport.left) + 2,
            Math.max(rect.top, viewport.top) + 2,
          ) ?? 0
        })()
      : 0
    return {
      chapterIndex: anchorBox.chapterIndex,
      chapterUrl: section.dataset.chapterUrl ?? '',
      charOffset: (meta.starts[anchorBox.paragraphIndex] ?? 0) + within,
      paragraphAnchor: paragraphAnchor(anchorBox.paragraphIndex),
      positionChecksum: meta.checksum,
    }
  }, [chapter, chapterIndex, isCurrentChapterLoaded, isMangaMode, settings.pageMode, settings.scriptMode, metaForSection])

  /**
   * 分页页首的字符位置必须在**这一页可见时**采样。
   *
   * `usePaginationMeasurement` 需要在一次排版里生成所有页的首段，但多栏正文的
   * 离屏页坐标落在视口之外，`caretRangeFromPoint` 对那里返回 null，只能退化成
   * 段落首字符；窗口一缩，旧页锚点就会提前几段。每次真实翻页后从可见页重采一次，
   * 覆盖该页的退化值。等过渡结束再采，避免读到还在移动的上一页。
   *
   * 不能一提交 pageIndex 就采：此时 track 还在旧页与新页之间，视口首段仍是上一页，
   * 会把刚翻到的新页覆盖成错误锚点。布局测量已经先给出目标页的近似首段；过渡结束后
   * 再用可见页校正。若过渡期间改窗口，近似值仍属于目标页，不会退到上一页。
   */
  useLayoutEffect(() => {
    if (settings.pageMode !== 'paginate' || loading || !content || isMangaMode) return
    const sample = () => {
      const position = readViewportPosition()
      if (!position) return
      pageStartsRef.current.set(pageIndexRef.current, {
        chapterIndex: position.chapterIndex,
        chapterUrl: position.chapterUrl,
        charOffset: position.charOffset,
      })
    }
    // 立即采样只会读到滑动中的上一页，必须等 280ms 翻页过渡结束。
    const timer = window.setTimeout(sample, 320)
    return () => window.clearTimeout(timer)
  }, [content, isMangaMode, loading, pageIndex, readViewportPosition, settings.pageMode])

  /**
   * 把逻辑位置滚回视口，返回**落点等级**而不是布尔：
   * `none` = DOM 里找不到这一章/这一段；`anchor` = 找到了、滚了，但目标盒没进视口
   * （隐藏盒 / 零高占位 / 滚到文档尽头被夹住）；`exact` = 目标盒落在容差带内。
   *
   * 只回布尔会把 `anchor` 当成成功 —— 上一级「假成功」一挡，下面的比例兜底就永远不可达。
   */
  const scrollToLogicalPosition = useCallback((position: LogicalPosition & { chapterIndex: number }): ScrollLanding => {
    const scope = document.querySelector<HTMLElement>('.reading-content')
    if (!scope) return 'none'
    // content-visibility:auto 下，目标段前面的折叠段只有 3em 估算高。直接按这个位置滚过去，
    // 目标进入视口后前面的段才真实排版，会把目标再推走（实测第 15 段偏约 1.9k px）。
    // 定位期间先展开真实布局，gradeOf 量过尺寸后再恢复优化；auto 记住的尺寸保证恢复后不跳。
    scope.classList.add('is-positioning')
    try {
      const section = scope.querySelector<HTMLElement>(`[data-chapter-index="${position.chapterIndex}"]`)
      if (!section) return 'none'
      const meta = metaForSection(section)
      const gradeOf = (el: HTMLElement, within = 0): ScrollLanding => {
        const rect = textOffsetRect(el, within) ?? el.getBoundingClientRect()
        const metrics = readReaderScrollMetrics(readerMainRef.current)
        return gradeScrollLanding(
          { top: readerViewportCoordinate(rect.top, readerMainRef.current), height: rect.height },
          metrics.viewport,
        )
      }
      // 段落标识优先：`charOffset` 只在内容校验对得上时才有意义，而段号是分页与滚动共用的坐标
      // （`paragraphStarts` 只由本章正文算出，两种模式同一份）。
      const anchored = /^p(\d+)$/.exec(position.paragraphAnchor ?? '')
      if (anchored) {
        const el = section.querySelector<HTMLElement>(`[data-paragraph-index="${anchored[1]}"]`)
        if (el) {
          const top = Math.max(0, readerContentTop(el, readerMainRef.current) - 8)
          lastScrollYRef.current = top
          scrollReaderTo(top, 'auto', readerMainRef.current)
          return gradeOf(el)
        }
      }
      const els = Array.from(section.querySelectorAll<HTMLElement>('[data-paragraph-index]'))
      if (!els.length) return 'none'
      const { index, within } = offsetToParagraph(meta.starts, position.charOffset)
      let target = els.find(el => Number(el.dataset.paragraphIndex ?? 0) === index)
      if (!target) {
        // 图片段没有 data-paragraph-index：退到它前面最近的一段文字；再不行就这一段的第一段。
        const before = els.filter(el => Number(el.dataset.paragraphIndex ?? 0) <= index)
        target = before[before.length - 1] ?? els[0]
      }
      const charRect = textOffsetRect(target, within)
      const top = Math.max(0, readerContentCoordinate(
        charRect?.top ?? target.getBoundingClientRect().top,
        readerMainRef.current,
      ) - 8)
      lastScrollYRef.current = top
      scrollReaderTo(top, 'auto', readerMainRef.current)
      return gradeOf(target, within)
    } finally {
      scope.classList.remove('is-positioning')
    }
  }, [metaForSection])

  /** 搜索高亮是临时的：6 秒后自己消失，不留在正文里（它不是笔记，不该被当成标记）。 */
  useEffect(() => {
    if (!searchFlash) return
    const handle = window.setTimeout(() => setSearchFlash(null), 6000)
    return () => window.clearTimeout(handle)
  }, [searchFlash])

  const readProgressSnapshot = useCallback(() => {
    const current = currentRef.current
    if (!chapter || !current) return null
    if (current.chapter.url !== chapter.url) return null
    /*
      加载中不落存档：这一段时间 DOM 里还是上一章/骨架，`pageIndex` 也已被重置成 0，
      量出来的位置是「中间态」。2026-12-04 的探针证据：离开第 3 页后重开，重开过程本身
      在 loading 里连存了几次（page=0、charOffset 672/1349），把第 3 页的准确位置覆盖掉，
      于是回来落在第 2 页。等加载完成、分页量完，effect 会再 schedule 一次稳定状态。
    */
    const judgement = shouldSuppressProgressWrite({
      restored: restoredRef.current,
      loading,
      chapterLoaded: loadedChapterUrl === current.chapter.url,
    })
    if (judgement.suppress) {
      if (!writeSkipLoggedRef.current) {
        writeSkipLoggedRef.current = true
        console.info(`reader-write-skip ${JSON.stringify({ reason: judgement.reason, chapterIndex: current.chapter.index })}`)
      }
      return null
    }
    const position = readLogicalPosition(current.chapter)
    // A-lite 的段首合成位置带 `charOffset=-1`：它是内存里的降级占位，绝不能进存档。
    const safePosition = position && Number.isSafeInteger(position.charOffset) && position.charOffset >= 0
      // 只在这一刻把内存里的旧校验值换成 v2：其它在内存里传递的位置
      //（切模式落点、书签）仍按 FNV 比较，P3 不改它们的判据。
      ? { ...position, positionChecksum: persistChecksum(logicalMetaRef.current) }
      : undefined
    return {
      chapterUrl: current.chapter.url,
      chapterIndex: current.chapter.index,
      scrollPosition: clampScrollPosition(current.position),
      position: safePosition,
    }
  }, [chapter, loading, loadedChapterUrl, readLogicalPosition])
  const { persist, schedule: scheduleProgress, state: progressSave } = useReaderProgress({
    sourceId: currentBook.details.sourceId,
    bookUrl: currentBook.bookUrl,
    readSnapshot: readProgressSnapshot,
    readEpoch: () => currentBook.progress?.positionEpoch,
    // 采纳服务端返回的规范进度（含按当前目录校正后的章引用与最新 epoch）；首次保存也回填，
    // 否则没有旧 progress 时 epoch 永远传不出去，后续保存无法带 If-Match。
    onSaved: saved => setCurrentBook(book => ({ ...book, progress: saved })),
  })

  // 切模式落点还原（记本页首段 / 离开分页时存落点 / 切到滚动后连帧重试 + 续挂）。
  // 整簇搬到 useReaderModeRestore，逻辑逐字未改；判据是 reader-progress-check 第 10 条。
  useReaderModeRestore({
    pageMode: settings.pageMode,
    pageIndex,
    loading,
    content,
    flowTail,
    pageStartsRef,
    pendingModePositionRef,
    initialLogicalPositionRef,
    logicalMetaRef,
    chapterMetaRef: chapterPositionMetaRef,
    readerMainRef,
    readViewportPosition,
    scrollToLogicalPosition,
    setTailTarget,
  })

  // 排版参数（字号 / 行距 / 边距 / 字体 / 分栏…）变化后的落点还原：渲染期记下「改之前」的
  // 视口首段，提交后按字符位置落回去。判据是 reader-progress-check 第 12/13 条。
  // 位置必须在下面那个分页测量 effect 之前声明 —— 测量先跑就没人读这个锚点了。
  useTypographyAnchor({
    pageMode: settings.pageMode,
    chapterIndex,
    loading,
    settings,
    readViewportPosition,
    scrollToLogicalPosition,
    initialLogicalPositionRef,
  })

  // 窗口**宽度**变化后的落点还原（滚动模式；分页由上面的测量按页首段落重落页）。
  // 锚点靠滚动停稳后持续采样提前持有 —— resize 回调里 DOM 已按新宽度排好，当场量只会量到漂走之后。
  // 判据是 reader-progress-check 第 14/15 条。
  useWindowResizeAnchor({
    pageMode: settings.pageMode,
    loading,
    isMangaMode,
    content,
    readerMainRef,
    readViewportPosition,
    scrollToLogicalPosition,
  })

  // 切章的 ref：ReaderTtsManager 里的 playTtsChunk 要跨章续播，而 changeChapter 又要 stopTts —— 环用 ref 打破
  const changeChapterRef = useRef<(rawIndex: number) => void>(() => undefined)
  /**
   * 朗读状态由**阅读器自己**持有（2026-11-06 修）。
   *
   * 原来这里是 `useTts()`：它要一个 `TtsContext.Provider`，而唯一的 Provider 在
   * `<ReaderTtsManager>` 里 —— 那是本组件的子节点。父组件读不到子组件提供的 Context，
   * 于是每开一本书都抛 `useTts 必须在 <ReaderTtsManager> 内部使用`，被 ErrorBoundary
   * 收成"阅读器崩了"（11-04 拆分 TTS 时引入，11-06 冒烟测试抓出）。
   *
   * 现在 hook 在这一层调用一次，Provider 由这一层往下发；`ReaderTtsManager` 退化成消费者。
   */
  const ttsCtx = useReaderTts({
    chapter,
    chapterIndex,
    chapterCount: currentBook.chapters.length,
    paragraphs,
    isCurrentChapterLoaded,
    convert,
    mediaSrc,
    content,
    viewportRef,
    settings,
    persist,
    preloadNextChapter,
    changeChapterRef,
  })
  const {
    ttsActive, setTtsActive, ttsPlayState, setTtsPlayState, currentChunkIndex, setCurrentChunkIndex,
    sleepTimer, setSleepTimer, showTtsSettings, setShowTtsSettings,
    offlineTtsConfirmOpen, setOfflineTtsConfirmOpen,
    ttsParagraphs, ttsData, currentChunk, activeParagraphIndex, activeSentenceText,
    getTtsEngine, stopAllEngines, stopTts, pauseTts, resumeTts, playTtsChunk, playTtsChunkRef,
    getInitialTtsChunkIndex, toggleTts, handlePrevChunk, handleNextChunk,
    handlePrevChapterTts, handleNextChapterTts, autoPlayNextChapterRef,
  } = ttsCtx

  /** 离线确认框里的「改用系统语音」：关框、切引擎、立刻从当前分片读起。 */
  const handleUseWebSpeech = useCallback(() => {
    setOfflineTtsConfirmOpen(false)
    onSettingsChange({ ...settings, ttsEngine: 'webSpeech' })
    setTtsActive(true)
    playTtsChunk(getInitialTtsChunkIndex())
  }, [getInitialTtsChunkIndex, onSettingsChange, playTtsChunk, setOfflineTtsConfirmOpen, setTtsActive, settings])

  // 「朗读引擎在使用中切换会重音，都启动」（用户 2026-09-30）。
  // 换引擎/音色/语速时旧引擎不会自己停：WebSpeech 的 utterance.onEnd 与 HttpAudio 的分片 onEnd
  // 都还在推进 currentChunkIndex，新引擎接着出声 → 两条声音叠在一起。这里在"正在播"的当口
  // 把两套引擎一起停掉，再用新设置重读当前分片（'replace' 分支内部会 resetSession 并清掉旧音色的预取队列）。
  // 暂停态刻意不动：resume 只续播现有音频，真正出声的是下一分片的 speak()，
  // 而 HttpAudioTtsEngine.speak 检测到 settings key 变了会自己 resetSession（ttsEngine.ts speak 开头）。

  const handleParagraphClick = useCallback((pIdx: number) => {
    // Only jump to paragraph if TTS is already active; don't auto-start reading on arbitrary clicks
    if (!ttsActive) return
    const targetChunk = ttsData.chunks.find(c => c.paragraphIndex === pIdx)
    if (targetChunk) {
      playTtsChunk(targetChunk.globalIndex)
    }
  }, [ttsData.chunks, ttsActive, playTtsChunk])

  /**
   * 一段正文怎么画（笔记高亮 > 搜索命中 > 朗读句 > 原样）已搬到
   * `components/ReaderParagraphContent.tsx`：它是纯函数，只吃外部传进来的值。
   * 这里只保留「从外壳取这些值」的那一层。
   */
  const renderParagraphContent = (rawLine: string, pIndex: number, ownerIndex = chapterIndex) =>
    renderParagraph({
      rawLine,
      pIndex,
      ownerIndex,
      chapterIndex,
      paragraphStarts,
      searchFlash,
      ttsActive,
      activeParagraphIndex,
      currentChunkText: currentChunk?.text ?? null,
      notes: notesApi.notes,
      openNote: notesApi.openNote,
    })
  /**
   * 图怎么画（失败出路 / 正文配图 / 漫画单图）已搬到 `components/ReaderImageBlocks.tsx`：
   * 三处共用同一套状态与同一条「重取这一张」的出路，逐字未改；这里只负责把值交出去。
   */
  const imageBlocks: ReaderImageBlockContext = {
    imageGeneration,
    failedImages,
    setFailedImages,
    refetchChapterImage,
    setLightboxSrc,
    pageMode: settings.pageMode,
    measurePagination,
  }

  /** 正文块渲染：`![图片](url)` 占位行还原成走代理的 `<img>`，其余仍是段落。 */
  const renderContentBlock = (line: string, index: number, owner?: Chapter) => {
    const image = contentImageUrl(line)
    if (image) {
      // 本地 EPUB 的插图本来就是站内地址，再过一道图片代理是错的（那一层只收 http(s)）
      // Referer 用**这一段属于哪一章**：续接进来的下一章的图，不能拿锚点章的地址当来源
      const referer = (owner ?? chapter)?.url
      return renderContentImage(
        imageBlocks,
        image,
        referer,
        index,
        currentBook.details.sourceId,
        currentBook.details.imageStyle?.toUpperCase() === 'FULL',
      )
    }
    return (
      <p
        key={index}
        data-paragraph-index={index}
        className={`reader-paragraph ${ttsActive && activeParagraphIndex === index ? 'tts-active-paragraph' : ''}`}
        onClick={() => handleParagraphClick(index)}
      >
        {renderParagraphContent(line, index, owner?.index ?? chapterIndex)}
      </p>
    )
  }

  /**
   * 漫画一屏：渲染当前这一屏（单页或双页），翻页交给 `goNextPage` / `goPrevPage`。
   * 页码角标让读者知道这一章还有几张、现在在第几张；单图本身在 `readerImageBlocks.tsx`。
   */
  const renderMangaContent = () => {
    const shown = mangaSpreadPages(mangaStart, mangaSpread, mangaImages.length, settings.mangaDirection)
    if (!shown.length) return null
    return (
      <div
        className={`manga-page${mangaSpread === 2 ? ' manga-page-spread' : ''}`}
        data-manga-index={mangaStart}
        data-manga-direction={settings.mangaDirection}
      >
        {shown.map(index => renderMangaPage(imageBlocks, index, mangaImages[index], chapter?.url))}
        <span className="manga-page-count">{mangaPageLabel(mangaStart, mangaSpread, mangaImages.length)}</span>
      </div>
    )
  }

  // 边界提示条（章末 / 首章）整簇收进 hook，逻辑未改（含 1.4s 自动消失与卸载清理）。
  const { boundaryMessage, showBoundaryNotice } = useBoundaryNotice()

  /**
   * @param keepContainer 翻页模式里"跨章的那一翻"用：不换容器 key，于是整棵子树不重挂、
   *   进场动画不重放。主动跳章（目录、`Home/End`、章末提示条）仍然要重挂 —— 那是另一回事。
   */
  const changeChapter = useCallback((rawIndex: number, targetPage: 'first' | 'last' | 'auto' = 'auto', keepContainer = false) => {
    if (rawIndex < 0 || rawIndex >= currentBook.chapters.length || rawIndex === chapterIndex) {
      if (rawIndex < 0 || rawIndex >= currentBook.chapters.length) {
        showBoundaryNotice(rawIndex < 0 ? '已是第一章' : '已是最后一章')
      }
      return
    }
    // 卷分组头（isVolume，无正文地址）不能当作章节打开：沿移动方向跳到最近的真实章节。
    // 跳过卷分组头的规则收在 core/session（`readableIndexTowards`），与 reducer 的 `turn` 共用一份，
    // 免得外壳和模型各写一遍「哪一章不能打开」。
    const nextIndex = readableIndexTowards(currentBook.chapters, chapterIndex, rawIndex)
    if (nextIndex < 0 || nextIndex >= currentBook.chapters.length || nextIndex === chapterIndex) {
      if (nextIndex < 0 || nextIndex >= currentBook.chapters.length) {
        showBoundaryNotice(nextIndex < 0 ? '已是第一章' : '已是最后一章')
      }
      return
    }
    persist()
    if (!autoPlayNextChapterRef.current) {
      stopTts()
    } else if (settings.ttsEngine === 'webSpeech') {
      stopAllEngines()
    }
    // 翻页模式的页码是**相对当前窗口**的，而这里马上要清掉续接窗口并重挂容器（下面两行），
    // 旧页码对新锚点没有任何含义。原来 'auto' 什么都不设，测量收尾那一轮只做夹取，
    // 于是从目录跳章、底部「上一章/下一章」、进度滑条、朗读的上一/下一章按钮都会**停在旧页码上**：
    // 在第 12 页点目录跳到一章只有三页的书，落点是第 3 页而不是第 1 页。
    targetInitialPageRef.current = targetPage === 'auto'
      ? (settings.pageMode === 'paginate' ? 'first' : null)
      : targetPage
    // 漫画同一条规矩：主动换章从章首开始，往回翻跨章落到上一章末屏（原来一律回到第一张）。
    if (isMangaMode) {
      const pending = pendingNoteJumpRef.current
      const pendingThisChapter = pending
        && currentBook.chapters[pending.chapterIndex]?.url === currentBook.chapters[nextIndex]?.url
      mangaTargetRef.current = pendingThisChapter ? null : targetPage === 'last' ? 'last' : 'first'
    }
    // 既不清 content 也不清 loadedChapterUrl：这两个值成对描述"屏幕上挂的是哪一章"。
    // 历史上这里两者都清，是为了杜绝切章瞬间朗读误读上一章旧正文（AGENTS.md 的跨章竞态守卫）——
    // 那个目的现在由 ttsParagraphs 承担（过渡期间给朗读管线空数组），视觉侧不必跟着挖空。
    // 清 content 的代价就是用户 2026-09-30 说的"章节之间过渡没有做好"：整页先白一闪。
    setLoading(true)
    goToChapter(nextIndex, 'change')
    setActiveDrawer(null)
    // 主动跳章与"顶上来"是两回事：这里要换容器 key（重挂 + 重放一次进场动画），
    // 并把续接推进的状态清干净，否则上一次跨章的补偿会被用错地方。
    flowAdvanceRef.current = false
    pendingKeepRef.current = null
    // 续接窗口跟着跳：留着旧位置后面那几章的话，这一帧会在新的锚点下面挂出毫不相干的章节。
    // 前面接的那些同理 —— 主动跳章就是"换地方重新看"，不保留窗口两侧。
    setFlowTail([])
    setFlowHead([])
    pendingPrependRef.current = null
    if (!keepContainer) setFlowKey(currentBook.chapters[nextIndex]?.url ?? `jump-${nextIndex}`)
  }, [chapterIndex, currentBook.chapters.length, isMangaMode, persist, settings.pageMode, settings.ttsEngine, showBoundaryNotice, stopTts, stopAllEngines])
  // 把最新那份 changeChapter 交给朗读 hook（它要用 ref 打破循环依赖）。
  changeChapterRef.current = changeChapter

  // 笔记/搜索命中跳转的导航原语收进 useReaderPositionJump（与渲染解耦，降低本组件体量）。
  const {
    jumpToNote,
    jumpToSearchHit,
    jumpReturn,
    rememberCurrentPosition,
    jumpToReturnPosition,
    dismissJumpReturn,
  } = useReaderPositionJump({
    bookUrl: currentBook.bookUrl,
    chapters: currentBook.chapters,
    chapterIndex,
    chapter: chapter ?? null,
    content,
    loading,
    setNotesPanel: notesApi.setNotesPanel,
    setActiveDrawer,
    setBookSearchOpen,
    setSearchFlash,
    changeChapter,
    pendingNoteJumpRef,
    pageMode: settings.pageMode,
    scrollToLogicalPosition,
    stride,
    pageCount,
    chunked,
    renderLimit,
    revealParagraph,
    bodyRef,
    logicalMetaRef,
    setPageIndex,
    readViewportPosition,
    isMangaMode,
    mangaPageList,
    setMangaIndex,
  })
  const jumpReturnChapterIndex = jumpReturn
    ? resolveJumpReturnChapter(jumpReturn, currentBook.chapters)
    : null
  const jumpReturnChapterTitle = jumpReturnChapterIndex === null
    ? ''
    : currentBook.chapters[jumpReturnChapterIndex]?.title ?? ''

  /**
   * legacy 顶栏的「上一章 / 下一章」：沿用旧底栏进度行那套动作（先落进度、再切章），
   * 判据只看 chapterIndex —— 首章禁用上一章、末章禁用下一章。
   * 默认 MD3 界面不再摆这两颗键（2026-11-02 去重），键盘 ←→ / 点按区 / 目录仍走 changeChapter。
   */
  const goPrevChapter = useCallback(() => {
    if (chapterIndex <= 0) return
    persist()
    changeChapter(chapterIndex - 1)
  }, [chapterIndex, changeChapter, persist])
  const goNextChapter = useCallback(() => {
    if (chapterIndex >= currentBook.chapters.length - 1) return
    persist()
    changeChapter(chapterIndex + 1)
  }, [chapterIndex, changeChapter, currentBook.chapters.length, persist])

  // 滚动模式的"滚到底再往下推一下就进下一章"。判据必须是"已经触底 + 继续向下滚"，
  // 只按位置阈值会在正常阅读途中翻章；1.2 秒冷却挡住一次惯性滚动连跳多章。
  // 监听挂在 window 上而不是正文元素上：版心两侧那段空白同样会滚轮，挂在正文里等于
  // "鼠标停在边缘滚就没反应"。
  const autoNextAtRef = useRef(0)
  useEffect(() => {
    if (settings.pageMode !== 'scroll') return
    const onWindowWheel = (event: WheelEvent) => {
      if (event.deltaY <= 0 || loading || !content) return
      if (chapterIndex >= currentBook.chapters.length - 1) return
      // 连续流里"下一章"本来就挂在下面，跨章由滚动回调顶窗口；这里再翻一次就是重复跳章
      if (flowTailRef.current.length > 0) return
      if (readReaderScrollMetrics(readerMainRef.current).remaining > 4) return
      const now = Date.now()
      if (now - autoNextAtRef.current < 1200) return
      autoNextAtRef.current = now
      changeChapter(chapterIndex + 1, 'first')
    }
    window.addEventListener('wheel', onWindowWheel, { passive: true })
    return () => window.removeEventListener('wheel', onWindowWheel)
  }, [changeChapter, chapterIndex, content, currentBook.chapters.length, loading, settings.pageMode])

  const toggleShelf = async () => {
    try {
      if (inShelf) {
        if (!confirm(`移出“${bookName}”将清除书架、阅读进度、笔记与书签和缓存封面，确定继续吗？`)) return
        const result = await removeBookFromShelfAndDevice(currentBook.details.sourceId, currentBook.bookUrl)
        setInShelf(false)
        if (result.offlineFailures.length > 0) {
          toast.warning(`《${bookName}》已移出书架，但浏览器离线正文未清理`)
        } else {
          toast.info(`《${bookName}》已移出书架`)
        }
        return
      }
      const fallbackCover = currentBook.details.coverUrl || currentBook.details.alternateSources?.find(s => s.coverUrl?.trim())?.coverUrl?.trim()
      await bookshelf.add({
        sourceId: currentBook.details.sourceId,
        bookUrl: currentBook.bookUrl,
        name: bookName,
        author: currentBook.details.author,
        tocUrl: currentBook.details.tocUrl,
        coverUrl: fallbackCover || undefined,
        alternateSources: currentBook.details.alternateSources,
      })
      setInShelf(true)
      toast.success(`《${bookName}》已加入书架`)
    } catch (error) {
      // 调用点是 void toggleShelf()：不接住就成 unhandled rejection，用户还以为加架成功了
      toast.error(error instanceof Error ? error.message : '书架操作失败')
    }
  }

  const handleSwitchSource = async (chosen: { result: SearchResult; chapters: Chapter[]; targetChapterIndex: number }) => {
    if (!chosen.chapters.length) {
      toast.error('这个书源没取到目录，换一个试试')
      return
    }
    const targetChapterIndex = chosen.targetChapterIndex
    if (!Number.isSafeInteger(targetChapterIndex) || targetChapterIndex < 0 || targetChapterIndex >= chosen.chapters.length) {
      toast.error('换源后的章节位置无效，请重新选择书源')
      return
    }
    const details = await book.details(chosen.result.sourceId, chosen.result.bookUrl)
    const fallbackCover = details.coverUrl?.trim() ||
      chosen.result.coverUrl?.trim() ||
      currentBook.details.coverUrl?.trim() ||
      currentBook.details.alternateSources?.find(s => s.coverUrl?.trim())?.coverUrl?.trim()

    const safeDetails: BookDetails = {
      ...details,
      name: cleanTitle(details.name?.trim() || currentBook.details.name || '未知书名') || currentBook.details.name,
      author: cleanAuthor(details.author?.trim() || currentBook.details.author) || currentBook.details.author,
      coverUrl: fallbackCover || undefined,
      intro: details.intro || currentBook.details.intro,
      alternateSources: currentBook.details.alternateSources,
    }

    const migration = await bookshelf.switchSource({
      oldSourceId: currentBook.details.sourceId,
      oldBookUrl: currentBook.bookUrl,
      book: {
        sourceId: safeDetails.sourceId,
        bookUrl: chosen.result.bookUrl,
        name: safeDetails.name,
        author: safeDetails.author,
        tocUrl: safeDetails.tocUrl,
        coverUrl: safeDetails.coverUrl,
      },
      alternateSources: currentBook.details.alternateSources,
      // 换源弹窗已经抓过目录，一并带上：服务端据此逐章匹配并迁移进度/笔记。
      newChapters: toTocHints(chosen.chapters),
    })
    // 迁移结果如实说出来：匹配率低或笔记位置待校准，是用户唯一的知情渠道。
    const migrationNote = describeSwitchMigration(migration.mapping, migration.notes)
    if (migrationNote) toast.success(`换源完成：${migrationNote}`)

    const newOpenBook: OpenBook = {
      details: safeDetails,
      bookUrl: chosen.result.bookUrl,
      chapters: chosen.chapters,
      progress: {
        sourceId: safeDetails.sourceId,
        bookUrl: chosen.result.bookUrl,
        chapterUrl: chosen.chapters[targetChapterIndex]?.url || '',
        chapterIndex: targetChapterIndex,
        scrollPosition: 0,
        updatedAt: Date.now(),
      },
    }

    setCurrentBook(newOpenBook)
    goToChapter(targetChapterIndex, 'source-switch')
    clearPreload()
    // 换源等于"这本书的正文全部重来"：旧书的续接章节挂在新 currentBook 下面会画出别的源的章节，
    // 而朗读管线此刻不会再出声（chunks 跟着新书清空），悬浮条却停在播放态。
    stopTts()
    flowAdvanceRef.current = false
    pendingKeepRef.current = null
    pendingPrependRef.current = null
    setFlowTail([])
    setFlowHead([])
    setFlowKey(chosen.chapters[targetChapterIndex]?.url ?? newOpenBook.bookUrl)
    sessionStorage.setItem('legado-open-book-v1', JSON.stringify({ book: newOpenBook, index: targetChapterIndex }))
  }

  /**
   * 正文读不出来时的出路（用户 2026-11-12：「书籍加载正文失败没有书源」）。
   *
   * 复用换源链路而不是另写一套：`handleSwitchSource` 已经处理了详情补全、进度映射、
   * 预载清空、朗读停播与 `sessionStorage` 回落 —— 那条路是打磨过的，重写一份只会漏掉其中几件。
   * 这里只多做一步：把候选书源的目录取回来，并按章名在**新目录**里找同样的位置
   * （`matchBestChapter` 与换源弹窗同一个口径，不自己发明一套匹配）。
   */
  const recovery = useMemo(
    () => resolveContentRecovery(
      {
        sourceId: currentBook.details.sourceId,
        bookUrl: currentBook.bookUrl,
        alternateSources: currentBook.details.alternateSources,
      },
      sources,
    ),
    [currentBook.details.sourceId, currentBook.bookUrl, currentBook.details.alternateSources, sources],
  )
  const recoveryLabel = contentRecoveryLabel(recovery)

  const handleRecover = useCallback(() => {
    // 没有可用备选（或书源表还没到）就交给换源弹窗：它自己会拉书源表，也认得已知备选。
    if (recovery.kind !== 'switch-alternate') { setShowSourceSwitch(true); return }
    const candidate = recovery.candidate
    void (async () => {
      try {
        const currentSourceName =
          sources.find(source => source.id === currentBook.details.sourceId)?.name || '当前书源'
        const proceed = await confirmSwitchImpact(
          currentBook.details.sourceId,
          currentBook.bookUrl,
          currentSourceName,
        )
        if (!proceed) return
        const details = await book.details(candidate.sourceId, candidate.bookUrl)
        const chapters = await book.chapters(details.sourceId, details.tocUrl)
        if (!chapters.length) { toast.error('这个书源没取到目录，换一个试试'); return }
        const matched = matchBestChapter(chapters, chapter?.title, chapterIndex)
        await handleSwitchSource({ result: candidate, chapters, targetChapterIndex: matched.index })
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '换源失败')
      }
    })()
  }, [recovery, chapter?.title, chapterIndex, handleSwitchSource])

  /**
   * 「等了很久还没出来」。
   *
   * 用户 2026-11-12：「当小说内容长时间没有加载出来的时候不能返回退出」——
   * 骨架屏一铺，阅读器的返回控件在自动隐藏的外壳里，人就真的走不掉了。
   * 计时只在**真的在等**时跑：`loading` 且屏上没有任何正文、也没有报错。
   * 换章时上一章的字还挂着（`stale`）不算卡住，不该弹这句。
   *
   * 8 秒是"正常人会开始怀疑"的量级：本地源通常 1–3 秒回来，8 秒还在等基本是源站的问题。
   */
  const [slowLoad, setSlowLoad] = useState(false)
  useEffect(() => {
    if (!loading || content || message) { setSlowLoad(false); return }
    const timer = window.setTimeout(() => setSlowLoad(true), 8000)
    return () => window.clearTimeout(timer)
  }, [loading, content, message])

  /**
   * 续接窗口：把锚点章之后的 1~2 章挂到下面（滚动与分页两种模式都要）。
   * 优先吃预载缓存 —— `preloadNextChapter` 在本章读到 70% 时就把下一章取回来了，
   * 所以正常情况下这一趟零请求。
   */
  useEffect(() => {
    if (!content) return
    // 非文本章节（音频/视频/文件）不续接下一章：它们是"一章一个媒体"，续接只会把地址当正文排出来。
    if (isMediaType(sourceType)) { setFlowTail([]); return }
    // 锚点还没换上这一章的正文时不许重排窗口：那会在"上一章的字还挂着"的那一两帧里
    // 把已经续接进来的那一章从 DOM 中摘走，画面凭空少一章 —— 正是要消灭的"跳"。
    // 宁可让那一章短暂地出现两次（重复的那份在视口下方，看不见），也不许它消失。
    if (!chapter || loadedChapterUrl !== chapter.url) return
    let cancelled = false
    void (async () => {
      const wanted: Chapter[] = []
      for (let i = chapterIndex + 1; i < currentBook.chapters.length && wanted.length < tailTarget; i += 1) {
        const candidate = currentBook.chapters[i]
        if (!candidate || candidate.isVolume || !candidate.url) continue
        wanted.push(candidate)
      }
    const filled: { chapter: Chapter; content: string }[] = []
      for (const candidate of wanted) {
        // 统一走 fetchContent：缓存命中 / 在飞复用 / 写缓存都在那一处，
        // 不再和 preload 对同一 URL 各发一次（D1）。
        const result = await fetchContent(candidate.url)
        if (!result || cancelled) break
        // 预载的下一章若含图（漫画常见），趁现在把它的图也预热，翻过去时直接命中缓存。
        warmContentImages(result.content, candidate.url, currentBook.details.sourceId)
        filled.push({ chapter: candidate, content: result.content })
      }
      if (!cancelled) setFlowTail(filled)
    })()
    return () => { cancelled = true }
  }, [settings.pageMode, chapterIndex, chapter?.url, content, currentBook.bookUrl, currentBook.chapters, currentBook.details.sourceId, fetchContent, tailTarget])

  // Scroll mode layout effect to restore position or jump to start/end
  useLayoutEffect(() => {
    if (settings.pageMode !== 'scroll' || loading || !content) return
    // 续接推进：摘掉了顶部那几章，滚动位置要按"新锚点现在量出来的偏移"校正回去。
    // 放在这个 layout effect 里是因为它在浏览器绘制之前 —— 校正必须和摘除同一帧完成，
    // 否则用户看到的就是画面往上跳一截（那正是要消灭的症状，只是换了个触发点）。
    if (pendingKeepRef.current !== null) {
      const keep = pendingKeepRef.current
      pendingKeepRef.current = null
      const first = document.querySelector<HTMLElement>('.reading-content .reader-flow-chapter')
      if (first) {
        const metrics = readReaderScrollMetrics(readerMainRef.current)
        const next = holdScroll(metrics.top, readerViewportOffset(first, readerMainRef.current), keep)
        lastScrollYRef.current = next
        scrollReaderTo(next, 'auto', readerMainRef.current)
      }
      return
    }
    const targetMode = targetInitialPageRef.current
    const initialPos = initialPagePositionRef.current
    // A-lite 的段落降级只给段号、不给字符偏移（存的是旧口径的偏移，不可信）：
    // 消费端拿到段号后，用**当前排版的** paragraphStarts 把段号解析成字符位置，
    // 再沿用既有的「按字符位置落段」逻辑。这样滚动/分页两条路径的守卫与吸附都不变。
    const rawLogical = initialLogicalPositionRef.current
    const anchorMatch = rawLogical && rawLogical.charOffset < 0 ? /^p(\d+)$/.exec(rawLogical.paragraphAnchor) : null
    const anchorIndex = anchorMatch ? Number(anchorMatch[1]) : Number.NaN
    const initialLogical = rawLogical && Number.isInteger(anchorIndex) && logicalMetaRef.current.starts[anchorIndex] != null
      ? { ...rawLogical, charOffset: logicalMetaRef.current.starts[anchorIndex] }
      : rawLogical
    const pendingMode = pendingModePositionRef.current
    /*
      续接章挂上后本 effect 会再跑一次。首屏恢复的 ref 已经消费完时若继续落进
      “没有位置”分支并记录 none，会把刚才真实的 exact 观测覆盖掉；同时也会让后续
      flowTail 更新反复执行没有工作的恢复。只有确实还有待消费的落点才继续。
    */
    if (!targetMode && initialPos === null && !rawLogical && !pendingMode && !pendingProportionRestoreRef.current) return
    /*
      分块章节的首屏恢复：目标段还在后面没挂出来时，先补块再交给 pending 的 effect 精确滚 ——
      直接按 fraction 兜底会落到估出来的高度上，差得远。
    */
    if (initialLogical && chunked && positionMatches(initialLogical, contentMeta.identity, positionChecksum) && logicalMetaRef.current.starts.length) {
      const { index } = offsetToParagraph(logicalMetaRef.current.starts, initialLogical.charOffset)
      if (index >= renderLimit) {
        initialLogicalPositionRef.current = null
        initialPagePositionRef.current = null
        pendingNoteJumpRef.current = initialLogical
        revealParagraph(index)
        return
      }
    }
    targetInitialPageRef.current = null
    initialPagePositionRef.current = null
    initialLogicalPositionRef.current = null

    const restoreChapterIndex = currentRef.current?.chapter.index ?? chapterIndex
    const pendingProportion = pendingProportionRestoreRef.current
    if (pendingProportion && pendingProportion.chapterIndex !== restoreChapterIndex) {
      pendingProportionRestoreRef.current = null
    }
    if (!targetMode && initialPos !== null && !pendingProportionRestoreRef.current) {
      pendingProportionRestoreRef.current = {
        ratio: Math.min(1, Math.max(0, initialPos)),
        chapterIndex: restoreChapterIndex,
        lastMax: -1,
        lastTop: 0,
        startedAt: performance.now(),
      }
    }

    // 从分页切过来时，「切模式落点」优先于进度存档：存档被 1.2s 节流落在上一页，
    // 用它会把滚动位置拉回页首的前一段。
    // 「恢复完成」不等于「最后一笔位置定了」：这一拍之后还有一次 120ms 的校正。
    // 真实用户输入要能立刻作废它 —— 用户滚轮/触摸/按键/翻页之后，旧恢复不许再把位置拽回去。
    // 布局重排也会改 scrollY，但不派发这些事件，所以不会误取消正当的校正。
    let correctionTimer: number | null = null
    let proportionTimer: number | null = null
    const dropCorrection = () => {
      if (correctionTimer !== null) {
        window.clearTimeout(correctionTimer)
        correctionTimer = null
      }
      if (proportionTimer !== null) {
        window.clearTimeout(proportionTimer)
        proportionTimer = null
      }
    }
    const cancelRestore = () => {
      dropCorrection()
      pendingProportionRestoreRef.current = null
    }
    window.addEventListener('wheel', cancelRestore, { passive: true })
    window.addEventListener('touchstart', cancelRestore, { passive: true })
    window.addEventListener('pointerdown', cancelRestore, { passive: true })
    window.addEventListener('keydown', cancelRestore)
    const scrollToTarget = () => {
      const startedAt = performance.now()
      let last: ScrollLanding = 'none'
      const report = (grade: ScrollLanding | 'proportion') => {
        // S5 观测：`reader-progress-check` 靠这一行断言「真到位 / 假成功 / 兜底」。
        // 用单个字符串参数（前缀 + JSON）：对象的 console 文本在各 Chromium 版本里不稳定，探针没法解析。
        console.info('reader-restore ' + JSON.stringify({
          grade,
          chapterIndex: currentRef.current?.chapter.index ?? null,
          top: Math.round(readReaderScrollMetrics(readerMainRef.current).top),
          ms: Math.round(performance.now() - startedAt),
        }))
      }
      const land = (position: LogicalPosition & { chapterIndex: number }): ScrollLanding => {
        const grade = scrollToLogicalPosition(position)
        last = grade
        if (grade === 'exact' && correctionTimer === null) {
          // 首屏恢复发生在正文/字体/章节标题还没全部落版的那一帧：量到的段顶会偏，
          // 等一拍再按同一逻辑位置校正一次（只补一次，不跟踪用户后续滚动）。
          // 立即调用与 rAF 补刀都会走到这里，所以用 timer 本身去重，别登记两个校正。
          correctionTimer = window.setTimeout(() => {
            correctionTimer = null
            scrollToLogicalPosition(position)
          }, 120)
        }
        return grade
      }
      // 从分页切过来时，「切模式落点」优先于进度存档：存档被 1.2s 节流落在上一页，用它会把滚动位置拉回页首的前一段。
      // 两级都要求 `exact` 才收工：`anchor`（滚了但目标段不在视口）算假成功，必须继续往下回退，
      // 否则「节点存在」会挡掉比例兜底 —— 审计 AUD-05 / F14。
      if (!targetMode && pendingMode && land(pendingMode) === 'exact') {
        pendingModePositionRef.current = null
        pendingProportionRestoreRef.current = null
        report('exact')
        return
      }
      if (!targetMode && initialLogical && positionMatches(initialLogical, contentMeta.identity, positionChecksum)
        && land(initialLogical) === 'exact') {
        pendingProportionRestoreRef.current = null
        report('exact')
        return
      }
      const metrics = readReaderScrollMetrics(readerMainRef.current)
      const maxScroll = metrics.max
      const proportion = pendingProportionRestoreRef.current
      let targetScroll = 0
      if (targetMode === 'last') {
        targetScroll = maxScroll
      } else if (targetMode === 'first') {
        targetScroll = 0
      } else if (proportion) {
        /*
          scrollPosition 的分母一直是「锚点章自己的可滚高度」，不是整条续接窗口。
          把下一章也算进去会让同一存档随着预载进度越读越靠后。
        */
        const anchor = document.querySelector<HTMLElement>(
          `.reading-content .reader-flow-chapter[data-chapter-index="${proportion.chapterIndex}"]`,
        )
        const anchorTop = anchor ? Math.max(0, readerContentTop(anchor, readerMainRef.current)) : 0
        const chapterMax = anchor
          ? Math.max(0, anchor.offsetHeight - metrics.viewport)
          : maxScroll
        targetScroll = Math.min(maxScroll, Math.max(0, anchorTop + Math.round(chapterMax * proportion.ratio)))
      } else {
        report(last)
        return
      }
      lastScrollYRef.current = targetScroll
      scrollReaderTo(targetScroll, 'auto', readerMainRef.current)
      if (proportion) {
        const anchor = document.querySelector<HTMLElement>(
          `.reading-content .reader-flow-chapter[data-chapter-index="${proportion.chapterIndex}"]`,
        )
        proportion.lastMax = anchor ? Math.max(0, anchor.offsetHeight - metrics.viewport) : maxScroll
        proportion.lastTop = anchor ? Math.max(0, readerContentTop(anchor, readerMainRef.current)) : 0
        if (proportionTimer !== null) window.clearTimeout(proportionTimer)
        // 续载通常在同一两拍内完成；给最后的容量变化留出稳定窗口，再解除跟踪。
        proportionTimer = window.setTimeout(() => {
          proportionTimer = null
          const current = pendingProportionRestoreRef.current
          const anchor = current && document.querySelector<HTMLElement>(
            `.reading-content .reader-flow-chapter[data-chapter-index="${current.chapterIndex}"]`,
          )
          const currentMax = current && anchor
            ? Math.max(0, anchor.offsetHeight - readReaderScrollMetrics(readerMainRef.current).viewport)
            : -1
          const currentTop = current && anchor
            ? Math.max(0, readerContentTop(anchor, readerMainRef.current))
            : -1
          if (current && Math.abs(currentMax - current.lastMax) <= 1
            && Math.abs(currentTop - current.lastTop) <= 1) {
            pendingProportionRestoreRef.current = null
          }
        }, 1200)
      }
      report('proportion')
    }

    scrollToTarget()
    const rafId = window.requestAnimationFrame(scrollToTarget)
    return () => {
      window.cancelAnimationFrame(rafId)
      // 卸载/换章/重排时待执行的校正必须一起撤掉：120ms 后它还会去动滚动位置。
      dropCorrection()
      window.removeEventListener('wheel', cancelRestore)
      window.removeEventListener('touchstart', cancelRestore)
      window.removeEventListener('pointerdown', cancelRestore)
      window.removeEventListener('keydown', cancelRestore)
    }
  }, [content, chapterIndex, flowTail, loading, positionChecksum, scrollToLogicalPosition, settings.pageMode])

  /**
   * 分页模式的跨章也是"顶窗口"（用户 2026-10-02：「竖版做好了，横板还是跳转」）。
   * 翻进已经挂在下面的那一章时不换章、不重挂子树、不把页码归零：
   * 摘掉最前面那一章，页码减去它的页数 —— 与滚动模式同一套动作，只是单位从像素换成页。
   */
  useLayoutEffect(() => {
    if (settings.pageMode !== 'paginate' || pendingPageRef.current !== null) return
    // 只在几何真的对齐时才挪窗口。垫栏是"量完再渲染"的，首屏那一轮可能还没落进 DOM：
    // 这时下一章的起始栏是奇数（正好挂在上一页的右半格），挪一下会把页码归零到
    // 同一栏上 —— 用户看到的就是"同一栏读两遍"。不挪反而没事：继续往前翻是连续的。
    // 下一轮重量会把垫栏补上，之后再挪就是无缝的。
    if (!pageAlignedRef.current) return
    const shift = pageWindowShift(pageSpansRef.current, pageIndex)
    if (!shift) return
    // 窗口现在是「前面接的章 + 锚点 + 后面续的章」，所以要按整条窗口找第 lead 节是哪一章，
    // 不能再假设 sections[0] 就是锚点（往前翻过之后它是某个 head）。
    const target = windowChaptersRef.current[shift.lead]
    if (!target) return
    const targetIndex = currentBook.chapters.findIndex(item => item.url === target.url)
    if (targetIndex <= chapterIndexRef.current) return
    pendingPageRef.current = shift.pageIndex
    goToChapter(targetIndex, 'flow-advance')
    // 新锚点之前的章不再属于这个窗口：往回翻接在窗口前面的 flowHead 必须一起摘掉。
    // 留着它们，`shift.pageIndex` 是按"新锚点从第 0 页开始"算的，页码会指到这些旧章上 ——
    // 画面跳回已经读过的章，垫栏空白也会被当成一页翻出来。尾章由续接 effect 按新锚点重算。
    if (flowHeadRef.current.length > 0) setFlowHead([])
  }, [pageIndex, settings.pageMode, currentBook.chapters])

  useLayoutEffect(() => {
    if (settings.pageMode !== 'paginate') return
    if (loading || !content) return
    measurePagination()
    const viewport = viewportRef.current
    if (!viewport) return
    // 只观察 viewport 是不够的：续接窗口挂上/摘掉章节时窗口宽度会变，而视口尺寸没变，
    // ResizeObserver 一次都不会回调 —— 于是 pageCount 停在"只有锚点那一章"的页数上，
    // 多出来的那些列被 overflow:hidden 裁掉，用户永远翻不进去（横版"还是跳转"就是这么来的）。
    const observer = new ResizeObserver(() => measurePagination())
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [
    settings.pageMode,
    content,
    loading,
    // 往前接一章之后必须重量一次。分栏容器的高度不变、宽度才变，而 ResizeObserver 观察的是
    // 元素盒子 —— 内容变宽而盒子没变时它一次都不回调（AGENTS §5「分页/测量」那条同一个病），
    // 只挂 flowTail 的话新接进来的那一章永远算不进页数，页码就不会后移。
    flowHead,
    flowTail,
    // 垫栏本身要再量一次：首屏只挂上锚点那一章时"章末那一栏"还没有地方渲染，
    // 等下一张预览挂上来才补得上 —— 不重量的话第一次跨章那一下仍会重复一栏。
    pageFillers,
    settings.fontSize,
    settings.lineHeight,
    settings.letterSpacing,
    settings.paragraphSpacing,
    settings.textIndent,
    settings.contentPadding,
    settings.maxWidth,
    settings.columnMode,
    settings.font,
    // 自定义字体与内置字体一样改字宽/行高：2026-12-08 之前它不在依赖里，换字体不重量，
    // 页数过期、排版锚点也没人消费（useTypographyAnchor 的签名里已经含它）。
    settings.customFont,
    // 首次测量可能先发现 columnWidth 还是初始值。hook 更新栏宽后返回；这次依赖变化
    // 负责在新宽度真正写入 DOM 后再测一遍，并消费拖窗锚点。
    columnWidth,
    measurePagination,
  ])

  /**
   * 往前接进来的那一章挂上之后，把页码落到**上一章的最后一页**。
   *
   * 落点按**量得的起始栏**算：接章前窗口的第 0 节（无论它当时是锚点还是之前的头章）
   * 接完后排第 1 节，它第一页的前一页就是接进来那一章的最后一页（`prependLandingPage`）。
   * 这就是「往回翻一页」，与前进对称：前进从本章末页进下一章首页。
   *
   * 原来按"接进来的那章占几页"（`pageSpans` 的算术推算）补，实测（双栏、探针书）
   * 页码补了、眼前那栏字却滑到几段之外（paginate-flow-check ④「接之前第 2 段落 vs
   * 之后第 5 段落」）—— 算术与 DOM 在垫栏/强制分栏上有一处出入，这里就错半页；
   * 量出来的不会错。
   *
   * **必须等垫栏真的落进 DOM**：接章首帧用的还是旧窗口的 `pageFillers` 数组，
   * 新接进来那一章的垫栏要等这一轮 `measurePagination` 写回状态后才渲染。
   * 对齐之前补页码会差半页；更要紧的是，若只补一次就放弃，页码会停在 0 ——
   * 那正好是接进来那章的**第一页**，也就是「往回翻落到上一章开头」。
   * 所以 `pageFillers` 也在依赖里：垫栏落地后这里会再跑一次。
   */
  const settlePrependedPage = useCallback(() => {
    const url = pendingPrependRef.current
    if (!url || settings.pageMode !== 'paginate' || loading || !content) return
    // 这一章还没成为窗口最上面那一节（React 还没提交，或提交到一半）：等它成为再说
    if (windowChaptersRef.current[0]?.url !== url) return
    const sections = windowChaptersRef.current.length
    const starts = measuredStartsRef.current
    if (starts.length !== sections || sections < 2) return
    if (!pageAlignedRef.current) return
    pendingPrependRef.current = null
    setPageIndex(prependLandingPage(starts[1], columnsPerPageRef.current))
  }, [content, loading, settings.pageMode])

  useLayoutEffect(() => {
    if (!pendingPrependRef.current) return
    measurePagination()
    settlePrependedPage()
  }, [content, loading, measurePagination, pageFillers, settings.pageMode, settlePrependedPage, windowChapters])

  const goNextPage = useCallback((options?: { instant?: boolean }) => {
    // 漫画：章内按屏翻（双页一屏两张），翻到末屏再进下一章（与文本分页同一套入口）。
    if (isMangaMode) {
      const next = mangaNextStart(mangaIndex, mangaSpread, mangaImages.length)
      if (next === null) changeChapter(chapterIndex + 1, 'first')
      else setMangaIndex(next)
      return
    }
    const plan = planNextPage(pageIndex, pageCount)
    if (plan.kind === 'step') {
      // 覆盖档要先把"新页"演出来，动画收尾才真翻页；其余档当场翻。
      // 连续自动翻页自己已经把新页滑到位了，提交时必须跳过覆盖动画。
      if (pageAnim === 'cover' && !options?.instant) setCoverTurn({ to: plan.page, direction: 1 })
      else setPageIndex(plan.page)
      return
    }
    // 已到本章最后一页：翻页模式下这是"下一页"而不是"跳一章"（不换容器 key，不重挂）
    changeChapter(chapterIndex + 1, 'first', settings.pageMode === 'paginate')
  }, [chapterIndex, changeChapter, isMangaMode, mangaImages.length, mangaIndex, mangaSpread, pageCount, pageIndex, pageAnim, settings.pageMode])

  /**
   * 往回翻到窗口开头时，把**上一章接到窗口最前面**。
   *
   * 不做"换锚点 + 跳到最后一页"那一套：那要等尾章挂上来、垫栏补完才知道总页数，
   * 而它是在旧窗口的页数上算的，实测就会落到上一章的中间（这正是用户问的"往回怎么办"）。
   * 接进来之后眼前这一页一个字都不动，只是页码整体涨了那一章的页数 —— 与前进完全对称。
   * 返回 false 表示前面真的没有章了（调用方去说"已是第一章"）。
   */
  const prependPreviousChapter = useCallback(async () => {
    // 非文本章节（音频/视频/文件）不往回接章：同续接，媒体地址不能当正文。
    if (isMediaType(currentBook.details.sourceType ?? 0)) return false
    const oldest = flowHeadRef.current[0]?.chapter ?? chapter
    const oldestIndex = oldest ? currentBook.chapters.findIndex(item => item.url === oldest.url) : -1
    let target = oldestIndex - 1
    while (target >= 0 && (currentBook.chapters[target]?.isVolume || !currentBook.chapters[target]?.url)) target -= 1
    if (oldestIndex < 1 || target < 0) return false
    const candidate = currentBook.chapters[target]
    // 同续接窗口，统一走 fetchContent（缓存 / 在飞去重 / 写缓存单点化）。
    const requestedIdentity = { sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl }
    const result = await fetchContent(candidate.url)
    if (!result) return false
    // await 期间换书/换源：迟到的回包不许把旧书的上一章接进新书的续接窗口。
    if (!isSameBookIdentity(requestedIdentity, currentBookIdentityRef.current)) return false
    const text = result.content
    pendingPrependRef.current = candidate.url
    setFlowHead(prev => (prev.some(item => item.chapter.url === candidate.url) ? prev : [{ chapter: candidate, content: text ?? '' }, ...prev]))
    return true
  }, [chapter, currentBook.bookUrl, currentBook.chapters, currentBook.details.sourceId, currentBookIdentityRef, fetchContent])

  const goPrevPage = useCallback(() => {
    // 漫画：章内退一屏，退到第一屏再回上一章的末屏。
    if (isMangaMode) {
      const prev = mangaPrevStart(mangaIndex, mangaSpread)
      if (prev === null) changeChapter(chapterIndex - 1, 'last')
      else setMangaIndex(prev)
      return
    }
    const plan = planPrevPage(pageIndex)
    if (plan.kind === 'step') {
      if (pageAnim === 'cover') setCoverTurn({ to: plan.page, direction: -1 })
      else setPageIndex(plan.page)
      return
    }
    // 窗口开头：往前接一章，而不是跳去"上一章的最后一页"。接的过程中不重复触发。
    if (pendingPrependRef.current !== null) {
      // 那一章其实已经挂上来了、只是页码还没补上（标记卡在量之前）：主动再量一次，
      // 不然一次错过就把"往回翻"永久锁死在这里。
      if (flowHeadRef.current[0]?.chapter.url === pendingPrependRef.current) measurePagination()
      return
    }
    void prependPreviousChapter().then(ok => {
      // 成了就不清这个标记：它要活到量出页数那一刻（由 measurePagination 消费）。
      // 没成就清掉，否则一次失败会永久卡住往回翻。
      if (!ok) {
        pendingPrependRef.current = null
        showBoundaryNotice('已是第一章')
      }
    })
  }, [chapterIndex, changeChapter, isMangaMode, mangaIndex, mangaSpread, pageIndex, pageAnim, prependPreviousChapter, showBoundaryNotice])

  // 自动翻页：与手动翻页共用同一个入口；菜单/划词/朗读/后台时静默暂停（契约见 `content/autoTurn.ts`）。
  const { continuous: continuousAutoTurn } = useReaderAutoTurn({
    seconds: settings.autoPageTurnSeconds,
    mode: settings.autoTurnMode,
    pageMode: settings.pageMode,
    isMangaMode,
    drawerOpen: overlayDrawer !== null,
    editing: tapZoneEditing,
    loading,
    ttsActive,
    chapterIndex,
    pageIndex,
    stride,
    atEnd: settings.pageMode === 'paginate'
      && chapterIndex >= currentBook.chapters.length - 1
      && pageIndex >= pageCount - 1,
    trackRef: autoTrackRef,
    progressRef: autoProgressRef,
    changeChapter,
    goNextPage,
  })

  // Sync scroll / page progress
  useEffect(() => {
    if (settings.pageMode !== 'scroll') return
    let rafId: number | null = null
    const onScroll = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        const current = currentRef.current
        if (!current) return
        const metrics = readReaderScrollMetrics(readerMainRef.current)
        const currentY = metrics.top
        const scrollDelta = currentY - lastScrollYRef.current
        if (currentY > 72 && scrollDelta > 12) {
          setToolbarsVisible(false)
        } else if (scrollDelta < -8) {
          setToolbarsVisible(true)
        }
        lastScrollYRef.current = currentY
        const scrollHeight = metrics.height
        const clientHeight = metrics.viewport
        if (settings.pageMode === 'scroll') {
          // 进度仍然按"这一章读了多少"算（契约不变，分母从整篇换成锚点那一节），
          // 顺便判断该不该把窗口往前顶一格 —— 顶格是摘掉顶部那些章 + 补偿滚动，不是 scrollTo。
          const nodes = [...document.querySelectorAll<HTMLElement>('.reading-content .reader-flow-chapter')]
          if (nodes.length > 0) {
            const boxes = nodes.map(node => ({ top: readerContentTop(node, readerMainRef.current), height: node.offsetHeight }))
            current.position = clampScrollPosition(sectionProgress(boxes[0], currentY, clientHeight))
            // 一帧之内可能跨过多章（拖滚动条、程序化跳转），所以是一次顶过去若干节而不是逐节数。
            const advance = nodes.length > 1 ? flowAdvance(boxes, currentY) : null
            const target = advance ? flowTailRef.current[advance.lead - 1] : undefined
            if (advance && target) {
              const targetIndex = currentBook.chapters.findIndex(item => item.url === target.chapter.url)
              if (targetIndex > chapterIndexRef.current) {
                pendingKeepRef.current = advance.keepTop
                flowAdvanceRef.current = true
                persist()
                goToChapter(targetIndex, 'flow-advance')
              }
            }
          } else {
            current.position = scrollPosition(currentY, scrollHeight, clientHeight)
          }
        } else {
          current.position = scrollPosition(currentY, scrollHeight, clientHeight)
        }
        reportProgress({ chapterIndex: chapterIndexRef.current, total: currentBook.chapters.length, fraction: current.position })
        if (current.position >= 0.7) {
          preloadNextChapter(current.chapter.index)
        } else if (current.position <= 0.3) {
          preloadPrevChapter(current.chapter.index)
        }
        scheduleProgress()
      })
    }
    const unsubscribe = onReaderScroll(onScroll, readerMainRef.current)
    return () => {
      unsubscribe()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [persist, scheduleProgress, preloadNextChapter, preloadPrevChapter, settings.pageMode, currentBook.chapters])

  useEffect(() => {
    if (settings.pageMode !== 'paginate' || isMangaMode) return
    // 分母是"这一章有几页"，不是"这个窗口有几页" —— 与滚动模式同一份进度契约
    const position = pageSpansRef.current.length
      ? pageProgress(pageSpansRef.current, pageIndex)
      : (pageCount > 1 ? pageIndex / (pageCount - 1) : 0)
    const current = currentRef.current
    if (current && chapter) {
      current.position = position
      if (position >= 0.7) {
        preloadNextChapter(chapter.index)
      } else if (position <= 0.3) {
        preloadPrevChapter(chapter.index)
      }
      scheduleProgress()
    }
  }, [chapter, pageCount, pageIndex, scheduleProgress, preloadNextChapter, preloadPrevChapter, settings.pageMode, isMangaMode])

  /**
   * 分页模式的进度上报（PROPOSAL-020 P2）：章内页码比例，供底栏进度条显示真实进度。
   * 漫画自己按屏上报（页数与文本页无关），这里让开。
   */
  useEffect(() => {
    if (settings.pageMode !== 'paginate' || isMangaMode) return
    reportProgress({ chapterIndex, total: currentBook.chapters.length, fraction: pageCount > 1 ? pageIndex / (pageCount - 1) : 0 })
  }, [chapterIndex, pageIndex, pageCount, settings.pageMode, isMangaMode, currentBook.chapters.length])

  useEffect(() => { setTailTarget(2) }, [chapterIndex, currentBook.bookUrl])

  /**
   * 漫画的进度：分母是"这一章有几张"，与文本页数无关。
   * 上报给底栏进度条，并按同一份比例决定预载下一章 / 上一章；
   * 落库仍走 `persist`（读到的位置由 `readLogicalPosition` 换成当前屏第一张的字符偏移）。
   */
  useEffect(() => {
    if (!isMangaMode || !chapter) return
    const position = mangaFraction(mangaStart, mangaImages.length)
    const current = currentRef.current
    if (!current) return
    current.position = position
    reportProgress({ chapterIndex, total: currentBook.chapters.length, fraction: position })
    if (position >= 0.7) preloadNextChapter(chapter.index)
    else if (position <= 0.3) preloadPrevChapter(chapter.index)
    scheduleProgress()
  }, [isMangaMode, chapter, chapterIndex, mangaStart, mangaImages.length, currentBook.chapters.length, scheduleProgress, preloadNextChapter, preloadPrevChapter])

  // Stop TTS on unmount
  useEffect(() => () => {
    stopAllEngines()
  }, [stopAllEngines])

  // Chapter content load effect for auto continuous next chapter
  useEffect(() => {
    if (!content || loading || loadedChapterUrl !== chapter?.url) return
    if (autoPlayNextChapterRef.current) {
      autoPlayNextChapterRef.current = false
      setTtsActive(true)
      playTtsChunkRef.current(0, 'continue')
    }
  }, [content, loading, loadedChapterUrl, chapter?.url])

  // Sleep Timer countdown effect
  useEffect(() => {
    if (sleepTimer === 'off' || sleepTimer === 'chapter') {
      setRemainingSeconds(null)
      return
    }
    const totalSecs = parseInt(sleepTimer, 10) * 60
    setRemainingSeconds(totalSecs)
    const timer = window.setInterval(() => {
      setRemainingSeconds(prev => {
        if (prev === null || prev <= 1) {
          window.clearInterval(timer)
          toast.info('睡眠定时时间到，已停止朗读')
          stopTts()
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [sleepTimer, stopTts])

  // MediaSession API integration
  useEffect(() => {
    if (!('mediaSession' in navigator) || !ttsActive) return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: chapter?.title || '正文朗读',
        artist: currentBook.details.author || currentBook.details.name,
        album: bookName,
        artwork: currentBook.details.coverUrl ? [{ src: currentBook.details.coverUrl }] : undefined,
      })
      navigator.mediaSession.playbackState = ttsPlayState === 'playing' ? 'playing' : 'paused'

      navigator.mediaSession.setActionHandler('play', () => resumeTts())
      navigator.mediaSession.setActionHandler('pause', () => pauseTts())
      navigator.mediaSession.setActionHandler('previoustrack', () => handlePrevChunk())
      navigator.mediaSession.setActionHandler('nexttrack', () => handleNextChunk())
    } catch {
      // Ignore mediaSession errors
    }
  }, [ttsActive, ttsPlayState, chapter?.title, bookName, currentBook.details.author, currentBook.details.coverUrl, resumeTts, pauseTts, handlePrevChunk, handleNextChunk])

  // Wake Lock API integration
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    if (ttsActive && ttsPlayState === 'playing') {
      navigator.wakeLock.request('screen').then(lock => {
        wakeLockRef.current = lock
      }).catch(() => undefined)
    } else {
      wakeLockRef.current?.release().catch(() => undefined)
      wakeLockRef.current = null
    }
    return () => {
      wakeLockRef.current?.release().catch(() => undefined)
      wakeLockRef.current = null
    }
  }, [ttsActive, ttsPlayState])

  // Auto-scroll / highlight follower effect
  useEffect(() => {
    if (!ttsActive || activeParagraphIndex < 0) return
    // 分块章节里跟读到还没挂出来的段：先补块，等下一轮渲染再滚（找不到节点就什么都不会发生）。
    if (chunked && activeParagraphIndex >= renderLimit) { revealParagraph(activeParagraphIndex); return }

    if (settings.pageMode === 'scroll') {
      // 同上：高亮跟读只在锚点那一章里找，不然会滚到续接进来的下一章的同名段落
      const el = anchorSectionRef.current?.querySelector(`[data-paragraph-index="${activeParagraphIndex}"]`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    } else if (settings.pageMode === 'paginate') {
      // 高亮跟读只在锚点那一章里找（续接进来的下一章有同名段落），页码换算用与
      // `pageSpansRef` 同一套矩形差：offsetLeft 与 rect.left 混着量，跳页就会偏一整页。
      const body = bodyRef.current
      const anchor = body?.querySelector<HTMLElement>('.reader-page-chapter')
      const el = anchor?.querySelector<HTMLElement>(`[data-paragraph-index="${activeParagraphIndex}"]`)
      if (body && el && stride > 0) {
        const offset = el.getBoundingClientRect().left - body.getBoundingClientRect().left
        const targetPage = Math.min(pageCount - 1, Math.max(0, Math.round(offset / stride)))
        setPageIndex(targetPage)
      }
    }
  }, [activeParagraphIndex, ttsActive, settings.pageMode, stride, pageCount, chunked, renderLimit, revealParagraph])

  // 快捷键：动作与界面上那张「快捷键」表都取自 web/src/shortcuts.ts 同一份定义。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = normalizeKey(event)
      if (!key || isTypingTarget(event.target, key)) return
      // 拖动改宽时 Escape 优先收手：回退到拖动前的宽度，而不是顺手关掉抽屉。
      if (event.key === 'Escape' && panelDrag) {
        event.preventDefault()
        const plan = planPanelEscape({ dragging: true, widthAtDragStart: panelDrag.startWidth, panels: [] })
        if (plan.type === 'revert-width') setPanelWidth(plan.width)
        setPanelDrag(null)
        return
      }
      const hit = shortcutFor(READER_SHORTCUTS, key)
      if (!hit) return
      const jumpWithinChapter = (end: boolean) => {
        // 漫画没有可滚的正文：章首 / 章末就是首屏 / 末屏。
        if (isMangaMode) {
          setMangaIndex(end ? Math.max(0, mangaImages.length - 1) : 0)
          return
        }
        // 分页模式正文装在横向视口里，window.scrollTo 动不了它：按页表找本章最后一页/第一页。
        if (settings.pageMode === 'paginate') {
          const target = chapterEdgePage(pageStartsRef.current, chapterIndex, end ? 'end' : 'start')
          if (target !== null) setPageIndex(target)
          return
        }
        const section = anchorSectionRef.current
        if (!section) return
        const metrics = readReaderScrollMetrics(readerMainRef.current)
        const top = readerContentTop(section, readerMainRef.current)
        scrollReaderTo(Math.max(0, end ? top + section.offsetHeight - metrics.viewport + 24 : top - 24), 'smooth', readerMainRef.current)
      }
      // 名字别叫 stepFontSize：那是纯函数的 import 名，遮蔽它会变成自递归。
      const bumpFontSize = (delta: number) => onSettingsChange({
        ...settings,
        // 字号口径唯一出处 fontSizeControl.ts（设置步进器/快捷键/Ctrl+滚轮三处共用）。
        fontSize: stepFontSize(settings.fontSize, delta),
      })
      // 键盘回调里抛出的异常只能落到 window.onerror —— ErrorBoundary 只兜渲染期，兜不住事件回调。
      // 「快速连按快捷键」正是把这类一次性异常放大成"界面卡死"的场景：`setLoading(true)` 已执行、
      // 后续步骤抛出，界面就永远停在加载态。这里收一道：动作出错不崩界面，如实报一句并交还控制权。
      // 整个 switch 留在本函数作用域内：`event`、上面那两个局部helper 都要能拿到。
      try {
      switch (hit.action) {
        case 'close':
          if (!overlayDrawer) return
          setActiveDrawer(null)
          break
        case 'page-up':
          event.preventDefault()
          if (settings.pageMode === 'paginate' || isMangaMode) goPrevPage()
          else if (isAtTopBoundary(readReaderScrollMetrics(readerMainRef.current).top)) changeChapter(chapterIndex - 1, 'last')
          else scrollReaderBy(-readReaderScrollMetrics(readerMainRef.current).viewport * 0.85, 'smooth', readerMainRef.current)
          break
        case 'page-down':
          event.preventDefault()
          if (settings.pageMode === 'paginate' || isMangaMode) goNextPage()
          else {
            const metrics = readReaderScrollMetrics(readerMainRef.current)
            if (isAtBottomBoundary(metrics.top, metrics.height, metrics.viewport)) changeChapter(chapterIndex + 1, 'first')
            else scrollReaderBy(metrics.viewport * 0.85, 'smooth', readerMainRef.current)
          }
          break
        case 'chapter-prev':
          event.preventDefault()
          if (settings.pageMode === 'paginate') goPrevPage()
          else changeChapter(chapterIndex - 1, 'last')
          break
        case 'chapter-next':
          event.preventDefault()
          if (settings.pageMode === 'paginate') goNextPage()
          else changeChapter(chapterIndex + 1, 'first')
          break
        case 'chapter-start':
          event.preventDefault()
          jumpWithinChapter(false)
          break
        case 'chapter-end':
          event.preventDefault()
          jumpWithinChapter(true)
          break
        case 'font-increase':
          event.preventDefault()
          bumpFontSize(1)
          break
        case 'font-decrease':
          event.preventDefault()
          bumpFontSize(-1)
          break
        case 'theme-next': {
          event.preventDefault()
          // T 键只在**未删除**的内置皮肤间循环（自定义皮肤不在轮换里，网格里点选）。
          // 以 resolveTheme 为起点：当前用的是自定义皮肤时，从第一套可见内置皮肤开始。
          const visible = BUILTIN_SKINS.filter(skin => !isBuiltinSkinHidden(settings, skin.id))
          if (!visible.length) break
          const current = resolveTheme(settings)
          const next = visible[(visible.findIndex(skin => skin.id === current) + 1) % visible.length]
          onSettingsChange({ ...settings, theme: next.id })
          break
        }
        case 'toc':
          event.preventDefault()
          setActiveDrawer(drawer => drawer === 'toc' ? null : 'toc')
          break
        case 'settings':
          event.preventDefault()
          setActiveDrawer(drawer => drawer === 'settings' ? null : 'settings')
          break
        case 'tts':
          event.preventDefault()
          toggleTts()
          break
        case 'fullscreen':
          event.preventDefault()
          toggleFullscreen()
          break
      }
      } catch (error) {
        // 出了错也要把界面交回来：不能停在"正在加载"那一档让人以为书打不开。
        setLoading(false)
        setMessage(error instanceof Error ? error.message : '这一下快捷键没有执行成功')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [overlayDrawer, changeChapter, chapterIndex, goNextPage, goPrevPage, onSettingsChange, panelDrag, settings, toggleTts, isMangaMode, mangaImages.length])

  // Ctrl/⌘ + 滚轮直接调字号：不用先开设置抽屉再拖滑杆。必须 passive:false，否则拦不住浏览器的页面缩放。
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      const next = stepFontSize(settings.fontSize, event.deltaY > 0 ? -1 : 1)
      if (next !== settings.fontSize) onSettingsChange({ ...settings, fontSize: next })
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [settings, onSettingsChange])

  /**
   * 面板宽度（v4 抽屉消费）：state 是拖动中的真源，初值仍从存储按宿主收一次；
   * 存储缓存保证「不拖动时」渲染是纯读，抬手那一刻才落 localStorage。
   */
  const readerPanelWidth = panelWidth
  const panelWidthRef = useRef(panelWidth)
  panelWidthRef.current = panelWidth

  // 拖动改宽：pointermove 挂 window（手柄只有 6px，不追求捕获）；抬手/取消才落存储。
  useEffect(() => {
    if (!panelDrag) return
    const onMove = (event: PointerEvent) => {
      setPanelWidth(fitPanelWidth(window.innerWidth, panelDrag.startWidth + (event.clientX - panelDrag.startX)))
    }
    const finish = () => {
      storePanelWidth(panelWidthRef.current)
      setPanelDrag(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [panelDrag])

  // 窗口变宽/变窄：存储值按新宿主重收一次，和 v3 侧栏同一套语义。
  useEffect(() => {
    const onResize = () => {
      invalidateEffectivePanelWidth()
      setPanelWidth(readEffectivePanelWidth())
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  /** 手柄按下：只有 v4 分栏才允许拖；窄窗单列时 CSS 已隐藏手柄，这里再兜一道。 */
  const onPanelResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDesktopUi(readerUiMode) || resolveReaderLayout(window.innerWidth) !== 'split') return
    event.preventDefault()
    setPanelDrag({ startX: event.clientX, startWidth: panelWidth })
  }
  const readerStyle = {
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
    '--reader-letter-spacing': `${settings.letterSpacing}px`,
    '--reader-paragraph-spacing': `${settings.paragraphSpacing}em`,
    '--reader-text-indent': `${settings.textIndent}em`,
    '--reader-content-padding': `${settings.contentPadding}px`,
    '--reader-max-width': `${settings.maxWidth}px`,
    '--reader-text-align': settings.textAlign,
    '--reader-font-family': effectiveReaderFontFamily(settings),
    ...(readerPanelWidth ? { '--reader-drawer-w': `${readerPanelWidth}px` } : {}),
    ...noteHighlightVars(settings),
    ...readerBackgroundVars(settings),
  } as CSSProperties

  // Pointer & Gesture interactions
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    // 只认主键。右键是"叫出上下文菜单"的手势，不是翻页：原来这里没判 button，
    // 右键点正文会一路走到 `paginateTapZone` / `scrollTapZone`，于是"右键 → 取消菜单"之后
    // 页面已经翻了一页 / 正文往上滚了一屏（用户 2026-10-04：「鼠标右键点击正文页面取消后正文莫名向上移动」）。
    if (!shouldStartReaderGesture({
      button: event.button,
      loading,
      drawerOpen: overlayDrawer !== null,
      interactive: isInteractiveReaderTarget(event.target),
    })) return
    // 「手上选着字」这件事必须在**落下那一刻**记下来，不能等抬手再看：
    // 抬手点别处时，选区已经被那次点击收掉了（`getSelection().toString()` 变空），
    // 于是"选着字时点一下"会当成普通点 → 照样翻页 —— 选字时点右边仍然会翻，
    // 那正是这条早退本来要拦的事。
    pointerStartRef.current = { x: event.clientX, y: event.clientY, target: event.target, hadSelection: Boolean(window.getSelection()?.toString()) }
  }

  /**
   * 点在一格里该干什么（用户 2026-10-04：「可以自定义点击区域范围并设置」）。
   * 格子表在 `settings.tapZones`，出厂那张与改动前逐字一致；这里只负责"动作 → 行为"。
   */
  const runTapAction = useCallback((action: TapAction) => {
    const metrics = readReaderScrollMetrics(readerMainRef.current)
    const intent = tapIntent(action, {
      // 漫画即使开着「连续滚动」也是按屏翻 —— 一屏只有一张图，滚不动，点两侧该翻页而不是滚。
      paginate: settings.pageMode === 'paginate' || isMangaMode,
      atTop: isAtTopBoundary(metrics.top),
      atBottom: isAtBottomBoundary(metrics.top, metrics.height, metrics.viewport),
    })
    switch (intent) {
      case 'page-prev': goPrevPage(); return
      case 'page-next': goNextPage(); return
      case 'chapter-prev': changeChapter(chapterIndex - 1, 'last'); return
      case 'chapter-next': changeChapter(chapterIndex + 1, 'first'); return
      case 'scroll-prev': scrollReaderBy(-metrics.viewport * 0.85, 'smooth', readerMainRef.current); return
      case 'scroll-next': scrollReaderBy(metrics.viewport * 0.85, 'smooth', readerMainRef.current); return
      case 'drawer-toc': setActiveDrawer(drawer => (drawer === 'toc' ? null : 'toc')); return
      case 'drawer-settings': setActiveDrawer(drawer => (drawer === 'settings' ? null : 'settings')); return
      case 'toggle-toolbars': setToolbarsVisible(visible => !visible); return
      case 'none': return
    }
  }, [chapterIndex, changeChapter, goNextPage, goPrevPage, settings.pageMode, isMangaMode])

  /**
   * 正文区的视口矩形。
   *
   * 点击分区的范围必须按它算，不能按整窗 —— 版面内容居中时正文两侧留白，
   * 按整窗算的话"左边一列"有一半落在留白或覆盖式抽屉下面，点在正文左缘会算成别的区。
   */
  const readingRect = () => {
    const el = readerMainRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      }
    }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  }

  /**
   * 编辑层要盖在**正文区**上，不压住两侧留白。正文区左缘由版面决定（最大宽度居中），实测而不是猜。
   */
  const [readingLeft, setReadingLeft] = useState(0)
  useEffect(() => {
    if (!tapZoneEditing) return
    const measure = () => setReadingLeft(Math.round(readerMainRef.current?.getBoundingClientRect().left ?? 0))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [tapZoneEditing])

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const start = pointerStartRef.current
    pointerStartRef.current = null
    const plan = planPointerUp({
      start,
      end: { x: event.clientX, y: event.clientY, target: event.target },
      button: event.button,
      interactiveAtEnd: isInteractiveReaderTarget(event.target),
      interactiveAtStart: isInteractiveReaderTarget(start?.target ?? null),
      drawerOpen: overlayDrawer !== null,
      paginate: settings.pageMode === 'paginate' || isMangaMode,
      tapZones: settings.tapZones,
      rect: readingRect(),
    })
    if (plan.type === 'close-drawer') { setActiveDrawer(null); return }
    if (plan.type === 'turn') { if (plan.direction === 'next') goNextPage(); else goPrevPage(); return }
    if (plan.type === 'tap') runTapAction(plan.action)
  }

  const onPointerCancel = () => {
    pointerStartRef.current = null
  }

  /**
   * 正文上的右键（用户 2026-10-04：「选定段落，右击功能你还没有添加」）。
   *
   * 上游在手机上是"长按选句 → 一条菜单"（复制/朗读/替换/站内搜索…），桌面这边对应物就是右键。
   * 第一条永远是**手上正选着的那几段** —— 人右键的时候多半刚选好，让他再去别处找那颗按钮，
   * 等于没有这个功能。
   */
  const onBodyContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (settings.pageMode === 'paginate' && overlayDrawer) return
    const selectedText = (window.getSelection()?.toString() ?? '').trim()
    const built = selectedText ? notesApi.buildSelectionDraft() : null
    const draft = built?.draft ?? null
    const cite = selectedText ? citationOf(selectedText, bookName, chapter?.title ? convert(chapter.title) : null) : ''
    // 用查表而不是 switch：Shortcuts.test 会把 ReaderScreen 里每个分支标签都当成快捷键动作校验，
    // 菜单项叫 copy/note 跟快捷键表撞名，没必要为它改那张表。
    const itemFor: Record<ContextMenuAction, () => ContextMenuItem> = {
      'copy': () => ({
        label: '复制', icon: 'copy',
        onSelect: () => {
          void navigator.clipboard?.writeText(selectedText).then(
            () => toast.success('已复制'),
            () => toast.warning('浏览器没让复制，手动选一次再试'),
          )
        },
      }),
      'copy-cite': () => ({
        label: '复制为引用', icon: 'book',
        onSelect: () => {
          void navigator.clipboard?.writeText(cite).then(
            () => toast.success('已复制为引用'),
            () => toast.warning('浏览器没让复制，手动选一次再试'),
          )
        },
      }),
      'highlight': () => ({
        label: '划线', icon: 'edit',
        onSelect: () => {
          if (!draft) return
          void notes.add({
            sourceId: currentBook.details.sourceId, bookUrl: currentBook.bookUrl, bookName,
            chapterUrl: draft.chapterUrl, chapterIndex: draft.chapterIndex,
            startOffset: draft.startOffset, endOffset: draft.endOffset, excerpt: draft.excerpt, note: '',
          }).then(
            created => { if (created) { notesApi.addNoteRecord(created); toast.success('已划线') } },
            () => toast.warning('划线失败'),
          )
        },
      }),
      'note': () => ({
        label: '笔记', icon: 'file',
        onSelect: () => { if (draft) { notesApi.setNoteDraft(draft); notesApi.setNoteEditorOpen(true) } },
      }),
      'reviews': () => ({ label: '段评', icon: 'comment', onSelect: () => setReviewsOpen(true) }),
      'toc': () => ({ label: '章节目录', icon: 'list', onSelect: () => setActiveDrawer('toc') }),
    }
    showContextMenu(event, planContextMenu({ selectedText, hasDraft: !!draft }).map(action => itemFor[action]()))
  }

  const onWheelPaginate = (event: React.WheelEvent) => {
    if (settings.pageMode !== 'paginate' || overlayDrawer) return
    const { action, rest } = paginateWheelStep(event.deltaX, event.deltaY, event.deltaMode, wheelAccumRef.current)
    if (action === null) {
      // 还没攒够一格：继续攒，但停手 500ms 就把零头丢掉，免得下次一上手被旧累计量带翻一页。
      // 这个窗口不能太紧：慢速轻扫（每下间隔接近一个 round-trip）也要能攒起来，
      // 实测 180ms 在"一下一下慢慢滚"的节奏下每下都被清零，等于又回到修前的"翻不动"。
      wheelAccumRef.current = rest
      if (wheelIdleRef.current !== null) window.clearTimeout(wheelIdleRef.current)
      wheelIdleRef.current = window.setTimeout(() => { wheelAccumRef.current = 0; wheelIdleRef.current = null }, 500)
      return
    }
    // 攒够了一格却撞上冷却：**不消费**，把这一格留在累计量里，冷却结束后的第一件事件立刻兑现。
    // 修前是"冷却期一到就整段 return"，连累计都不进 —— 快速轻扫时有整整一格行程被吞掉，
    // 表现还是"翻不动"，只是换了个成因。
    if (wheelTimerRef.current !== null) return
    if (wheelIdleRef.current !== null) { window.clearTimeout(wheelIdleRef.current); wheelIdleRef.current = null }
    wheelAccumRef.current = rest
    wheelTimerRef.current = window.setTimeout(() => { wheelTimerRef.current = null }, 140)
    if (action === 'next') goNextPage()
    else goPrevPage()
  }

  /** 密度由阅读设置承载（Q2）：设置面板里一切换，根节点的 data-reader-density 立刻跟着变。 */
  const readerDensity = settings.uiDensity
  /** 材质同密度：只叠外壳呈现（描边/圆角/模糊/阴影），皮肤色板仍由 theme 决定（Q1）。 */
  const readerMaterial = settings.uiMaterial
  const cachePercent = Math.min(100, Math.round((cacheStatus.cached / Math.max(1, cacheStatus.total || currentBook.chapters.length)) * 100))

  if (!chapter) {
    return (
      <main className={`reader-workspace ${themeClassNames(settings).join(' ')}`}>
        <div className="reader-status" role="status">
          <p>没有可阅读章节</p>
          <button type="button" className="reader-error-retry" onClick={onClose}>返回</button>
        </div>
      </main>
    )
  }

  /**
   * 工具栏按钮由 `settings.menuItems` 决定（显示与顺序都在设置抽屉的「工具栏」里配）。
   * 清单的唯一来源是 `readerMenu.ts`，别在这儿另起一套。
   */
  return (
    <TtsContext.Provider value={ttsCtx}>
  <main className={`reader-workspace ${themeClassNames(settings).join(' ')} ${toolbarsVisible ? 'toolbars-open' : 'toolbars-hidden'} ${activeDrawer ? 'drawer-open' : ''} ${isDesktopUi(readerUiMode) ? 'reader-desktop' : ''} ${readerUiMode === 'v5' ? 'reader-shell-v5' : ''} ${dockedToc ? 'is-toc-docked' : ''} ${overlayToc ? 'is-toc-overlay' : ''}`} data-session-index={sessionMirror.currentIndex} data-reader-ui={readerUiMode} data-reader-density={readerDensity} data-reader-material={readerMaterial} data-note-style={settings.highlightStyle} style={readerStyle}>
    <ReaderChrome
      uiV2={uiV2}
      readerUiMode={readerUiMode}
      activeDrawer={activeDrawer}
      openPanels={isDesktopUi(readerUiMode) ? openPanels : undefined}
      onClosePanel={closePanel}
      onCloseAllPanels={closeAllPanels}
      panelResizing={panelDrag !== null}
      onPanelResizeStart={onPanelResizeStart}
      bookName={bookName}
      bookAuthor={currentBook.details.author ?? ''}
      sourceId={currentBook.details.sourceId}
      chapter={chapter}
      chapterIndex={chapterIndex}
      totalChapters={currentBook.chapters.length}
      isFullscreen={isFullscreen}
      mediaDisabled={!!mediaSrc}
      ttsActive={ttsActive}
      ttsPlayState={ttsPlayState}
      notesCount={notesApi.notes.length}
      notesPanel={notesApi.notesPanel}
      inShelf={inShelf}
      tapZoneEditing={tapZoneEditing}
      readingLeft={readingLeft}
      settings={settings}
      chapters={currentBook.chapters}
      cachedChapterUrls={cachedChapterUrls}
      chapterWordCounts={chapterWordCounts}
      convert={convert}
      notes={notesApi.notes}
      chapterTitles={Object.fromEntries(currentBook.chapters.map((item, index) => [index, item.title]))}
      localBook={currentBook.details.sourceId === 'loc_book' ? { name: bookName, tocRule: shelfTocRule } : null}
      tocRuleOptions={tocRuleOptions}
      actions={{
        onOpenStats: () => { setStatsOpen(true); setActiveDrawer(null) },
        onBack: () => { persist(); stopTts(); onClose() },
        onToggleToc: () => setActiveDrawer(d => d === 'toc' ? null : 'toc'),
        onToggleSettings: () => setActiveDrawer(d => d === 'settings' ? null : 'settings'),
        onToggleFullscreen: toggleFullscreen,
        onToggleTts: toggleTts,
        onBookSearch: () => setBookSearchOpen(true),
        onToggleNotes: () => {
        if (isDesktopUi(readerUiMode) && shouldFloatNotes(readerUiMode, { width: window.innerWidth, height: window.innerHeight }, settings.pageMode)) {
          setNotesFloatOpen(open => !open)
          return
        }
        setActiveDrawer('toc')
        notesApi.setNotesPanel(true)
      },
        onToggleBookmark: () => void toggleBookmark(),
        onPrevChapter: goPrevChapter,
        onNextChapter: goNextChapter,
        onSelectChapter: index => {
          const targetIndex = readableIndexTowards(currentBook.chapters, chapterIndex, index)
          if (
            targetIndex >= 0
            && targetIndex < currentBook.chapters.length
            && targetIndex !== chapterIndex
          ) {
            rememberCurrentPosition({ chapterIndex: targetIndex, charOffset: 0 })
          }
          changeChapter(index)
          if (!dockedToc) setActiveDrawer(null)
        },
        onCloseDrawer: () => setActiveDrawer(null),
        onBackToToc: () => notesApi.setNotesPanel(false),
        onOpenSourceSwitch: () => { setActiveDrawer(null); setShowSourceSwitch(true) },
        onRefreshToc: currentBook.details.sourceId === 'loc_book' ? undefined : handleRefreshToc,
        onOpenRefresh: currentBook.details.sourceId === 'loc_book' ? undefined : () => setShowRefreshChapters(true),
        onToggleShelf: () => void toggleShelf(),
        onJumpNote: jumpToNote,
        onOpenReplaceRules: () => setShowReplaceRules(true),
        onEditTapZones: () => { setActiveDrawer(null); setTapZoneEditing(true) },
        onCloseTapZone: () => setTapZoneEditing(false),
        onTapZoneMap: map => onSettingsChange({
          ...settings,
          tapZones: settings.pageMode === 'paginate'
            ? { ...settings.tapZones, paginate: map }
            : { ...settings.tapZones, scroll: map },
        }),
        onTapZoneMode: mode => onSettingsChange({ ...settings, pageMode: mode }),
        onTapZonePreset: (paginate, scroll) => onSettingsChange({ ...settings, tapZones: { paginate, scroll } }),
        onSettingsChange,
        onReparseLocal: currentBook.details.sourceId === 'loc_book' ? reparseLocalBook : undefined,
      }}
    />

    {/* Central Reading Canvas */}
    <ReaderBody
      pageMode={settings.pageMode}
      uiV2={uiV2}
      flowKey={flowKey}
      refs={{ main: readerMainRef, viewport: viewportRef, body: bodyRef, anchor: anchorSectionRef, sentinel: chunkSentinelRef }}
      events={{
        // 抽屉盖着正文时不弹划词快捷条：菜单会浮在抽屉上面，用户还没看见正文就先看见菜单。
        onMouseUp: () => { if (canOpenMarkingMenu({ activeDrawer: overlayDrawer, loading })) notesApi.onReaderMouseUp() },
        onPointerDown, onPointerUp, onPointerCancel, onWheel: onWheelPaginate, onContextMenu: onBodyContextMenu,
      }}
      pagination={{
        pageIndex, pageCount, stride, columnWidth, columnGap, isDoubleColumn,
        pageAnim, fading, slideAnimOn, coverTurn, coverEntered, onCoverTransitionEnd,
        footerTitle: paginatedFooterTitle,
        trackRef: autoTrackRef,
        autoProgressRef,
        autoActive: continuousAutoTurn && settings.pageMode === 'paginate',
      }}
      content={{
        chapter, chapterIndex, chapterContentUrl, totalChapters: currentBook.chapters.length,
        head: visibleFlowWindow.head, tail: visibleFlowWindow.tail, pageFillers,
        shownTitle: shownChapterTitle ?? '', incomingTitle: incomingChapterTitle,
        stale: isStaleContent, loading, hasContent: !!content,
        chapterLoaded: loadedChapterUrl === chapter?.url,
        message, mediaSrc, sourceType, isMangaMode, slowLoad,
        paragraphs, shownParagraphs, chunked, renderLimit, nextChapterTitle,
        chapterProgress, shownChapterIndex, scrubIndex,
      }}
      actions={{
        convert, splitBody, renderLine: renderContentBlock, renderManga: renderMangaContent,
        onMediaEnded: () => { if (chapterIndex < currentBook.chapters.length - 1) changeChapter(chapterIndex + 1) },
        onNextChapter: changeChapter,
        onMore: () => setRenderLimit(limit => growLimit(limit, paragraphs.length)),
        onScrub: setScrubIndex,
        onScrubCommit: () => { if (scrubIndex !== null && scrubIndex !== chapterIndex) changeChapter(scrubIndex); setScrubIndex(null) },
        onRetryChapter: reloadChapter,
        onRecover: handleRecover,
        recoveryLabel,
        onExit: onClose,
      }}
    >
      {isDesktopUi(readerUiMode) && notesFloatOpen && (
        <NotesFloat
          notes={notesApi.notes}
          onJump={jumpToNote}
          meta={{ bookName, author: currentBook.details.author ?? '', sourceId: currentBook.details.sourceId }}
          onBookmarkHere={() => void toggleBookmark()}
          onClose={() => setNotesFloatOpen(false)}
        />
      )}
      {progressSave.failed && <div className="reader-progress-save" role="status">
        <span>阅读进度未保存</span>
        <button type="button" disabled={progressSave.saving} onClick={persist}>
          {progressSave.saving ? '正在重试' : '重试保存'}
        </button>
      </div>}
      {boundaryMessage && <p className="reader-boundary-message" role="status">{boundaryMessage}</p>}
      {jumpReturn && (
        <div
          className={`reader-return-position${settings.pageMode === 'paginate' ? ' is-paginated' : ''}`}
          role="group"
          aria-label="跳转前的阅读位置"
          data-testid="reader-return-position"
        >
          <button
            type="button"
            className="reader-return-position-main"
            aria-label="返回跳转前的阅读位置"
            onClick={jumpToReturnPosition}
          >
            <Icon name="arrowLeft" width={16} height={16} />
            <span>返回原处</span>
            {jumpReturnChapterTitle && (
              <span className="reader-return-position-title">{jumpReturnChapterTitle}</span>
            )}
          </button>
          <button
            type="button"
            className="reader-return-position-dismiss"
            aria-label="不再返回原阅读位置"
            data-testid="reader-return-position-dismiss"
            onClick={dismissJumpReturn}
          >
            ×
          </button>
        </div>
      )}
    </ReaderBody>

    {/* 旧界面的移动底栏：MD3 外壳自己有 `.md3-bottombar`（目录 / 搜书 / 笔记 / 朗读 / 设置）。
        两条同时渲染时，旧的这条固定在 `bottom:0` 会压住新的那条与分页页脚（390px 实测
        底栏 696–780、旧导航 722–780、页脚 744–780，三层叠在一起），所以 uiV2 下不再挂它。 */}
    {!uiV2 && <nav className="mobile-reader-nav">
      <button onClick={() => setActiveDrawer('toc')}><Icon name="list" /><span>目录</span></button>
      <button onClick={() => setShowSourceSwitch(true)}><Icon name="sliders" /><span>换源</span></button>
      <button onClick={toggleTts} disabled={!!mediaSrc}><Icon name={ttsActive && ttsPlayState === 'playing' ? 'pause' : 'volume2'} /><span>{ttsActive ? (ttsPlayState === 'playing' ? '暂停' : '继续') : '朗读'}</span></button>
      <button onClick={() => setActiveDrawer('settings')}><span className="aa">Aa</span><span>设置</span></button>
      {!isBuiltinSkinHidden(settings, 'dark') && !isBuiltinSkinHidden(settings, 'light') && (
        <button onClick={() => onSettingsChange({ ...settings, theme: resolveTheme(settings) === 'dark' ? 'light' : 'dark' })}><Icon name="moon" /><span>夜读</span></button>
      )}
    </nav>}

    <ReaderOverlays
      dialogs={{
        sourceSwitch: showSourceSwitch,
        ttsActive,
        ttsSettings: showTtsSettings,
        replaceRules: showReplaceRules,
        refreshChapters: showRefreshChapters,
        offlineTtsConfirm: offlineTtsConfirmOpen,
        lightboxSrc,
        bookSearch: bookSearchOpen,
        noteDraft: notesApi.noteDraft,
        noteEditor: notesApi.noteEditorOpen,
        reviews: reviewsOpen,
        stats: statsOpen,
      }}
      book={{ name: bookName, details: currentBook.details, bookUrl: currentBook.bookUrl, chapter, chapterIndex, chapters: currentBook.chapters }}
      reader={{ settings, sleepTimer, remainingSeconds, cachedChapterUrls }}
      actions={{
        onCloseSourceSwitch: () => setShowSourceSwitch(false),
        onSwitchSource: handleSwitchSource,
        onSettingsChange,
        onSleepTimerChange: setSleepTimer,
        onCloseTtsSettings: () => setShowTtsSettings(false),
        onRulesChanged: handleReplaceRulesChanged,
        onCloseReplaceRules: () => setShowReplaceRules(false),
        onCloseRefreshChapters: () => setShowRefreshChapters(false),
        onRefreshed: handleChaptersRefreshed,
        onCloseOfflineTtsConfirm: () => setOfflineTtsConfirmOpen(false),
        onUseWebSpeech: handleUseWebSpeech,
        onCloseLightbox: () => setLightboxSrc(null),
        onJumpSearchHit: jumpToSearchHit,
        onCloseBookSearch: () => setBookSearchOpen(false),
        onHighlight: notesApi.highlightFromMenu,
        onNote: notesApi.openNoteEditor,
        onCopy: notesApi.copySelection,
        onCopyCite: () => {
          const text = notesApi.noteDraft?.excerpt
          if (text) {
            const cite = citationOf(text, bookName, chapter?.title ? convert(chapter.title) : null)
            void navigator.clipboard?.writeText(cite).then(
              () => toast.success('已复制为引用'),
              () => toast.warning('浏览器没让复制'),
            )
          }
          notesApi.dismissMarkingMenu()
        },
          onReviews: () => { notesApi.dismissMarkingMenu(); setReviewsOpen(true) },
        onDismissMarking: notesApi.dismissMarkingMenu,
        onCloseReviews: () => setReviewsOpen(false),
        onCloseStats: () => setStatsOpen(false),
        onChangeNoteText: text => notesApi.setNoteDraft(current => (current ? { ...current, text } : current)),
        onSaveNote: () => void notesApi.saveNote(),
        onRemoveNote: () => void notesApi.removeNote(),
        onDismissNote: clearSelection => { notesApi.setNoteEditorOpen(false); notesApi.setNoteDraft(null); setSelection(null); if (clearSelection) window.getSelection()?.removeAllRanges() },
      }}
    />
  </main>
    </TtsContext.Provider>
  )
}
