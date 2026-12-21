import { Icon } from '../../icons'
import { ReaderMenuAction } from './interaction/readerMenu'
import { TtsPlayState } from './tts/ttsEngine'

/**
 * MD3 阅读外壳（PROPOSAL-020 P1）：顶栏 + 底栏，参照 legado-with-MD3 的阅读界面。
 *
 * **这是默认界面**；旧 `ReaderHeader` 那套留着当回退档（`?ui=legacy` 或 localStorage
 * `reader-ui-v2=0` 才走它），开关的判据在 `ReaderScreen` 的 `uiV2`。只换摆放与观感，
 * 功能一律复用现有回调，不新增能力。
 *
 * 章节导航（上一章 / 下一章）**不在顶栏**（用户 2026-11-02：「顶部导航栏内容有冲突的
 * 要将上下一章的功能删掉」）：翻页键 / 点按区 / 键盘 ←→ / 目录抽屉已经覆盖同一件事，
 * 顶栏再摆一排只是第四份入口。旧 `ReaderHeader` 仍保留那两颗键（回退档没有别处常驻入口）。
 *
 * 顶栏只留「返回 / 目录」与右侧动作；窄屏重复的动作由 CSS 隐藏，交给底栏那排 pill
 * （见 styles.css 的 max-width:959px）。
 */

type ActionProps = {
  isFullscreen: boolean
  mediaDisabled: boolean
  ttsActive: boolean
  ttsPlayState: TtsPlayState
  onToggleSettings: () => void
  onToggleFullscreen: () => void
  onToggleTts: () => void
  onResetTtsBar: () => void
  onToggleBookmark: () => void
}

/** 顶栏右侧那排可配置动作（与旧工具栏同源 `settings.menuItems`）。 */
function TopAction({ id, ...props }: { id: ReaderMenuAction } & ActionProps) {
  const { mediaDisabled, ttsActive, ttsPlayState, isFullscreen } = props
  // 每一档都带上 `md3-action-<id>`：窄屏要把底栏已有的动作（朗读/设置）从顶栏藏掉，
  // 宽屏则照常显示。不按文案判，避免以后改标签时两条通道一起失灵。
  const className = `md3-icon-btn md3-action-${id}`
  switch (id) {
    case 'settings':
      return <button className={className} aria-label="阅读设置" title="阅读设置" onClick={props.onToggleSettings}><Icon name="settings" /></button>
    case 'fullscreen':
      return <button className={className} aria-label={isFullscreen ? '退出全屏' : '全屏阅读'} title={isFullscreen ? '退出全屏' : '全屏阅读'} onClick={props.onToggleFullscreen}><Icon name="expand" /></button>
    case 'tts':
      return <button
        className={`${className}${ttsActive && ttsPlayState === 'playing' ? ' is-active' : ''}`}
        aria-label={mediaDisabled ? '本类型不支持朗读' : !ttsActive ? '朗读本章' : ttsPlayState === 'playing' ? '暂停朗读' : '继续朗读'}
        title={mediaDisabled ? '本类型不支持朗读' : '朗读（双击把朗读条放回默认位置）'}
        onClick={props.onToggleTts}
        onDoubleClick={props.onResetTtsBar}
        disabled={mediaDisabled}
      ><Icon name={ttsActive && ttsPlayState === 'playing' ? 'pause' : 'volume2'} /></button>
    default:
      return null
  }
}

export function Md3TopBar({ bookName, bookAuthor, chapterTitle, menuItems, v4 = false, v5 = false, onBack, onToggleToc, onBookSearch, onToggleNotes, notesCount, ...action }: {
  bookName: string
  bookAuthor: string
  chapterTitle: string | null
  /** v4（桌面端原型）排版：书名为主、作者·章节为辅，目录移到右侧动作排。默认 false，v3 逐像素不变。 */
  v4?: boolean
  /** v5（turn4 原型）：右侧多一颗「专注」主按钮，其余沿用 v4 排版。 */
  v5?: boolean
  menuItems: ReaderMenuAction[]
  onBack: () => void
  onToggleToc: () => void
  onBookSearch: () => void
  onToggleNotes: () => void
  notesCount: number
} & ActionProps) {
  return <header className="md3-topbar" data-testid="reader-header">
    <div className="md3-topbar-side">
      <button className="md3-icon-btn" aria-label="返回书架" title="返回书架" onClick={onBack}><Icon name="arrowLeft" /></button>
      {!v4 && <button className="md3-icon-btn md3-topbar-toc" aria-label="目录" title="目录" onClick={onToggleToc}><Icon name="list" /></button>}
    </div>
    <div className="md3-topbar-title">
      {v4 ? <>
        <strong data-testid="reader-chapter-title">{bookName}</strong>
        <small>{[bookAuthor, chapterTitle].filter(Boolean).join(' · ')}</small>
      </> : <>
        <strong data-testid="reader-chapter-title">{chapterTitle || bookName}</strong>
        <small>{bookName}</small>
      </>}
    </div>
    <div className="md3-topbar-side md3-topbar-actions">
      {(v4 || v5) && <button className="md3-icon-btn md3-topbar-toc" aria-label="目录" title="目录" onClick={onToggleToc}><Icon name="list" /></button>}
      <button
        type="button"
        className="md3-icon-btn md3-topbar-search"
        aria-label="搜索本书"
        title="在已缓存的章节正文里搜索关键词"
        onClick={onBookSearch}
      ><Icon name="search" /></button>
      <button
        type="button"
        className="md3-icon-btn md3-topbar-bookmark"
        aria-label="书签"
        title="记下当前读到的那一段；再点一次取消"
        onClick={action.onToggleBookmark}
      ><Icon name="bookmark" /></button>
      <button
        type="button"
        className="md3-icon-btn md3-topbar-notes"
        aria-label={`笔记（${notesCount}）`}
        title="笔记与划线"
        onClick={onToggleNotes}
      ><Icon name="edit" /></button>
      {menuItems.map(id => <TopAction key={id} id={id} {...action} />)}
      {v5 && (
        <button
          type="button"
          className="md3-primary-btn md3-topbar-focus"
          aria-label="专注阅读"
          title="专注阅读：隐藏外壳，只留正文"
          onClick={action.onToggleFullscreen}
        >
          <Icon name="eye" width={15} height={15} />
          <span>专注</span>
        </button>
      )}
    </div>
  </header>
}

/**
 * 底栏只剩窄屏那一排动作 pill（目录 / 搜书 / 笔记 / 朗读 / 设置）。
 *
 * 原来的「上一章 · 章节进度滑杆 · 下一章」整行已删除：进度滑杆与百分比既占正文高度，
 * 又和顶栏的章节导航重复；章节导航走点按区 / 键盘 ←→ / 目录抽屉，顶栏也不再摆。
 * 宽屏连这条 pill 行也不渲染（styles.css 的 min-width:960px），所以宽屏不会留下一条空底栏。
 *
 * 笔记 pill 用 `edit` 图标：目录头的「加入书架」是 `bookmark`，同一个书签图标挨在一起
 * 看着像同一件事（用户 2026-11-02 的截图里就是在问这批重复入口）。
 */
export function Md3BottomBar({ notesCount, ttsActive, onToggleToc, onToggleNotes, onToggleTts, onToggleSettings, onBookSearch, v5 = false, chapterIndex = 0, totalChapters = 0, fontSize = 17, isFullscreen = false, onPrevChapter, onNextChapter, onFontStep, onToggleFullscreen }: {
  notesCount: number
  ttsActive: boolean
  onToggleToc: () => void
  /** 只有旧 pill 行渲染「笔记」；v5 底栏没有这颗键，所以可选。 */
  onToggleNotes?: () => void
  onToggleTts: () => void
  onToggleSettings: () => void
  /** 同上：v5 底栏的搜书入口在顶栏，不重复。 */
  onBookSearch?: () => void
  /** v5 桌面底栏：章节导航 + 进度 + 字号 + 全屏（原型 `.wbottom`）。 */
  v5?: boolean
  chapterIndex?: number
  totalChapters?: number
  fontSize?: number
  isFullscreen?: boolean
  onPrevChapter?: () => void
  onNextChapter?: () => void
  onFontStep?: (delta: number) => void
  onToggleFullscreen?: () => void
}) {
  if (v5) {
    const percent = totalChapters > 1 ? Math.round((chapterIndex / (totalChapters - 1)) * 100) : 0
    return <footer className="md3-bottombar md3-bottombar-v5" data-testid="reader-bottombar">
      <div className="md3-bb-nav">
        <button className="md3-icon-btn" aria-label="上一章" title="上一章" onClick={onPrevChapter} disabled={chapterIndex <= 0}>
          <Icon name="arrowLeft" width={16} height={16} />
        </button>
        <button className={`md3-bottombar-main${ttsActive ? ' is-active' : ''}`} aria-label={ttsActive ? '停止朗读' : '朗读本章'} onClick={onToggleTts}>
          <Icon name="volume2" width={16} height={16} />
          <span>{ttsActive ? '朗读中' : '朗读'}</span>
        </button>
        <button className="md3-icon-btn" aria-label="下一章" title="下一章" onClick={onNextChapter} disabled={totalChapters > 0 && chapterIndex >= totalChapters - 1}>
          <Icon name="arrowRight" width={16} height={16} />
        </button>
      </div>
      <div className="md3-bb-progress" title={`第 ${chapterIndex + 1} / ${totalChapters} 章`}>
        <span className="md3-bb-percent">{percent}%</span>
        <span className="md3-bb-track" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>
        <span className="md3-bb-chapters">{chapterIndex + 1}/{totalChapters || '—'}</span>
      </div>
      <div className="md3-bb-tools">
        <button className="md3-font-step" aria-label="减小字号" title="减小字号" onClick={() => onFontStep?.(-1)}>A<small>−</small></button>
        <button className="md3-font-step" aria-label="增大字号" title="增大字号" onClick={() => onFontStep?.(1)}>A<small>+</small></button>
        <span className="md3-bb-fontsize" aria-hidden="true">{fontSize}</span>
        <span className="md3-bb-sep" aria-hidden="true" />
        <button className="md3-pill" aria-label="目录" onClick={onToggleToc}><Icon name="list" width={15} height={15} /><span>目录</span></button>
        <button className="md3-pill" aria-label="阅读设置" onClick={onToggleSettings}><Icon name="settings" width={15} height={15} /><span>设置</span></button>
        <button className="md3-pill md3-bb-fullscreen" aria-label={isFullscreen ? '退出全屏' : '全屏阅读'} onClick={onToggleFullscreen}><Icon name="expand" width={15} height={15} /><span>全屏</span></button>
      </div>
    </footer>
  }
  return <footer className="md3-bottombar" data-testid="reader-bottombar">
    <div className="md3-actions-row">
      <button className="md3-pill" aria-label="目录" onClick={onToggleToc}><Icon name="list" /><span>目录</span></button>
      <button className="md3-pill" aria-label="搜索本书" title="在已缓存的章节正文里搜索关键词" onClick={onBookSearch}><Icon name="search" /><span>搜书</span></button>
      <button className="md3-pill" aria-label={`笔记（${notesCount}）`} onClick={onToggleNotes}><Icon name="edit" /><span>笔记{notesCount > 0 ? ` ${notesCount}` : ''}</span></button>
      <button className={`md3-pill${ttsActive ? ' is-active' : ''}`} aria-label="朗读" onClick={onToggleTts}><Icon name="volume2" /><span>朗读</span></button>
      <button className="md3-pill" aria-label="阅读设置" onClick={onToggleSettings}><Icon name="settings" /><span>设置</span></button>
    </div>
  </footer>
}
