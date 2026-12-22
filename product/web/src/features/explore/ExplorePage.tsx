import React, { useEffect, useMemo, useRef, useState } from 'react'
import { type ExploreTab, type SearchResult, type SourceSummary, sourceLogin, explore } from '../../lib/api'
import { Icon } from '../../icons'
import { Select } from '../../components/Select'
import { filterByGroup, sourceGroups, UNGROUPED } from '../../lib/exploreGroups'
import { labelExploreTabs } from '../../lib/exploreLabel'
import { sanitizeImageUrl } from '../../lib/sourceImport'
import { DeferredCover } from '../../components/Cover'

export interface ExplorePageProps {
  onOpen: (book: SearchResult) => Promise<void>
}

/**
 * 卡片副标题：只拼真有的那几项。
 *
 * 源站的列表页常把「没有」写成符号而不是留空 —— 00小说网实测 `lastChapter` 返回的就是
 * 一个「•」，于是每张卡下面都挂着一行孤零零的圆点（用户看到的不是"没信息"，是"乱码"）。
 * 纯标点/占位串一律当没有；三样都没有就整行不渲染。
 */
export function exploreMeta(...parts: Array<string | number | undefined | null>): string {
  return parts
    .map(part => (part === undefined || part === null ? '' : String(part).trim()))
    .filter(part => part !== '' && !/^[·•・.,;:\-–—_~|\s]+$/.test(part))
    .join(' · ')
}

/** 「发现」页：读取书源的 exploreUrl 分栏，按 Legado 语义列出推荐书籍。 */
export function ExplorePage({ onOpen }: ExplorePageProps) {
  const [sources, setSources] = useState<SourceSummary[]>([])
  const [sourcesLoading, setSourcesLoading] = useState(true)
  const [sourcesFailed, setSourcesFailed] = useState(false)
  const [sourcesTry, setSourcesTry] = useState(0)
  const [sourceId, setSourceId] = useState('')
  const [tabs, setTabs] = useState<ExploreTab[]>([])
  const [tab, setTab] = useState<ExploreTab | null>(null)
  const [tabsSourceId, setTabsSourceId] = useState('')
  const [tabsLoading, setTabsLoading] = useState(false)
  const [tabsError, setTabsError] = useState('')
  const [tabsTry, setTabsTry] = useState(0)
  const [tabsExpanded, setTabsExpanded] = useState(false)
  const [books, setBooks] = useState<SearchResult[]>([])
  const [booksLoading, setBooksLoading] = useState(false)
  const [booksError, setBooksError] = useState('')
  const [booksTry, setBooksTry] = useState(0)
  const [emptyMessage, setEmptyMessage] = useState('')
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState('')
  const [opening, setOpening] = useState('')
  const [openError, setOpenError] = useState('')
  const openingRef = useRef(false)
  const sourceIdRef = useRef('')
  const moreAbortRef = useRef<AbortController | null>(null)
  const viewRef = useRef('')
  viewRef.current = `${sourceId}\n${tab?.url ?? ''}`
  sourceIdRef.current = sourceId
  const [group, setGroup] = useState('')
  const cancelLoadMore = () => {
    moreAbortRef.current?.abort()
    moreAbortRef.current = null
  }
  const resetSourceView = (nextSourceId: string) => {
    cancelLoadMore()
    setTabs([])
    setTab(null)
    setTabsSourceId('')
    setTabsLoading(!!nextSourceId)
    setTabsError('')
    setTabsExpanded(false)
    setBooks([])
    setBooksLoading(false)
    setBooksError('')
    setEmptyMessage('')
    setOpenError('')
    setMoreError('')
    setPage(1)
    setHasMore(true)
    setLoadingMore(false)
  }
  // 「发现页书源也能按照分组搜索」：分组词汇与「书源」页共用同一套规则与「未分组」约定。
  const groupStats = useMemo(() => sourceGroups(sources), [sources])
  const pickable = useMemo(() => filterByGroup(sources, group), [sources, group])
  const chooseGroup = (next: string) => {
    setGroup(next)
    const list = filterByGroup(sources, next)
    const nextSourceId = list.some(item => item.id === sourceId) ? sourceId : (list[0]?.id ?? '')
    if (!list.some(item => item.id === sourceId)) setSourceId(list[0]?.id ?? '')
    if (nextSourceId !== sourceId) resetSourceView(nextSourceId)
  }
  // 分栏名清洗（去 emoji 与花饰）与重名编号都在 `lib/exploreLabel.ts`，判据在 `ExploreLabel.test.ts`
  const labelledTabs = useMemo(() => labelExploreTabs(tabs), [tabs])
  const activeLabel = labelledTabs.find(item => item.url === tab?.url)?.label ?? '发现'

  useEffect(() => {
    let cancelled = false
    setSourcesLoading(true)
    setSourcesFailed(false)
    void explore.listSources().then(list => {
      if (cancelled) return
      setSources(list)
      setSourcesFailed(false)
      setSourcesLoading(false)
      const current = sourceIdRef.current
      const next = list.some(item => item.id === current) ? current : (list[0]?.id || '')
      if (next !== current) {
        resetSourceView(next)
        setSourceId(next)
      }
    }).catch(() => {
      if (cancelled) return
      setSourcesFailed(true)
      setSourcesLoading(false)
    })
    return () => { cancelled = true }
  }, [sourcesTry])

  useEffect(() => {
    if (!sourceId) return
    let cancelled = false
    const controller = new AbortController()
    // 聚合源的 exploreUrl 本身就是一段 JS，给到 45 秒，避免误杀。
    const timer = setTimeout(() => controller.abort(), 45000)
    resetSourceView(sourceId)
    void explore.tabs(sourceId, controller.signal).then(list => {
      if (cancelled) return
      setTabs(list)
      setTab(list[0] ?? null)
      setTabsSourceId(sourceId)
      setTabsLoading(false)
      if (list.length) setBooksLoading(true)
      else setEmptyMessage('这本书源没有配置发现页（exploreUrl）。')
    }).catch(error => {
      if (cancelled) return
      setTabsLoading(false)
      setTabsError(controller.signal.aborted ? '发现页配置读取超时，换个书源试试。' : String(error instanceof Error ? error.message : error || '发现页解析失败'))
    }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [sourceId, tabsTry])

  useEffect(() => {
    if (!sourceId || !tab || tabsSourceId !== sourceId) return
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25000)
    const url = tab.url
    setBooks([])
    setBooksError('')
    setEmptyMessage('')
    setOpenError('')
    setMoreError('')
    setBooksLoading(true)
    setPage(1)
    setHasMore(true)
    setLoadingMore(false)
    void explore.run(sourceId, url, 1, controller.signal).then(async list => {
      if (cancelled) return
      if (list.length) {
        setBooks(list)
        setHasMore(true)
        setBooksLoading(false)
        return
      }
      setHasMore(false)
      if (!url.startsWith('http')) {
        setEmptyMessage('这个分栏没有返回书籍（它的地址由书源脚本生成，无法判断是否需要登录）。')
        setBooksLoading(false)
        return
      }
      // 匿名请求 0 本既可能是真没内容，也可能是缺凭据；保持 loading 直到查清，避免先闪空态。
      let message = '这个分栏没有返回书籍，换一个试试。'
      try {
        const credential = await sourceLogin.credential(sourceId, url, controller.signal)
        if (cancelled) return
        message = credential.has
          ? `这一栏返回 0 本：${credential.domain} 上已有凭据，可能是站点自己没内容或该书源规则不匹配。`
          : `这一栏需要登录：${credential.domain} 上还没有凭据。到书源的「登录」里用真浏览器登录或粘贴 Cookie 后再试。`
      } catch {
        if (cancelled) return
        if (controller.signal.aborted) {
          setBooksLoading(false)
          setBooksError('这本书源 25 秒内没有响应，换个书源或分栏再试。')
          return
        }
        // 查不到凭据状态时退回通用空态提示。
      }
      if (cancelled) return
      setEmptyMessage(message)
      setBooksLoading(false)
    }).catch(error => {
      if (cancelled) return
      setBooksLoading(false)
      setBooksError(controller.signal.aborted ? '这本书源 25 秒内没有响应，换个书源或分栏再试。' : String(error instanceof Error ? error.message : error || '发现页取书失败'))
    }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [sourceId, tab, tabsSourceId, booksTry])

  const coverOf = (book: SearchResult) => sanitizeImageUrl(book.coverUrl)

  const selectTab = (next: ExploreTab) => {
    if (next.url === tab?.url) return
    cancelLoadMore()
    setTab(next)
    setBooks([])
    setBooksError('')
    setEmptyMessage('')
    setOpenError('')
    setMoreError('')
    setBooksLoading(true)
    setPage(1)
    setHasMore(true)
    setLoadingMore(false)
  }

  const changeSource = (next: string) => {
    if (next === sourceId) return
    setSourceId(next)
    resetSourceView(next)
  }

  const open = async (book: SearchResult) => {
    if (openingRef.current) return
    openingRef.current = true
    const view = viewRef.current
    setOpening(`${book.sourceId}::${book.bookUrl}`)
    setOpenError('')
    try {
      await onOpen(book)
    } catch (error) {
      if (viewRef.current === view) setOpenError(error instanceof Error ? error.message : '这本书打不开')
    } finally {
      openingRef.current = false
      setOpening('')
    }
  }

  // 发现页支持 {{page}} 翻页：下一页按 bookUrl 去重后追加；返回空或整页都是重复即判定到底。
  const loadMore = async () => {
    if (!sourceId || !tab || loadingMore || !hasMore || tab.supportsPaging === false) return
    const view = `${sourceId}\n${tab.url}`
    setLoadingMore(true)
    setMoreError('')
    const next = page + 1
    moreAbortRef.current?.abort()
    const controller = new AbortController()
    moreAbortRef.current = controller
    const timer = setTimeout(() => controller.abort(), 25000)
    try {
      const list = await explore.run(sourceId, tab.url, next, controller.signal)
      if (viewRef.current !== view || moreAbortRef.current !== controller) return
      const seen = new Set(books.map(item => item.bookUrl))
      const added = list.filter(item => !seen.has(item.bookUrl))
      if (added.length > 0) setBooks(prev => {
        const dedup = new Set(prev.map(item => item.bookUrl))
        return [...prev, ...list.filter(item => !dedup.has(item.bookUrl))]
      })
      if (list.length === 0 || added.length === 0) setHasMore(false)
      else setPage(next)
    } catch {
      if (viewRef.current === view && moreAbortRef.current === controller) setMoreError('这一页没取到，可以再点一次「加载更多」')
    } finally {
      clearTimeout(timer)
      if (moreAbortRef.current === controller) {
        moreAbortRef.current = null
        if (viewRef.current === view) setLoadingMore(false)
      }
    }
  }

  useEffect(() => () => moreAbortRef.current?.abort(), [])

  const loading = sourcesLoading || tabsLoading || booksLoading || (!!sourceId && tabsSourceId !== sourceId && !tabsError && !emptyMessage)
  const sourcePlaceholder = sourcesLoading ? '加载中…' : sourcesFailed ? '书源列表没取到' : sources.length ? (pickable.length ? '按名称或分组搜书源' : '这个分组里没有书源') : '没有可用的发现页书源'

  return (
    <main className="explore-page">
      <header className="explore-header">
        <div>
          <h1>发现</h1>
        </div>
        <div className="explore-source-picker">
          <span>搜书源</span>
          {groupStats.groups.length > 0 && (
            <Select
              className="explore-group-select"
              ariaLabel="按分组筛选发现页书源"
              value={group}
              onChange={chooseGroup}
              options={[
                { value: '', label: `全部分组 (${sources.length})` },
                ...groupStats.groups.map(([name, count]) => ({ value: name, label: `${name} (${count})` })),
                { value: UNGROUPED, label: `未分组 (${groupStats.ungrouped})` },
              ]}
            />
          )}
          <Select
            ariaLabel="搜索并选择发现页书源"
            placeholder={sourcePlaceholder}
            value={sourceId}
            onChange={changeSource}
            searchable
            options={pickable.map(item => ({ value: item.id, label: item.name, hint: item.group?.trim() || undefined }))}
          />
          <small className="explore-source-count">
            {sourcesFailed ? '没取到书源列表' : `${group ? `${pickable.length} / ${sources.length}` : sources.length} 个书源配了发现页`}
          </small>
        </div>
      </header>

      {tabs.length > 0 && tabsSourceId === sourceId && (
        <div className="explore-tabs-row">
          <nav className={tabsExpanded ? 'explore-tabs expanded' : 'explore-tabs'} aria-label="发现分栏">
            {(tabsExpanded ? labelledTabs : labelledTabs.slice(0, 22)).map(item => (
              <button
                key={`${item.title}::${item.url}`}
                type="button"
                className={tab?.url === item.url ? 'explore-tab active' : 'explore-tab'}
                onClick={() => selectTab(item)}
              >
                {item.label}
              </button>
            ))}
            {tabs.length > 22 && (
              <button
                type="button"
                className="explore-tab explore-tabs-toggle"
                aria-expanded={tabsExpanded}
                onClick={() => setTabsExpanded(value => !value)}
              >
                {tabsExpanded ? '收起' : `全部 ${tabs.length}`}
              </button>
            )}
          </nav>
          {books.length > 0 && <small className="explore-tab-count">{books.length} 本书</small>}
        </div>
      )}

      {sourcesFailed && (
        <div className="explore-message explore-error" role="alert">
          <span>书源列表读取失败。</span>
          <button type="button" className="subtle-button" onClick={() => setSourcesTry(value => value + 1)}>重试</button>
        </div>
      )}
      {!sourcesLoading && !sourcesFailed && !sourceId && (
        <p className="explore-message">{sources.length ? '这个分组里没有书源。' : '没有可用的发现页书源。'}</p>
      )}
      {tabsError && (
        <div className="explore-message explore-error" role="alert">
          <span>{tabsError}</span>
          <button type="button" className="subtle-button" onClick={() => setTabsTry(value => value + 1)}>重试</button>
        </div>
      )}
      {!!sourceId && emptyMessage && tabsSourceId === sourceId && <p className="explore-message">{emptyMessage}</p>}
      {!!sourceId && booksError && tabsSourceId === sourceId && (
        <div className="explore-message explore-error" role="alert">
          <span>{booksError}</span>
          <button type="button" className="subtle-button" onClick={() => setBooksTry(value => value + 1)}>重试</button>
        </div>
      )}

      {books.length > 0 && tabsSourceId === sourceId && (
        <section className="explore-results">
          <header><h2>{activeLabel}</h2></header>
          {openError && <p className="explore-error explore-inline-error" role="alert">{openError}</p>}
          <div className="explore-grid">
            {books.map((book, index) => {
              const meta = exploreMeta(book.kind, book.wordCount, book.lastChapter)
              const openKey = `${book.sourceId}::${book.bookUrl}`
              return (
              <button
                type="button"
                key={`${openKey}::${index}`}
                className="explore-card"
                disabled={!!opening}
                aria-busy={opening === openKey}
                onClick={() => void open(book)}
              >
                <span className="explore-cover">
                  <DeferredCover cover={coverOf(book) ?? null} name={book.name} author={book.author} referer={book.sourceId} />
                </span>
                <strong title={book.name}>{book.name}</strong>
                <small>{book.author || '未知作者'}</small>
                {meta && (
                  <small>{meta}</small>
                )}
              </button>
              )
            })}
          </div>
          {moreError && <p className="explore-error explore-inline-error" role="alert">{moreError}</p>}
          {tab?.supportsPaging !== false && hasMore && (
            <div className="explore-more-row">
              <button type="button" className="ghost-button" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            </div>
          )}
        </section>
      )}

      {loading && (
        <div className="explore-loading"><Icon name="refresh" /><span>正在读取发现页…</span></div>
      )}
    </main>
  )
}
