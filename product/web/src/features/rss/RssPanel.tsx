import React, { useEffect, useMemo, useRef, useState } from 'react'
import { type ExploreTab, type RssArticle, type RssSourceSummary, rss } from '../../lib/api'
import { Icon } from '../../icons'
import { useEscapeClose } from '../../lib/useEscapeClose'
import { Notice } from '../../components/Notice'
import { EmptyGuide } from '../../components/EmptyGuide'
import { Select } from '../../components/Select'
import { exploreLabel } from '../../lib/exploreLabel'
import { rssContentImageUrl, rssImageSrc } from '../../lib/rssImage'
import {
  clampRssPage,
  filterRssSources,
  RSS_SOURCE_PAGE_SIZE,
  rssPageCount,
  rssPageSlice,
  rssSourceGroups,
  type RssSourceSort,
} from './rssSourceList'

/**
 * 「订阅」页的主体：手机 Legado「订阅」页那一栏（`rssSources.json`），即要**读**的 RSS 源。
 *
 * 书源订阅（远程书源 JSON 直链，上游 `RuleSub`）不在这张页里 —— 它的产物是书源，
 * 在「书源」页的「订阅地址」档（`sources/SourceSubscriptionPanel.tsx`）。
 */
export function RssPanel({ onOpenBackup }: { onOpenBackup: () => void }) {
  const [sources, setSources] = useState<RssSourceSummary[]>([])
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  /**
   * 默认只看"配了列表规则、真能读出文章"的那批。
   *
   * 依据是普查（tools/verify/rss-census.mjs + 读库核对字段名）：本机 176 条 RSS 源里
   * 只有 65 条带非空 `ruleArticles`，16 条真能出文章。剩下 111 条不是"我们解析不了"，
   * 是手机那侧本来就没给它们配列表规则 —— 在 App 上它们也只能打开原页。
   * 让 111 条读不出东西的行占满列表，用户滚两屏就得出"这功能坏了"的结论；
   * 所以默认收起来，但**不删数据**，勾一下就能看见（它们是可以自己补规则的模板）。
   */
  const [onlyReadable, setOnlyReadable] = useState(true)
  const [sort, setSort] = useState<RssSourceSort>('default')
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [pendingRemove, setPendingRemove] = useState('')
  const [opened, setOpened] = useState<RssSourceSummary | null>(null)
  const [article, setArticle] = useState<RssArticle | null>(null)
  const [importing, setImporting] = useState(false)
  const [importText, setImportText] = useState('')
  /**
   * 第一份列表到手之前不许说"还没有 RSS 订阅源"。
   * 本机有 178 条，但负载下这一屏会先闪一张空态卡 —— 那就是把"还没载入完"
   * 渲染成"你一条都没有"（书架分组那条 `.catch(() => [])` 是同一个病，见能力波 v27）。
   */
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const loadedRef = useRef(false)
  const requestRef = useRef(0)
  const importRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const request = ++requestRef.current
    setLoading(true)
    setLoadError('')
    // 首屏立即取；之后的搜索输入停顿 250ms 再发，避免边打边请求。旧响应与旧请求一起作废。
    const timer = setTimeout(() => {
      void rss.list(query, controller.signal).then(list => {
        if (controller.signal.aborted || request !== requestRef.current) return
        loadedRef.current = true
        setSources(list)
        setLoaded(true)
        setLoading(false)
      }).catch(error => {
        if (controller.signal.aborted || request !== requestRef.current) return
        setLoadError(error instanceof Error ? error.message : '无法载入订阅源')
        setLoading(false)
      })
    }, loadedRef.current ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, retry])

  const groups = useMemo(() => rssSourceGroups(sources), [sources])

  const readableCount = useMemo(() => sources.filter(item => item.hasListRule).length, [sources])
  const visible = useMemo(
    () => filterRssSources(sources, { query, group, onlyReadable, sort }),
    [sources, query, group, onlyReadable, sort],
  )
  const totalPages = rssPageCount(visible.length)
  const currentPage = clampRssPage(page, visible.length)
  const pageSources = rssPageSlice(visible, page)
  const hasSearch = query.trim() !== ''
  const isEmptyLibrary = loaded && !loading && !loadError && sources.length === 0 && !hasSearch
  const noMatch = loaded && !loading && !loadError && visible.length === 0 && !isEmptyLibrary
  const groupRows = group && !groups.some(([name]) => name === group)
    ? [...groups, [group, 0] as [string, number]]
    : groups

  const reload = () => setRetry(value => value + 1)
  const clearFilters = () => {
    setQuery('')
    setGroup('')
    setOnlyReadable(false)
    setPage(1)
  }

  const toggle = async (item: RssSourceSummary) => {
    if (busy) return
    const next = !item.enabled
    setBusy(item.sourceUrl)
    setNotice('')
    // 先翻本地状态，失败时回滚；列表里的“已启用/已停用”就是操作结果。
    setSources(prev => prev.map(source => source.sourceUrl === item.sourceUrl ? { ...source, enabled: next } : source))
    try {
      await rss.setEnabled(item.sourceUrl, next)
      setSources(prev => prev.map(source => source.sourceUrl === item.sourceUrl ? { ...source, enabled: next } : source))
      reload()
    }
    catch (error) {
      setSources(prev => prev.map(source => source.sourceUrl === item.sourceUrl ? { ...source, enabled: item.enabled } : source))
      setNotice(error instanceof Error ? error.message : '启用状态没有更新，请重试')
    }
    finally { setBusy('') }
  }

  const remove = async (item: RssSourceSummary) => {
    if (busy) return
    setBusy(item.sourceUrl)
    setNotice('')
    try {
      await rss.remove(item.sourceUrl)
      setSources(prev => prev.filter(source => source.sourceUrl !== item.sourceUrl))
      setPendingRemove('')
      setNotice(`已删除订阅源「${item.name}」。`)
      reload()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : `没有删掉「${item.name}」，请重试`)
    }
    finally { setBusy('') }
  }

  const openImport = () => {
    setImporting(true)
    window.setTimeout(() => importRef.current?.focus(), 0)
  }

  const submitImport = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    const raw = importText.trim()
    if (!raw) {
      setNotice('先粘贴要导入的 RSS 订阅源 JSON。')
      return
    }
    let payloads: string[]
    try {
      const parsed: unknown = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      payloads = list.map(item => JSON.stringify(item))
    } catch {
      setNotice('粘贴的内容不是合法 JSON：可以是单个 RSS 源对象，也可以是数组')
      return
    }
    setBusy('import')
    setNotice('')
    try {
      const result = await rss.add(payloads)
      setNotice(`导入完成：新增 ${result.imported}，更新 ${result.updated}${result.errors.length ? `，失败 ${result.errors.length} 项（${result.errors[0]}）` : ''}`)
      setImportText('')
      setImporting(false)
      reload()
    } catch (error) { setNotice(error instanceof Error ? error.message : '没有导入成功，检查 JSON 内容后重试') }
    finally { setBusy('') }
  }

  if (opened) {
    return <RssArticles source={opened} onBack={() => setOpened(null)} onOpenArticle={setArticle} article={article} />
  }

  return (
    <section className="subscription-panel rss-panel">
      <header>
        <div>
          <h2>RSS 订阅源</h2>
          <p>备份包里的 <code>rssSources.json</code> 会直接恢复到这张列表；条目是现取上游站点的，源站挂了会在这一行直说取不到。</p>
        </div>
        <button type="button" className="subtle-button" onClick={() => (importing ? setImporting(false) : openImport())}>{importing ? '收起' : '粘贴 JSON 添加'}</button>
      </header>
      {importing && (
        <form className="rss-import" onSubmit={submitImport}>
          <label className="rss-import-label" htmlFor="rss-import-json">RSS 订阅源 JSON</label>
          <textarea
            id="rss-import-json"
            ref={importRef}
            value={importText}
            onChange={event => setImportText(event.target.value)}
            placeholder={'[{"sourceUrl":"https://example.com","sourceName":"示例","ruleArticles":"…","ruleTitle":"…"}]'}
            rows={6}
          />
          <button type="submit" className="primary-button" disabled={!!busy}>
            {busy === 'import' ? '导入中…' : '导入这批订阅源'}
          </button>
        </form>
      )}
      {(sources.length > 0 || hasSearch || group) && (
        <div className="rss-filter">
          <input
            type="search"
            value={query}
            onChange={event => { setQuery(event.target.value); setPage(1) }}
            placeholder="搜索订阅源名称或地址"
            aria-label="搜索订阅源"
          />
          {groupRows.length > 0 && (
            <Select
              ariaLabel="按分组筛选订阅源"
              value={group}
              onChange={value => { setGroup(value); setPage(1) }}
              placeholder="全部分组"
              options={[
                { value: '', label: `全部分组（${sources.length}）` },
                ...groupRows.map(([name, count]) => ({ value: name, label: `${name}（${count}）` })),
              ]}
            />
          )}
          <span className="rss-sort-label">排序</span>
          <Select
            ariaLabel="RSS 订阅源排序"
            value={sort}
            onChange={value => { setSort(value as RssSourceSort); setPage(1) }}
            options={[
              { value: 'default', label: '默认顺序' },
              { value: 'name', label: '按名称' },
              { value: 'group', label: '按分组' },
              { value: 'enabled', label: '启用优先' },
            ]}
          />
          {/* 默认收掉"没配列表规则"的那批：它们不是坏源——标准 RSS/Atom 会自动直解，其余才真的只能开原页 */}
          {sources.length > readableCount && (
            <label className="rss-readable-toggle" title="没配 ruleArticles 的源：标准 RSS/Atom 订阅会自动直解列目，其他源只能打开原页；默认先收起来">
              <input
                type="checkbox"
                checked={onlyReadable}
                onChange={event => { setOnlyReadable(event.target.checked); setPage(1) }}
              />
              只看能读的（{readableCount} / {sources.length}）
            </label>
          )}
        </div>
      )}
      <Notice text={notice} />
      {loadError && (
        <div className="rss-load-error" role="alert">
          <Notice text={loadError} />
          <button type="button" className="subtle-button" onClick={reload}>重试</button>
        </div>
      )}
      {loading && loaded && (
        <p className="rss-list-status" role="status" aria-live="polite">
          <Icon name="refresh" />正在更新订阅源…
        </p>
      )}
      <div className="subscription-list" id="rss-source-list" aria-busy={loading}>
        {!loaded && loading && (
          <div className="explore-loading" role="status">
            <Icon name="refresh" />
            <span>正在读取订阅源…</span>
          </div>
        )}
        {isEmptyLibrary && (
          <EmptyGuide
            icon="rss"
            title="还没有 RSS 订阅源"
            body={<>这张列表对应 Legado「订阅」页那一栏（备份包里的 <code>rssSources.json</code>）。源存在本机，条目要现取上游站点。</>}
            actions={[
              { label: '粘贴 RSS JSON 添加', onClick: openImport, primary: true, icon: 'plus' },
              { label: '去导入备份包', onClick: () => onOpenBackup(), icon: 'importFile' },
            ]}
          />
        )}
        {noMatch && (
          <p className="rss-no-match" role="status">
            {hasSearch ? `没有找到与「${query.trim()}」匹配的订阅源。` : '当前筛选条件下没有订阅源。'}
            {(hasSearch || group || !onlyReadable) && (
              <button type="button" className="link-button" onClick={clearFilters}>清空筛选</button>
            )}
            {onlyReadable && readableCount < sources.length && (
              <button type="button" className="link-button" onClick={() => { setOnlyReadable(false); setPage(1) }}>
                连没写列表规则的 {sources.length - readableCount} 条一起看
              </button>
            )}
          </p>
        )}
        {pageSources.map(item => {
          const confirming = pendingRemove === item.sourceUrl
          const rowBusy = busy === item.sourceUrl
          return (
            <article key={item.sourceUrl} className={item.enabled ? '' : 'rss-source-off'}>
              <button type="button" className="rss-source-main" onClick={() => setOpened(item)}>
                <strong>{item.name}</strong>
                <small>{item.sourceUrl}</small>
                {(item.group || !item.hasListRule) && (
                  <span className="rss-source-tags">
                    {item.group && item.group.split(',').map(name => <em key={name}>{name}</em>)}
                    {!item.hasListRule && <em className="rss-warn">没写列表规则（标准 RSS/Atom 自动直解）</em>}
                  </span>
                )}
              </button>
              <div className="subscription-actions">
                {confirming ? (
                  <>
                    <span className="rss-remove-hint">删除后不可恢复</span>
                    <button type="button" className="subtle-button" disabled={!!busy} onClick={() => setPendingRemove('')}>取消</button>
                    <button type="button" className="danger-button" disabled={!!busy} onClick={() => void remove(item)}>
                      {rowBusy ? '删除中…' : '确认删除'}
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="subtle-button" onClick={() => void toggle(item)} disabled={!!busy}>{item.enabled ? '已启用' : '已停用'}</button>
                    <button
                      type="button"
                      className="shelf-remove"
                      aria-label={`删除订阅源 ${item.name}`}
                      onClick={() => setPendingRemove(item.sourceUrl)}
                      disabled={!!busy}
                    >
                      <Icon name="close" />
                    </button>
                  </>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {loaded && visible.length > 0 && (
        <footer className="rss-list-foot">
          <span className="rss-list-count">共 {visible.length} 个订阅源</span>
          {totalPages > 1 && (
            <nav className="rss-pager" aria-label="RSS 订阅源分页">
              <button
                type="button"
                className="subtle-button"
                disabled={currentPage <= 1 || loading}
                onClick={() => setPage(currentPage - 1)}
              >
                <Icon name="arrowLeft" />上一页
              </button>
              <span className="rss-pager-status" aria-live="polite">第 {currentPage} / {totalPages} 页</span>
              <button
                type="button"
                className="subtle-button"
                disabled={currentPage >= totalPages || loading}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页<Icon name="arrowRight" />
              </button>
            </nav>
          )}
        </footer>
      )}
    </section>
  )
}

/** 一个 RSS 源的栏目 + 文章列表（对应上游 `RssSortActivity` 与 `RssArticlesFragment`）。 */
function RssArticles({ source, onBack, onOpenArticle, article }: {
  source: RssSourceSummary
  onBack: () => void
  onOpenArticle: (item: RssArticle | null) => void
  article: RssArticle | null
}) {
  const [tabs, setTabs] = useState<ExploreTab[]>([])
  const [tab, setTab] = useState<ExploreTab | null>(null)
  const [articles, setArticles] = useState<RssArticle[]>([])
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [message, setMessage] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 45000)
    setStatus('loading')
    setMessage('')
    void rss.tabs(source.sourceUrl, controller.signal).then(list => {
      if (cancelled) return
      setTabs(list)
      setTab(list[0] ?? null)
      if (!list.length) { setStatus('idle'); setMessage('这个订阅源没有返回栏目。') }
    }).catch(error => {
      if (cancelled) return
      setStatus('failed')
      setMessage(controller.signal.aborted ? '读取栏目超时（有的源整段栏目由脚本生成，会慢）。' : String(error instanceof Error ? error.message : '栏目读取失败'))
    }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [source.sourceUrl])

  useEffect(() => {
    if (!tab) return
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    setStatus('loading')
    setMessage('')
    setPage(1)
    setArticles([])
    void rss.articles(source.sourceUrl, tab.url, 1, controller.signal).then(list => {
      if (cancelled) return
      setArticles(list)
      setHasMore(list.length > 0)
      setStatus('ready')
      if (!list.length) setMessage('这一栏没有返回文章。')
    }).catch(error => {
      if (cancelled) return
      setStatus('failed')
      setMessage(controller.signal.aborted ? '这一栏 30 秒内没有响应，换个栏目试试。' : String(error instanceof Error ? error.message : '取文章失败'))
    }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [source.sourceUrl, tab])

  const loadMore = async () => {
    if (!tab || loadingMore) return
    setLoadingMore(true)
    const next = page + 1
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const list = await rss.articles(source.sourceUrl, tab.url, next, controller.signal)
      const seen = new Set(articles.map(item => item.link || item.title))
      const added = list.filter(item => !seen.has(item.link || item.title))
      if (added.length) setArticles(prev => [...prev, ...added])
      setPage(next)
      if (!list.length || !added.length) setHasMore(false)
    } catch {
      setHasMore(false)
    } finally {
      clearTimeout(timer)
      setLoadingMore(false)
    }
  }

  return (
    <section className="subscription-panel rss-articles">
      <header>
        <div>
          <span className="section-kicker">RSS 订阅</span>
          <h2>{source.name}</h2>
          <p>{source.group || source.sourceUrl}</p>
        </div>
        <button type="button" className="subtle-button" onClick={onBack}><Icon name="arrowLeft" />订阅源</button>
      </header>
      {tabs.length > 1 && (
        <nav className="explore-tabs" aria-label="RSS 栏目">
          {tabs.map(item => (
            <button type="button" key={`${item.title}::${item.url}`} className={tab?.url === item.url ? 'explore-tab active' : 'explore-tab'} onClick={() => setTab(item)}>{exploreLabel(item.title)}</button>
          ))}
        </nav>
      )}
      {message && <p className="explore-message">{message}</p>}
      {status === 'loading' && <div className="explore-loading"><Icon name="refresh" /><span>正在读取文章…</span></div>}
      {articles.length > 0 && (
        <div className="rss-article-list">
          {articles.map((item, index) => (
            <button type="button" key={`${item.link || item.title}::${index}`} className="rss-article" onClick={() => onOpenArticle(item)}>
              {rssImageSrc(item.image, item.link)
                ? <img className="rss-article-image" src={rssImageSrc(item.image, item.link)!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none' }} />
                : null}
              <span className="rss-article-body">
                <strong>{item.title}</strong>
                {item.description && <small>{item.description.slice(0, 160)}</small>}
                {item.pubDate && <em>{item.pubDate}</em>}
              </span>
            </button>
          ))}
        </div>
      )}
      {/* 「下一页」只在服务端判定这一栏吃页码时出现（与发现页同一条判据，见 `PagingRule.kt`） */}
      {hasMore && articles.length > 0 && status === 'ready' && tab?.supportsPaging !== false && (
        <div className="explore-more-row">
          <button type="button" className="ghost-button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? '加载中…' : '下一页'}</button>
        </div>
      )}
      {article && <RssReader source={source} article={article} onClose={() => onOpenArticle(null)} />}
    </section>
  )
}

/**
 * 文章正文。服务端只在源写了 `ruleContent` 时才提取，取不到就退回列表里已有的描述，
 * 并始终给出「打开原页」——RSS 的站点千差万别，不假装我们都能抽干净。
 */
function RssReader({ source, article, onClose }: { source: RssSourceSummary; article: RssArticle; onClose: () => void }) {
  const [content, setContent] = useState('')
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')

  useEscapeClose(onClose)

  useEffect(() => {
    if (!article.link) {
      // 规则没写 ruleLink 的源不少见：条目本身没有可取的地址，只能给摘要 + 原页
      setState('failed')
      setMessage('这一条没有解析出文章地址（ruleLink 为空）。')
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    setState('loading')
    setContent('')
    void rss.content(source.sourceUrl, article.link, article.description ?? '', controller.signal).then(result => {
      if (cancelled) return
      setContent(result.content)
      setState('ready')
    }).catch(error => {
      if (cancelled) return
      setMessage(controller.signal.aborted ? '正文读取超时。' : String(error instanceof Error ? error.message : '正文读取失败'))
      setState('failed')
    }).finally(() => clearTimeout(timer))
    return () => { cancelled = true; clearTimeout(timer); controller.abort() }
  }, [source.sourceUrl, article.link])

  return (
    <div className="overlay-backdrop is-flush" role="presentation" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <article className="dialog-shell size-m rss-reader" role="dialog" aria-modal="true" aria-label={article.title}>
        <header>
          <div>
            <h2>{article.title}</h2>
            <small>{source.name}{article.pubDate ? ` · ${article.pubDate}` : ''}</small>
          </div>
          <button type="button" className="overlay-close" onClick={onClose} aria-label="关闭文章"><Icon name="close" /></button>
        </header>
        {rssImageSrc(article.image, article.link || source.sourceUrl) && <img className="rss-reader-image" src={rssImageSrc(article.image, article.link || source.sourceUrl)!} alt="" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none' }} />}
        {state === 'loading' && <p className="explore-message">正在取正文…</p>}
        {state === 'ready' && content.split(/\n{2,}/).map((paragraph, index) => {
          const image = rssContentImageUrl(paragraph)
          return image
            ? <img key={index} className="rss-reader-image" src={rssImageSrc(image, article.link || source.sourceUrl)!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none' }} />
            : <p key={index}>{paragraph}</p>
        })}
        {state === 'failed' && (
          <>
            <p className="explore-message">{message}</p>
            {article.description && <div className="rss-reader-fallback"><h3>列表里的摘要</h3><p>{article.description}</p></div>}
          </>
        )}
        {article.link && <footer><a href={article.link} target="_blank" rel="noopener noreferrer">打开原页</a></footer>}
      </article>
    </div>
  )
}
