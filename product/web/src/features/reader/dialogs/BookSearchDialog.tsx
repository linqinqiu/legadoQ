import { useEffect, useMemo, useRef, useState } from 'react'
import { type BookSearchHit, bookSearch } from '../../../lib/api'
import { useEscapeClose } from '../../../lib/useEscapeClose'
import { useFocusTrap } from '../../../lib/useFocusTrap'
import {
  filterBookSearchHits,
  readBookSearchScope,
  writeBookSearchScope,
  type BookSearchScope,
} from '../bookSearchScope'
import { splitByTerm } from '../searchTerm'

/**
 * 本书正文检索（搜索本书 feature，2026-10）：在**已离线缓存**的章节正文里按关键词找命中。
 *
 * 为什么要强调「已缓存」：正文不在本地库时不落盘，检索只能扫 `book_content_cache`
 * 里这本书缓存到的章节；没缓存的自然搜不到。前端这里如实提示，不假装全文检索引擎。
 *
 * 复用既有的 `.overlay-backdrop` + `.dialog-shell.size-m` + `.dialog-head` 一档外壳
 * （UiContract 要求几何走这一档，不另写），只新增内容样式，不新增令牌。
 */
export function BookSearchDialog({ sourceId, bookUrl, currentChapterIndex, onJump, onClose }: {
  sourceId: string
  bookUrl: string
  currentChapterIndex: number
  /** 跳到命中处：调用方负责切章、滚到那一段并高亮；term 是这次检索的关键词。 */
  onJump: (hit: BookSearchHit, term: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [allResults, setAllResults] = useState<BookSearchHit[]>([])
  const [scope, setScope] = useState<BookSearchScope>(() => readBookSearchScope())
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  useFocusTrap(shellRef)

  // 打开即聚焦。
  useEffect(() => { inputRef.current?.focus() }, [])
  // Esc 关闭（统一走项目那套 useEscapeClose，UiContract 判据盯着这个 token）。
  useEscapeClose(onClose)

  // 输入防抖后检索；空词不查。
  const debounced = useMemo(() => query.trim(), [query])
  /**
   * 每章命中几处：同一章回多条时要标「第 k 处」，否则列表里几行长得一模一样。
   * 章节内顺序由后端保证（按出现位置），这里只数序号。
   */
  const results = useMemo(
    () => filterBookSearchHits(allResults, scope, currentChapterIndex),
    [allResults, scope, currentChapterIndex],
  )
  const ordinals = useMemo(() => {
    const seen = new Map<number, number>()
    return results.map(hit => {
      const next = (seen.get(hit.chapterIndex) ?? 0) + 1
      seen.set(hit.chapterIndex, next)
      return next
    })
  }, [results])
  const perChapter = useMemo(() => {
    const counts = new Map<number, number>()
    for (const hit of results) counts.set(hit.chapterIndex, (counts.get(hit.chapterIndex) ?? 0) + 1)
    return counts
  }, [results])
  useEffect(() => {
    if (!debounced) { setAllResults([]); setDone(false); setLoading(false); return }
    // 输入变了就把上一发的搜索中止掉：旧结果晚到不能盖回新词（之前的注释说了竞态守卫，代码却没做）。
    const controller = new AbortController()
    const handle = window.setTimeout(async () => {
      setLoading(true)
      try {
        const hits = await bookSearch.run(sourceId, bookUrl, debounced, controller.signal)
        // 仅当这次的结果对应最新一次输入时才落状态（避免竞态把旧结果盖回新词）。
        if (controller.signal.aborted) return
        setAllResults(hits)
        setDone(true)
      } catch {
        if (controller.signal.aborted) return
        setAllResults([])
        setDone(true)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 300)
    return () => { window.clearTimeout(handle); controller.abort() }
  }, [debounced, sourceId, bookUrl])

  const chooseScope = (next: BookSearchScope) => {
    setScope(next)
    writeBookSearchScope(next)
  }

  return (
    <div className="overlay-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="搜索本书">
      <div
        ref={shellRef}
        className="dialog-shell size-m reader-book-search" onClick={event => event.stopPropagation()}>
        <header className="dialog-head">
          <h2>搜索本书</h2>
          <small>只在已离线缓存的章节正文里检索；没缓存的章节搜不到。</small>
        </header>
        <div className="reader-book-search-body">
          <div className="reader-book-search-input">
            <input
              ref={inputRef}
              type="search"
              value={query}
              placeholder="输入关键词，回车或停顿即检索"
              onChange={event => setQuery(event.target.value)}
            />
          </div>
          <div className="reader-book-search-scopes" role="group" aria-label="检索范围">
            <button
              type="button"
              className={`reader-book-search-scope${scope === 'all' ? ' is-active' : ''}`}
              aria-pressed={scope === 'all'}
              onClick={() => chooseScope('all')}
            >
              全书
            </button>
            <button
              type="button"
              className={`reader-book-search-scope${scope === 'chapter' ? ' is-active' : ''}`}
              aria-pressed={scope === 'chapter'}
              disabled={currentChapterIndex < 0}
              onClick={() => chooseScope('chapter')}
            >
              当前章
            </button>
          </div>
          {loading && <p className="reader-book-search-status">检索中…</p>}
          {!loading && done && results.length > 0 && (
            <p className="reader-book-search-status">
              {scope === 'chapter' ? '当前章' : '全书'}共 {results.length} 处命中（每章最多 5 处）。
            </p>
          )}
          {!loading && done && results.length === 0 && (
            <p className="reader-book-search-status">
              {scope === 'chapter' ? '当前章没有命中。' : '没有命中。'}可能这一章还没缓存，或换个词试试。
            </p>
          )}
          {!debounced && <p className="reader-book-search-status">输入关键词开始检索。</p>}
          <ul className="reader-book-search-list">
            {results.map((hit, index) => (
              <li key={`${hit.chapterUrl}-${hit.offset}`} className="reader-book-search-item">
                <button type="button" className="reader-book-search-main" onClick={() => onJump(hit, debounced)}>
                  <span className="reader-book-search-chapter">
                    第 {hit.chapterIndex + 1} 章 · {hit.title || '（无标题）'}
                    {(perChapter.get(hit.chapterIndex) ?? 0) > 1 ? ` · 第 ${ordinals[index]} 处` : ''}
                  </span>
                  <span className="reader-book-search-snippet">
                    {splitByTerm(hit.snippet, debounced).map((chunk, chunkIndex) => chunk.hit
                      ? <mark key={chunkIndex} className="reader-search-hit">{chunk.text}</mark>
                      : <span key={chunkIndex}>{chunk.text}</span>)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
