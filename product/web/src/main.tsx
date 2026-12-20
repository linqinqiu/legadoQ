import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { api, BookDetails, BookshelfItem, SearchResult, SourceSummary } from './lib/api'
import { getAccessToken } from './lib/accessToken'
import { performanceMonitor } from './lib/performance' // 性能监控初始化
import { reportBrand } from './lib/brandStore'
import { ContextMenuLayer } from './components/ContextMenu'
// 阅读器整支按需加载：2294 行 + 它拖着的 content/dialogs/tts 一大片，不该压在首屏。
const ReaderScreen = lazy(() => import('./features/reader/ReaderScreen').then(m => ({ default: m.ReaderScreen })))
import type { OpenBook } from './lib/openBook'
import { parseReaderSnapshot, type ReaderSnapshot } from './lib/readerSnapshot'
import { ErrorBoundary } from './components/ErrorBoundary'
import { activeSkin, isDarkSkin, loadReaderSettings, ReaderSettings, saveReaderSettings, themeClassNames } from './features/reader/settingsPanel/readerSettings'
import { resolveResumeIndex } from './features/reader/content/chapterIdentity'
import { applyDynamicTheme, applySpringVars, isSeedWorthApplying, removeDynamicTheme } from './ui/theme/apply'
import { clearDynamicTheme, getDynamicTheme, setDynamicTheme, subscribeDynamicTheme } from './ui/theme/store'
import { seedFromImageUrl } from './ui/color/seed.dom'
import { getWallpaperSnapshot, resolveWallpaperImageUrl, subscribeWallpaper } from './lib/wallpaper'
import { hydrateUiPrefs } from './lib/uiPrefs'
import { autoCheckUpdate } from './lib/updateHint'
import { AppHeader } from './app/AppHeader'
import { AppRail, AppTitlebar } from './app/AppRail'
import { FirstRunAgreement } from './components/FirstRunAgreement'
import { AccessTokenPrompt } from './components/AccessTokenPrompt'
import { SkinModal } from './features/reader/settingsPanel/SkinModal'
import { WallpaperModal } from './features/settings/WallpaperModal'
import { ServerPortModal } from './components/ServerPortModal'
import { BrandModal } from './components/BrandModal'
import { ChangelogModal } from './plugins/changelog/ChangelogModal'
import { BackupModal } from './plugins/backup/BackupModal'
import { AboutModal } from './plugins/about/AboutModal'
import { GuideModal } from './plugins/about/GuideModal'
import { ReadingLogModal } from './plugins/reading-log/ReadingLogModal'
import { SourceHealthEntryModal } from './plugins/source-health/SourceHealthModalEntry'
import type { UiContext } from './lib/uiContext'
import { getSelection, subscribeSelection } from './lib/selectionStore'
import { cleanAuthor, cleanTitle } from './lib/searchFilters'
import { loadSourceBook, SourceChoice, SourceChoiceStatus, useSearchSlice } from './lib/searchStore'
import { sourceCatalog, sourceCatalogViewStatus } from './lib/sourceCatalog'
import { ReplaceRulesModal } from './components/ReplaceRulesModal'
import { PageDialog } from './components/PageDialog'
import { Select } from './components/Select'
import { OfflineCacheModal } from './components/OfflineCacheModal'
import { LogsModal } from './components/LogsModal'
import { ShortcutHelp } from './features/reader/interaction/ShortcutHelp'
import { GLOBAL_SHORTCUTS, isTypingTarget, normalizeKey, PRIMARY_PAGES, shortcutFor } from './features/reader/interaction/shortcuts'
import { buildSettingsSections } from './features/settings/settingsSections'
import { PwaManager } from './components/PwaManager'
import { flushOfflineProgress } from './lib/offlineStorage'
import { loadAllFonts } from './lib/fontLibrary'
import { toast, ToastContainer } from './components/Toast'
import { WallpaperLayer } from './components/WallpaperLayer'
import { CookieModal } from './features/settings/CookieSection'
import './styles.css'
// 特性样式从全局 styles.css 迁出（架构门禁 G8，见 docs/decisions/ADR-0002）。
// 切分由 product/scripts/audit/css-split.mjs 完成：只搬"单特性独占"的整条规则，
// 跨特性共用、@media 混块、以及搬走会翻转同属性优先级的那 10 条都留在 styles.css。
// 顺序 = 原文件内首次出现顺序，保证迁移前后同一特性内部相对次序不变。
// AI 前端已迁入 product/experimental/ai/web；其样式不随生产入口进包，以免为无入口的实验界面付费。
import './features/sources/sources.css'
import './features/shelf/shelf.css'
import './features/reader/reader.css'
// 外壳统一层（页头/控件/卡片/空状态）：覆盖式规则，必须排在 styles.css 之后。
// 来源与规则见 docs/design/UI-V4.md。
import './styles/ui-v4.css'
// 重设计层：整窗外壳、页头、卡片、控件的一次性覆写（2026-12-14）。
// 必须排在 ui-v4.css 之后；它只改观感，不改 DOM 与数据流。
import './styles/redesign.css'
import './ui/material/glass.css'
// 阅读器 v3 外观层：只覆盖阅读器外壳与它的弹层，选择器全部挂在 .reader-workspace 下。
// 与 backup.css 同理放全局入口 —— ReaderChrome 被 node:test 直接 import，tsx 不认 .css。
import './features/reader/reader-v3.css'
// 备份页样式从全局 styles.css 迁出到组件级（架构门禁 G8）；在此全局入口 import，
// 不放在 BackupPage.tsx —— 那里被 node:test 直接 import，tsx 不认识 .css 扩展名。
import './plugins/backup/backup.css'
import { AppModal, Page, PageDialogKind } from './lib/nav'
import { BookDetailModal } from './components/BookDetailModal'
import { PAGES, pageFromHash } from './lib/pageMeta'
import { renderPage, type PageContext } from './app/pages'

import { parseSourceJsonText, extractSourcesFromRaw, sanitizeImageUrl } from './lib/sourceImport'

export { extractSourcesFromRaw, parseSourceJsonText, sanitizeImageUrl }
export type { SourceChoice, SourceChoiceStatus }
const PAGE_DIALOG_TITLES: Record<PageDialogKind, string> = { rules: '替换净化规则' }
const readerStorageKey = 'legado-open-book-v1'
const readStoredReaderSnapshot = (): ReaderSnapshot | null => {
  try {
    const raw = sessionStorage.getItem(readerStorageKey)
    if (raw === null) return null
    const snapshot = parseReaderSnapshot(raw)
    if (!snapshot) sessionStorage.removeItem(readerStorageKey)
    return snapshot
  } catch {
    return null
  }
}
/**
 * 惰性 chunk 的加载占位：复用 app-loading 那对已在样式表里登记的类（UiContract 门禁要求
 * 类名有真实 CSS 规则，别自造）。只转个小圈，不铺满屏 —— 页面/阅读器容器自己会画底色。
 */
const ChunkLoading = () => (
  <span className="app-loading-box" role="status" aria-live="polite">
    <span className="app-loading-spinner" aria-hidden="true" />
  </span>
)
/** 旧深链进来仍开对的那一个悬浮层，不白屏也不跳页 */
const dialogFromHash = (): PageDialogKind | null => location.hash === '#rules' ? 'rules' : null

/**
 * 老深链 → 对应的**成熟功能浮层**。
 *
 * 0.8.3 起更新日志/备份/关于/阅读记录都不占一级导航了（它们是 `AppModal` 那一族单例浮层，
 * 由本文件渲染、类型住在 `lib/nav.ts`），但老书签/老链接还在 —— 映射到对应浮层，
 * 比 404 或空弹窗都体面。
 */
const MODAL_DEEP_LINKS: Record<string, AppModal> = {
  '#changelog': 'changelog',
  '#backup': 'backup',
  '#about': 'about',
  '#reading-log': 'reading-log',
}

/**
 * 皮肤注入点（「皮肤」浮层里填的 CSS 真的挂上，不是摆个空控件）。
 *
 * 内置七套与自定义皮肤共用这一条路：内置皮肤的出厂规则在 styles.css 里，
 * 用户改过的那份作为**追加规则**挂到文档后部（同特异性后者胜），删掉改动即回到出厂配色。
 * 用 `document.createElement('style')` + `textContent` 而不是 `dangerouslySetInnerHTML`：
 * 用户写的 CSS 里出现 `</style>` 也不会拼出新标签（textContent 不走 HTML 解析）。
 * 规则按用户写的样子挂上去（要求他自己写 `.theme-<id> { … }` 这种完整选择器），
 * 因为把用户输入包进 `.theme-x{…}` 会依赖 CSS 嵌套语法，老浏览器上一条都不生效。
 * id 过一遍白名单（`parseSkinId`），只允许 `[a-z0-9-_]`；当前生效哪一套统一由 `activeSkin` 求。
 */
function SkinStyle({ settings }: { settings: ReaderSettings }) {
  const active = activeSkin(settings)
  const id = active?.id ?? ''
  const css = (active?.css ?? '').trim()
  useEffect(() => {
    const marker = 'legado-custom-skin'
    const existing = document.getElementById(marker)
    if (!id || !css) {
      existing?.remove()
      return
    }
    let el = existing as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = marker
      document.head.appendChild(el)
    }
    el.textContent = css
    return () => { document.getElementById(marker)?.remove() }
  }, [id, css])
  return null
}

function App() {
  const [ready, setReady] = useState(false)
  /**
   * 启动等待提示。这台服务不设身份、冷启动要几十秒（加载几千个书源、预热缓存），
   * 探活一次没问到只说明"它还没起来"——这时该做的是自动重试，而不是把人挡在一张
   * 「连不上本机服务 / 不是你的密码」的整屏页前面（用户 2026-10-08 要求删掉那张页）。
   */
  const [bootHint, setBootHint] = useState('')
  const [settings, setSettings] = useState<ReaderSettings>(loadReaderSettings)
  /**
   * 当前要挂在根上的皮肤类名（自定义皮肤只挂自己那一个类，不叠任何内置档；
   * 理由见 `readerSettings.themeClassNames`）。收成一份，effect 与各处外壳同引，
   * 免得某一处忘了跟着改而少挂基类。
   */
  const skinClasses = themeClassNames(settings).join(' ')
  /**
   * 皮肤类**同时挂到 `<html>`**，不只挂在 `.app-shell` 上。
   * 起因是用户 2026-10-01：「指定源搜索还没做好，你看看在夜读模式下」——
   * `Select` 的下拉浮层是 `createPortal(…, document.body)`（必须如此：书架/订阅各有各的
   * 滚动容器与边框，绝对定位会被祖先裁掉），而 `--surface`/`--ink`/`--line` 这些变量原本只定义在
   * `.theme-*` 上、`.theme-*` 只在应用外壳那一层 → **portal 出来的浮层一个变量都拿不到**：
   * 实测菜单底色 `rgba(0,0,0,0)`、文字 `rgb(0,0,0)`。浅色模式只是描边发虚所以藏了很久。
   */
  useEffect(() => {
    const root = document.documentElement
    const stale = [...root.classList].filter(name => name.startsWith('theme-'))
    if (stale.length) root.classList.remove(...stale)
    root.classList.add(...themeClassNames(settings))
  }, [skinClasses])
  /**
   * 系统标题栏/状态栏那条边跟着皮肤走。取的是 `<html>` 上**算出来**的 `--canvas`，
   * 不是前端写死的色表 —— 自定义皮肤只挂自己那一个类，也只有这样才取得到它的颜色。
   * 声明顺序要紧：它必须排在上面挂类的那个 effect 之后，否则读到的是上一个皮肤的值。
   */
  useEffect(() => {
    const canvas = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas || '#f8f9f7')
  }, [skinClasses])
  const [page, setPage] = useState<Page>(() => {
    const initial = pageFromHash()
    return initial === 'reader' && !readStoredReaderSnapshot() ? 'library' : initial
  })
  // 阅读器里的选区（划出来的那段）：存放在组件之外（lib/selectionStore），
  // 因为 AI 悬浮球与阅读器是两棵独立的树，靠 props 传要一路穿下来。
  const currentSelection = useSyncExternalStore(subscribeSelection, getSelection, getSelection)
  const [readerReturnPage, setReaderReturnPage] = useState<Page>('shelf')
  const sourceSnapshot = useSyncExternalStore(
    sourceCatalog.subscribe,
    sourceCatalog.getSnapshot,
    sourceCatalog.getSnapshot,
  )
  const sources = sourceSnapshot.items
  /** 服务端 /healthz 报回来的版本号，显示在顶栏功能菜单里；构建清单是唯一来源。 */
  const [serverVersion, setServerVersion] = useState('')
  /** 同一份应答里的代码修订（`rev-<提交数>`）：没发版时靠它分清"跑的是哪一版代码"。 */
  const [serverRevision, setServerRevision] = useState('')
  /** 修订号对应的短 sha，用于定位具体提交（只进 tooltip，不占界面）。 */
  const [serverSha, setServerSha] = useState('')
  const [selected, setSelected] = useState<SourceSummary | null>(null)
  const [reader, setReader] = useState<ReaderSnapshot | null>(() => readStoredReaderSnapshot())
  const readerRef = useRef<ReaderSnapshot | null>(reader)
  readerRef.current = reader

  /**
   * 设计内核接线之一：**封面取色 → M3 配色 → 覆盖皮肤**（`src/ui/README.md`）。
   *
   * 三个效果各自只做一件事，顺序即因果：
   * 1. 弹簧令牌：常量，挂一次就够（`--spring-*` 供 CSS 与 `lib/dragSort` 之外的新动效读）；
   * 2. 覆盖层：状态/皮肤深浅变了就重写 style，非 active 时摘掉 —— 幂等，重复调用不抖；
   * 3. 算种子：只在**换书或开关变化**时解码封面；同一本书已经算过就不重复解码（封面代理是网络请求）。
   *
   * 为什么要 `isSeedWorthApplying` 这道闸：大量书源封面是纯色占位图，算出来是一片灰，
   * 挂上去不像"呼应封面"而像"配色坏了"。宁可保持皮肤原样。
   */
  const dynamicTheme = useSyncExternalStore(subscribeDynamicTheme, getDynamicTheme, getDynamicTheme)
  const darkSkin = isDarkSkin(settings)

  useEffect(() => { applySpringVars() }, [])

  useEffect(() => {
    if (!dynamicTheme.active) {
      removeDynamicTheme()
      return
    }
    applyDynamicTheme(dynamicTheme, { dark: darkSkin })
  }, [dynamicTheme, darkSkin])

  useEffect(() => {
    const details = reader?.book.details
    const bookId = reader?.book.bookUrl ?? null
    // 只撤"自己挂上去的那一层"：以前这里无条件 clear，会把壁纸取色那层一起扫掉，
    // 于是"读书→退出"之后壁纸配色再也不回来（两个 effect 抢同一份状态）。
    if (!settings.coverTheme || !details || !bookId) {
      if (getDynamicTheme().origin === 'cover') clearDynamicTheme()
      return
    }
    const current = getDynamicTheme()
    if (current.active && current.origin === 'cover' && current.bookId === bookId) return
    const coverUrl = details.coverUrl ? api.coverProxy(details.coverUrl, details.tocUrl) : ''
    if (!coverUrl) return
    let cancelled = false
    void seedFromImageUrl(coverUrl)
      .then(seed => {
        if (cancelled || !isSeedWorthApplying(seed)) return
        setDynamicTheme({ seed, label: details.name, origin: 'cover', bookId })
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [settings.coverTheme, reader?.book.bookUrl, reader?.book.details.coverUrl, reader?.book.details.tocUrl])

  /**
   * 设计内核接线之二：**壁纸取色**。
   *
   * 用户的意思很明确：「皮肤和壁纸应该融合在一起，设置了壁纸皮肤自行取色（可设置），弱化皮肤功能」。
   * 于是种子有两个来源、同一套落法：
   * - 读书时 → 封面（"我正在看的这本书是什么颜色"）；
   * - 平时 → 壁纸（"我这台机器是什么颜色"）。
   * 两者都由 `ui/` 算成同一份 M3 角色表，再翻译回那 16 个皮肤令牌 —— 皮肤退化成"没开取色时的兜底"。
   *
   * 为什么用 `label` 装指纹：同一张壁纸重复取色是纯浪费（解码 + 量化 200ms 级），
   * 而换图时 `imageVersion` 会 +1，指纹随之变化，正好当"要不要重算"的判据。
   */
  const wallpaper = useSyncExternalStore(subscribeWallpaper, getWallpaperSnapshot, getWallpaperSnapshot)

  useEffect(() => {
    // 阅读中这一层让给封面：两条链同时写会互相覆盖，谁后跑谁赢 —— 就是"颜色乱跳"。
    if (reader) return
    if (!settings.wallpaperTheme) {
      if (getDynamicTheme().origin === 'wallpaper') clearDynamicTheme()
      return
    }
    const settingsOfWallpaper = wallpaper.settings
    if (!settingsOfWallpaper.enabled) {
      if (getDynamicTheme().origin === 'wallpaper') clearDynamicTheme()
      return
    }
    const fingerprint = `${settingsOfWallpaper.source}:${settingsOfWallpaper.url}:${wallpaper.imageVersion}`
    const current = getDynamicTheme()
    if (current.active && current.origin === 'wallpaper' && current.label === fingerprint) return
    let cancelled = false
    let objectUrl: string | null = null
    void (async () => {
      const url = await resolveWallpaperImageUrl()
      if (!url || cancelled) return
      if (url.startsWith('blob:')) objectUrl = url
      const seed = await seedFromImageUrl(url)
      if (cancelled) return
      if (!isSeedWorthApplying(seed)) {
        if (getDynamicTheme().origin === 'wallpaper') clearDynamicTheme()
        return
      }
      setDynamicTheme({ seed, label: fingerprint, origin: 'wallpaper', bookId: null })
    })().catch(() => undefined)
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [reader, settings.wallpaperTheme, wallpaper.settings.enabled, wallpaper.settings.source, wallpaper.settings.url, wallpaper.imageVersion])
  const [pageDialog, setPageDialog] = useState<PageDialogKind | null>(dialogFromHash())
  /**
   * 当前开着的那个「单例弹窗」。
   *
   * 从前是 5 个独立布尔（showOfflineCache / showLogs / showShortcuts / showCustomize /
   * showServerPort），每加一个弹窗就要多一个 useState + 一段 JSX + 一处 onClose 接线 ——
   * 主框架就是这么一点点变重的。而且布尔们允许多个同时为 true，真同时开两层就没人管了。
   *
   * 收成一个字符串状态：同一时刻只可能开一个，加新弹窗只需往 union 里加一个字面量。
   */
  const [openModal, setOpenModal] = useState<AppModal | null>(null)

  /**
   * 浮层的**返回栈**：从一个浮层跳到另一个浮层时，记下从哪儿来的。
   *
   * 为什么需要它（真机门禁 `ui-shell-check` 抓到的）：
   * 「关于」页上有「更新日志」「快捷键」两个按钮。点了之后 `openModal` 变成目标浮层，
   * 关于就被卸载了 —— 再关掉目标浮层，`openModal` 变 null，用户被**扔回主界面**，
   * 而不是回到刚才那个「关于」。真机路径：
   *   关于 → 快捷键 → 关闭 → 期望回到关于，实际回到书架。
   *
   * 所以这里记一层"从哪来的"，关闭时若有来源就先回来源。只记一层：
   * 浮层套浮层再深就该改用真正的路由了，那超出这个单例状态该管的范围。
   */
  const [modalBackTo, setModalBackTo] = useState<AppModal | null>(null)

  /** 打开一个浮层，并记下来源（用于关闭时回退）。 */
  const openModalFrom = (next: AppModal, from: AppModal) => {
    setModalBackTo(from)
    setOpenModal(next)
  }

  /**
   * 从**主界面**直接打开一个浮层（顶栏、设置页、深链都走这条）。
   *
   * 必须清空返回栈：否则上一次"关于 → 快捷键"留下的来源会粘住，
   * 导致这次从设置页打开的快捷键，关掉后跳回「关于」—— 那是凭空冒出来的。
   */
  const openModalDirect = (next: AppModal) => {
    setModalBackTo(null)
    setOpenModal(next)
  }

  /** 关闭当前浮层：有来源就回来源，否则全关。 */
  const closeModal = () => {
    if (modalBackTo) {
      const back = modalBackTo
      setModalBackTo(null)
      setOpenModal(back)
    } else {
      setOpenModal(null)
    }
  }
  /**
   * 「设置 → TXT 分章规则」点下去的意图。规则弹窗连同它那颗「按这条导入本地书」都住在
   * 书架里（导书的动作在那边），所以这里只发一个"去开一下"的信号，不复制一份弹窗。
   */
  const [tocRulesSignal, setTocRulesSignal] = useState(0)
  /** 发现页点中的书：先进详情弹窗（与搜索页同一套），点「开始阅读」才进阅读器。 */
  const [explorePick, setExplorePick] = useState<{ result: SearchResult; book: OpenBook } | null>(null)
  /**
   * 根组件只要"在不在搜索"这一个布尔。以前是 `useSearchStore()` 拿整份快照 ——
   * 整库搜索期间进度每 250ms 写一次 store，于是整棵 App 树跟着每秒重渲染四次。
   */
  const searching = useSearchSlice((state) => state.loading)

  useEffect(() => {
    saveReaderSettings(settings)
  }, [settings])

  useEffect(() => {
    const handleOnline = () => {      void flushOfflineProgress(async (item) => {
        // 旧队列里可能留着 A-lite 之前的 `charOffset=-1` 占位：它不是可落库坐标，
        // 与 progressSaver.sanitize 同口径丢弃，避免从这条旁路写坏存档。
        const offset = typeof item.charOffset === 'number'
          && Number.isSafeInteger(item.charOffset) && item.charOffset >= 0
          ? item.charOffset
          : undefined
        const position = offset != null || item.paragraphAnchor != null || item.positionChecksum != null
          ? { charOffset: offset, paragraphAnchor: item.paragraphAnchor, positionChecksum: item.positionChecksum }
          : undefined
        await api.saveProgress(item.sourceId, item.bookUrl, item.chapterUrl, item.chapterIndex, item.scrollPosition, position)
      })
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [])

  useEffect(() => {
    // 启动探活：问到就进界面；问不到就**自动重试**（服务冷启动要十几秒）。
    // 不再整屏挡住 —— 这台服务不设身份，"连不上"只意味着它还没起来或正在重启，
    // 该做的是等一等再试，而不是让人去猜一个根本不存在的密码。
    //
    // 两个刻意的取舍（用户 2026-10-09：「加载页转半分钟」）：
    // ① 每次探活**带超时**。原来 fetch 不带 signal：端口已 listen 但服务还没开始答请求时，
    //    这个 fetch 会一直挂着 —— `catch` 不触发、重试不启动、连"正在等待…"那句都换不出来，
    //    加载页就这么干等到服务答话。
    // ② 探活一过就放行，**不再等整份书源清单**（5,574 个源、~1MB）。书源在后台接着取，
    //    取回来再填进去；首屏不必为它多等几秒。
    let cancelled = false
    let timer: number | undefined
    let attempts = 0
    // 前 ~60s 每 1.5s 快速重试（期间停在加载页）；之后先进界面，再每 5s 慢轮询，服务起来会自愈。
    const FAST_UNTIL = 40
    const PROBE_TIMEOUT_MS = 2500
    const tick = async () => {
      if (cancelled) return
      attempts += 1
      if (attempts === 4) setBootHint('正在等待本机服务启动…（它可能正在重启，稍等片刻）')
      // 等了十几秒还没来，多半是服务压根没在跑 —— 给一句能照着做的。
      // 桌面那个 legadoQ 是 PWA 快捷方式，不会启动本机服务；真正能起服务的是同目录的 start.cmd。
      if (attempts === 12) setBootHint('本机服务还没起来。请双击桌面上的「legadoQ」启动它 —— 起来后会自动打开这一页。')
      const controller = new AbortController()
      const probeTimeout = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
      try {
        const savedToken = getAccessToken()
        const response = await fetch('/healthz', {
          signal: controller.signal,
          headers: savedToken ? { Authorization: `Bearer ${savedToken}` } : undefined,
        })
        // 401 = 服务端要 token 而这次没带对：别耗满 60s 重试，直接进界面让 API 请求弹 token 输入框。
        if (response.status === 401) {
          setReady(true)
          return
        }
        if (!response.ok) throw new Error(`healthz ${response.status}`)
        // 版本号只认服务端报的这一个来源：Gradle 写进清单、/healthz 报出来、界面显示它。
        // 三处同一个数，不会出现"改了 build.gradle 忘了改界面"的假版本号。
        const health = await response.json().catch(() => null)
        if (cancelled) return
        if (health?.version) {
          setServerVersion(String(health.version))
        }
        if (health?.rev) {
          setServerRevision(String(health.rev))
        }
        if (health?.sha) {
          setServerSha(String(health.sha))
        }
        setBootHint('')
        setReady(true)
        if (!cancelled) void sourceCatalog.load().catch(() => undefined)
      } catch {
        if (cancelled) return
        if (attempts === FAST_UNTIL) setReady(true) // 等够了先放行，别把人永远挡在加载页
        timer = window.setTimeout(tick, attempts < FAST_UNTIL ? 1500 : 5000)
      } finally {
        window.clearTimeout(probeTimeout)
      }
    }
    void tick()
    return () => { cancelled = true; if (timer) window.clearTimeout(timer) }
  }, [])

  // 后台更新提示：拿到版本号后查一次，节流与失败静默都在 lib/updateHint 里。
  // 不挡渲染、不弹窗；有新版本只在顶栏版本芯片上点一个小圆点（见 AppHeader）。
  // 探活可能重试多次，但 serverVersion 一旦设置就稳定，这个 effect 只跑一次。
  useEffect(() => {
    if (serverVersion) void autoCheckUpdate(serverVersion, () => api.checkUpdate())
  }, [serverVersion])

  // 品牌（应用名称与图标）在启动时拉一次，写进单一来源 lib/brandStore：
  // 顶栏品牌字、标签页标题都读那里。取不到就保持内置的「legadoQ」，不把界面弄成空名字。
  useEffect(() => {
    void api.brand()
      .then(info => reportBrand({
        displayName: info.displayName,
        builtinName: info.builtinName,
        iconUrl: info.hasIcon ? info.iconUrl ?? null : null,
        themeColor: info.themeColor,
      }))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    // 深链与浏览器前进/后退都从这里走：命中悬浮层 hash（#backup 等）就开层、不换页（保住语境）；
    // 命中普通页面 hash 就换页并关掉可能还开着的悬浮层。
    const sync = () => {
      // 旧深链兼容：这些页面现在是 `AppModal` 单例浮层（见上面的 MODAL_DEEP_LINKS）。
      // 老链接不该白屏、也不该留个没有渲染分支的空悬浮层 —— 直接开对应浮层。
      const modalDeepLink = MODAL_DEEP_LINKS[location.hash]
      if (modalDeepLink) {
        setPageDialog(null)
        setModalBackTo(null)
        setOpenModal(modalDeepLink)
        return
      }
      const dialog = dialogFromHash()
      setPageDialog(dialog)
      if (!dialog) {
        const next = pageFromHash()
        if (next === 'reader' && !readerRef.current) {
          setPage('library')
          history.replaceState(null, '', '#library')
          return
        }
        setPage(next)
      }
    }
    addEventListener('hashchange', sync)
    // 首次挂载也跑一次：直接打开 `/#backup` 这类深链时没有 hashchange 事件，
    // 不跑就等于"深链只对已经在页面里的人有效"—— 那正是新标签页打开老链接的常见场景。
    sync()
    return () => removeEventListener('hashchange', sync)
  }, [])

  const navigate = (next: Page) => {
    if (next === 'reader' && (!readerRef.current || !readerRef.current.book.chapters.length)) return
    location.hash = `#${next}`
    setPage(next)
  }

  // 桌面手感（借鉴悦读）+ 全局快捷键（表在 web/src/shortcuts.ts，「快捷键」那张表渲染同一份）。
  // 阅读器里不抢 Ctrl+F —— 在长正文里找字，浏览器原生查找更好用。
  useEffect(() => {
    const NAV: Page[] = PRIMARY_PAGES.map(item => item.page as Page)
    const focusSearch = () => {
      // 这一页上的"搜索框"措辞不统一（输入书名或作者 / 筛选书名或作者 / 筛选书源），
      // 只按"搜索"两个字找会一条都找不到 —— Ctrl+F 原来就是这么哑着的。
      const input = document.querySelector<HTMLInputElement>(
        'main input[type="search"], .source-filter input, '
        + 'main input[placeholder*="搜索"], main input[placeholder*="筛选"], main input[placeholder*="输入"]')
      if (!input) return false
      input.focus()
      input.select()
      return true
    }
    const handler = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const current = NAV.indexOf(page)
        if (current < 0) return
        event.preventDefault()
        navigate(NAV[(current + (event.key === 'ArrowRight' ? 1 : NAV.length - 1)) % NAV.length])
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f' && page !== 'reader') {
        if (focusSearch()) event.preventDefault()
        return
      }
      const key = normalizeKey(event)
      if (!key || isTypingTarget(event.target, key)) return
      const hit = shortcutFor(GLOBAL_SHORTCUTS, key)
      if (!hit) return
      // 阅读器里那些单字母键归阅读器自己（D/S/T/F/M…）；只有这张表在哪都要能开
      if (page === 'reader' && hit.action !== 'help' && hit.action !== 'close-help') return
      if (hit.action === 'search') {
        if (focusSearch()) event.preventDefault()
      } else if (hit.action === 'help') {
        event.preventDefault()
        setModalBackTo(null)
        setOpenModal(value => (value === 'shortcuts' ? null : 'shortcuts'))
      } else if (hit.action === 'close-help') {
        setModalBackTo(null)
        setOpenModal(value => (value === 'shortcuts' ? null : value))
      } else if (hit.action === 'logs') {
        event.preventDefault()
        setModalBackTo(null)
        setOpenModal('logs')
      } else if (hit.page) {
        event.preventDefault()
        navigate(hit.page as Page)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [page, openModal])

  const openReader = (book: OpenBook, index: number, origin: Page = 'library') => {
    if (!book.chapters.length) {
      toast.error(`无法打开《${book.details.name || '这本书'}》：没有可阅读章节`)
      return
    }
    const safeIndex = Number.isSafeInteger(index) && index >= 0
      ? Math.min(index, book.chapters.length - 1)
      : 0
    const fallbackCover = book.details.coverUrl || book.details.alternateSources?.find(s => s.coverUrl?.trim())?.coverUrl?.trim()
    void api.addToBookshelf({
      sourceId: book.details.sourceId,
      bookUrl: book.bookUrl,
      name: book.details.name,
      author: book.details.author,
      tocUrl: book.details.tocUrl,
      coverUrl: fallbackCover || undefined,
      alternateSources: book.details.alternateSources,
    }).catch(error => {
      // 静默吞掉的后果是"书读着、进度却写到一本不在书架上的书"——至少要让人知道加架没成
      toast.error(`《${book.details.name}》没能加入书架：${error instanceof Error ? error.message : '未知原因'}`)
    })
    const value = { book, index: safeIndex }
    readerRef.current = value
    setReader(value)
    setReaderReturnPage(origin)
    sessionStorage.setItem(readerStorageKey, JSON.stringify(value))
    location.hash = '#reader'
    setPage('reader')
  }

  /**
   * 发现页点击：只取详情与目录，然后弹详情窗 —— 和搜索页走同一个 BookDetailModal。
   * 以前一步直达阅读器，等于在用户还没决定读不读的时候就把书塞进书架。
   */
  const openExploreDetail = async (result: SearchResult) => {
    const book = await loadSourceBook(result)
    setExplorePick({ result, book })
  }

  const openShelfItem = async (item: BookshelfItem) => {
    const fallbackCover = item.coverKey ? api.cover(item.coverKey) : (item.alternateSources?.find(s => s.coverUrl?.trim())?.coverUrl?.trim() || undefined)
    const safeDetails: BookDetails = {
      sourceId: item.sourceId,
      name: cleanTitle(item.name) || item.name,
      author: cleanAuthor(item.author) || item.author,
      coverUrl: fallbackCover,
      intro: undefined,
      tocUrl: item.tocUrl,
      alternateSources: item.alternateSources,
      // 书架条目带书源类型（服务端 json_extract 来的）—— 阅读器据此选播放器/图片流
      sourceType: item.sourceType,
    }

    try {
      const [firstChapters, progress] = await Promise.all([
        api.chapters(safeDetails.sourceId, safeDetails.tocUrl),
        api.progress(safeDetails.sourceId, item.bookUrl).catch(() => undefined),
      ])
      // 书架条目存的 tocUrl 可能已失效；再按书页地址取一次，目录为空时不要把空数组送进阅读器。
      let chapters = firstChapters
      if (!chapters.length && safeDetails.tocUrl !== item.bookUrl) {
        chapters = await api.chapters(safeDetails.sourceId, item.bookUrl)
      }
      if (!chapters.length) {
        toast.error(`无法打开《${item.name}》：没有可阅读章节`)
        return
      }
      // 续读落点：目录重排后 chapterIndex 会漂移，章节 URL 才是稳定身份（G1-02 审计 S1）。
      // 注意这里必须用「当前目录」重新求下标，不能把持久化里的旧序号直接当起点。
      const resumeIdx = resolveResumeIndex(chapters, progress, item.chapterIndex).index
      openReader({
        details: safeDetails,
        bookUrl: item.bookUrl,
        chapters,
        progress: progress || (item.chapterIndex !== undefined ? {
          sourceId: item.sourceId,
          bookUrl: item.bookUrl,
          chapterUrl: chapters[resumeIdx]?.url || '',
          chapterIndex: resumeIdx,
          scrollPosition: item.scrollPosition ?? 0,
          updatedAt: item.lastReadAt,
        } : undefined),
      }, resumeIdx, 'shelf')
    } catch (error) {
      // 这里原来会伪造一章（url = tocUrl）直接进阅读器：读者看到的是一个假章节，
      // 抓回来的其实是目录页内容，还会把 `chapterUrl=tocUrl` 当成真实进度写回服务端与 IndexedDB，
      // 下次联网打开就从这一章的假位置继续。目录取不到时宁可明确报错，不要进入坏状态。
      toast.error(error instanceof Error ? `无法打开《${item.name}》：${error.message}` : `无法打开《${item.name}》：目录加载失败`)
    }
  }

  if (!ready) {
    // 慢启动期间也要挂 PwaManager 与 Toast：更新提示、后台同步的反馈不能因为"还在等"就消失。
    return (
      <main className={`app-loading ${skinClasses}`}>
        <ToastContainer />
        <PwaManager />
        {/* 转一下至少说明"在动"，不是一张死页 —— 服务冷启动要十几秒，光一行字容易被当成卡死。 */}
        <div className="app-loading-box" role="status" aria-live="polite">
          <span className="app-loading-spinner" aria-hidden="true" />
          <span>{bootHint || '正在打开阅读空间…'}</span>
        </div>
      </main>
    )
  }

  /**
   * 当前界面上下文 —— 给 AI 面板用（它随对话发给模型）。
   *
   * 只收集**真实存在**的状态：当前页、打开的浮层、选中的书源、正在读的书与章节。
   * 不做推断、不塞正文（正文让模型用工具去取，那才是插件级功能的用法）。
   *
   * 位置说明：这一段**必须在阅读器分支之前**算出来。
   * 阅读器那一支是提前 `return` 的独立外壳（它自己那层 app-shell，见下），
   * 上下文原先定义在这个 return 之后，于是阅读器里拿不到「正在读这本书第几章」——
   * 而阅读恰恰是最需要"在对应地点研究"的地方。所以这里上移，两支共用同一份。
   */
  const currentUiContext: UiContext = {
    page,
    dialog: pageDialog,
    source: selected ? { id: selected.id, name: selected.name } : null,
    book: reader
      ? {
          sourceId: reader.book.details.sourceId,
          bookUrl: reader.book.bookUrl,
          name: reader.book.details.name,
          author: reader.book.details.author,
          chapterIndex: reader.index,
          chapterTitle: reader.book.chapters[reader.index]?.title,
        }
      : null,
    keyword: null,
    // 选中的那一段：模型据此知道"你问的这一句"具体指哪段话。
    // 没有选区时是 null —— 不猜、不编。
    selection: currentSelection
      ? {
          text: currentSelection.text,
          fullLength: currentSelection.fullLength,
          chapterIndex: currentSelection.chapterIndex,
          chapterTitle: currentSelection.chapterTitle,
        }
      : null,
  }

  if (page === 'reader' && reader) {
    return (
      <div className={`app-shell ${skinClasses}`}>
        {/* 阅读器这一支也是自己那层 app-shell：壁纸层与自定义皮肤样式必须在这里再挂一遍。
            主壳那支在下面提前 return 了，这里不挂的话——即便「跟随整站壁纸」已开——
            `html[data-wallpaper]` 永远不会写上，阅读区就一直是自己的底色（2026-11-02 实测）。 */}
        <WallpaperLayer />
        <SkinStyle settings={settings} />
        <ToastContainer />
        {/* 阅读器这一支是自己那层 app-shell，浮层要自己挂一遍：
            不挂 ContextMenuLayer，卸载主壳时 publish 已被清成空函数，阅读器里右键就"什么都没发生"。 */}
        <ContextMenuLayer />
        {/* 阅读器崩了不该把外壳一起带走：正文那一支单独包一层，出口回到进入前的页面 */}
        <ErrorBoundary region="阅读器" onExit={() => navigate(readerReturnPage)}>
          <Suspense fallback={<ChunkLoading />}>
            <ReaderScreen
              openBook={reader.book}
              startIndex={reader.index}
              settings={settings}
              onSettingsChange={setSettings}
              onClose={() => navigate(readerReturnPage)}
              sources={sources}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  const refreshSources = () => {
    void sourceCatalog.invalidate().catch(() => undefined)
  }


  /**
   * 页面渲染上下文 —— 宿主只负责把状态与动作打包，选哪一页由 `app/pages.tsx` 的
   * 渲染表决定。这里不再写 `page === 'x' ? …` 的三元链。
   */
  const pageContext: PageContext = {
    sources,
    sourcesState: sourceCatalogViewStatus(sourceSnapshot.status),
    sourcesError: sourceSnapshot.error,
    selected,
    settings,
    settingsSections: buildSettingsSections({
      openShortcuts: () => openModalDirect('shortcuts'),
      openOfflineCache: () => openModalDirect('offline-cache'),
      openSkins: () => openModalDirect('skin'),
      openWallpaper: () => openModalDirect('wallpaper'),
      openReplaceRules: () => setPageDialog('rules'),
      openTocRules: () => setTocRulesSignal(value => value + 1),
      openBackup: () => openModalDirect('backup'),
      openLogs: () => openModalDirect('logs'),
      openServerPort: () => openModalDirect('server-port'),
      openBrand: () => openModalDirect('brand'),
      openCookies: () => openModalDirect('cookies'),
    }),
    tocRulesSignal,
    onSelectSource: setSelected,
    refreshSources,
    openBook: openReader,
    openShelfItem: item => void openShelfItem(item),
    openExploreDetail,
    onSettingsChange: setSettings,
    openModal: setOpenModal,
    openPageDialog: setPageDialog,
    openTocRules: () => setTocRulesSignal(value => value + 1),
  }

  return (
    <div className={`app-shell ${skinClasses}`}>
      {/* 全局壁纸：固定铺满、位于所有内容之下的图片 + 遮罩；只在启用且有图时渲染，不拦截交互 */}
      <WallpaperLayer />
      <SkinStyle settings={settings} />
      <ToastContainer />
      <ContextMenuLayer />
      <PwaManager />
      <FirstRunAgreement />
      {/* S3-B：服务端设了访问令牌、非回环访问缺/错 token 时弹输入框（单机用户永不出现）。 */}
      <AccessTokenPrompt />
      {/*
        桌面外壳骨架（v4）：≥960px 时是「标题条 + 左侧 rail + 工作区」三层，
        <960px 由 CSS 把这些包裹层摊平（display: contents），观感与改动前一致。
        rail 与顶栏导航同源（PRIMARY_PAGES），不各自维护一份页面清单。
      */}
      <div className="app-frame">
        <AppTitlebar pageLabel={PAGES.find(item => item.key === page)?.nav ?? ''} />
        <div className="app-frame-body">
          <AppRail
            page={page}
            onNavigate={navigate}
            onOpenSkins={() => openModalDirect('skin')}
            onOpenBook={item => void openShelfItem(item)}
            version={serverVersion}
            revision={serverRevision}
          />
          <div className="app-main">
      <AppHeader
        page={page}
        settings={settings}
        searching={searching}
        onSettingsChange={setSettings}
        onNavigate={navigate}
        onOpenChangelog={() => openModalDirect('changelog')}
        onOpenAbout={() => openModalDirect('about')}
        onOpenReadingLog={() => openModalDirect('reading-log')}
        onOpenSkins={() => openModalDirect('skin')}
        version={serverVersion}
        revision={serverRevision}
        revisionSha={serverSha}
      />
            {/* key={page}：切页时强制重挂载，让页面根 class 上的 .page-enter 动画真正重放；
                没有 key 时 React 复用同一棵子树，动画只在首次挂载跑一次，切页看着是"硬切"。 */}
            <Suspense key={page} fallback={<ChunkLoading />}>{renderPage(page, pageContext)}</Suspense>
          </div>
        </div>
      </div>
      {explorePick && page === 'explore' && (
        <BookDetailModal
          book={explorePick.book}
          choices={[{ result: explorePick.result, status: 'loaded', book: explorePick.book }]}
          sources={sources}
          onSourcesChanged={refreshSources}
          resumeIndex={0}
          onOpen={index => {
            const book = explorePick.book
            setExplorePick(null)
            openReader(book, index, 'explore')
          }}
          onChooseSource={() => undefined}
          onClose={() => setExplorePick(null)}
        />
      )}
      <ReplaceRulesModal
        isOpen={pageDialog === 'rules'}
        onClose={() => setPageDialog(null)}
      />

      {/* 单例弹窗：同一时刻只开一个。加新弹窗往 AppModal 加字面量，不必再添 useState。 */}
      {openModal === 'offline-cache' && <OfflineCacheModal onClose={closeModal} />}
      {openModal === 'logs' && <LogsModal onClose={closeModal} />}
      {openModal === 'shortcuts' && <ShortcutHelp onClose={closeModal} />}
      {openModal === 'skin' && (
        <SkinModal settings={settings} onChange={setSettings} onClose={closeModal} />
      )}
      {openModal === 'wallpaper' && <WallpaperModal onClose={closeModal} />}
      {openModal === 'server-port' && <ServerPortModal onClose={closeModal} />}
      {openModal === 'brand' && <BrandModal onClose={closeModal} />}
      {openModal === 'cookies' && <CookieModal onClose={closeModal} />}

      {/* —— 成熟功能浮层（已定型、低频、不占导航）。它们**不是**实验室条目。 —— */}
      {openModal === 'changelog' && (
        <ChangelogModal onClose={closeModal} serverVersion={serverVersion} />
      )}
      {openModal === 'backup' && <BackupModal onClose={closeModal} onImported={refreshSources} />}
      {openModal === 'about' && (
        <AboutModal
          onClose={closeModal}
          onOpenChangelog={() => openModalFrom('changelog', 'about')}
          onOpenShortcuts={() => openModalFrom('shortcuts', 'about')}
          onOpenGuide={() => openModalFrom('guide', 'about')}
        />
      )}
      {openModal === 'guide' && <GuideModal onClose={closeModal} />}
      {openModal === 'reading-log' && <ReadingLogModal onClose={closeModal} />}
      {openModal === 'source-health' && (
        <SourceHealthEntryModal
          sources={sources}
          sourcesState={sourceSnapshot.status === 'idle' ? 'loading' : sourceSnapshot.status}
          onClose={closeModal}
          onSourcesChange={refreshSources}
          onToast={(message: string) => toast.info(message)}
        />
      )}

    </div>
  )
}

// 启动时把 IndexedDB 里存过的自定义字体全部注册回 document.fonts：设置里只存字体族名，
// 字体数据在本地库，不注册回来刷新后 CSS 的 font-family 就命中不到。
// 失败（隐私模式 / 无 IndexedDB / 单条字体损坏）不阻塞应用启动。
void loadAllFonts().catch(() => undefined)

// 初始化性能监控系统
performanceMonitor.init()

/**
 * 启动顺序：**先补回服务端存的那几项界面偏好，再渲染**。
 *
 * 为什么要等：壁纸、阅读设置、首启免责声明都是从 localStorage 同步读的。
 * 换端口后 localStorage 是空的（origin 变了），若先渲染再补：
 * ① 会先按默认外观画一帧再跳成用户设置（闪动）；② 免责声明会先弹一下再消失（用户最恼的"又弹了"）。
 * `hydrateUiPrefs` 自带超时且**永不 reject**，服务没起来也只是照常渲染，不会白屏。
 */
async function bootstrap() {
  await hydrateUiPrefs()
  // 根上这一层是最后兜底：连页面外壳自己抛错时，也不能剩一片白屏让人以为程序没了
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary region="页面">
      <App />
    </ErrorBoundary>,
  )
}
void bootstrap()
