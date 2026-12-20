import { FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { zh } from '../../i18n/zh'
import { BookshelfItem, BookshelfUrlImportResult, SourceSummary, bookshelf } from '../../lib/api'
import { Select } from '../../components/Select'
import { Icon } from '../../icons'
import { toast } from '../../components/Toast'
import { sourcePickerOptions } from '../../lib/sourceOrder'
import { useEscapeClose } from '../../lib/useEscapeClose'
import { useFocusTrap } from '../../lib/useFocusTrap'
import type { SourceCatalogViewStatus } from '../../lib/sourceCatalog'

export function bookshelfImportSourceOptions(sources: SourceSummary[]) {
  const usable = sources.filter(source => source.enabled && source.hasRules !== false)
  return [
    { value: '', label: '自动匹配', hint: '按站点与 bookUrlPattern 顺序尝试' },
    ...sourcePickerOptions(usable),
  ]
}

export function bookshelfImportNotice(result: BookshelfUrlImportResult) {
  if (result.outcome === 'existing') {
    return { type: 'existing' as const, message: `《${result.item.name}》已在书架` }
  }
  return { type: 'added' as const, message: `《${result.item.name}》已加入书架` }
}

function compactSourceError(error: string | null) {
  const normalized = error?.replace(/\s+/g, ' ').trim() ?? ''
  return normalized.length > 96 ? `${normalized.slice(0, 95)}…` : normalized
}

export function bookshelfImportSourceHint({
  state,
  usableCount,
  selectedSourceLabel,
  error,
}: {
  state: SourceCatalogViewStatus
  usableCount: number
  selectedSourceLabel?: string
  error: string | null
}) {
  if (state === 'loading') {
    if (selectedSourceLabel) return `正在刷新可选书源；已选「${selectedSourceLabel}」保持不变。`
    return usableCount > 0
      ? '正在刷新可选书源；当前列表仍可使用。'
      : '正在载入可选书源；加载完成前只能使用自动匹配。'
  }
  if (state === 'failed') {
    const reason = compactSourceError(error)
    const failure = reason ? `书源目录加载失败：${reason}` : '书源目录加载失败'
    if (selectedSourceLabel) return `${failure}；已选「${selectedSourceLabel}」保持不变，可重试刷新。`
    return usableCount > 0
      ? `${failure}；仍可使用上次载入的书源，或重试刷新。`
      : `${failure}；暂时只能自动匹配，重试后可显式选源。`
  }
  if (selectedSourceLabel) {
    return `仅使用「${selectedSourceLabel}」抓取详情；失败时不会回退到其他书源。`
  }
  if (usableCount === 0) {
    return '当前没有已启用且含规则的书源；仍可尝试自动匹配，但可能找不到可用书源。'
  }
  return '自动按站点与 bookUrlPattern 匹配启用书源，按书源顺序尝试。'
}

/**
 * 粘贴书籍详情页链接加入书架。
 *
 * 匹配、逐个尝试启用书源、详情抓取和落库都在服务端完成；这里只负责输入和结果反馈，
 * 避免把书源规则或网络失败的重试策略复制进前端。
 */
export function AddByUrlModal({
  onAdded,
  onClose,
  sources,
  sourcesState,
  sourcesError,
  onRetrySources,
}: {
  onAdded: (item: BookshelfItem) => void
  onClose: () => void
  sources: SourceSummary[]
  sourcesState: SourceCatalogViewStatus
  sourcesError: string | null
  onRetrySources: () => void
}) {
  const [url, setUrl] = useState('')
  const [selectedSourceId, setSelectedSourceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shellRef = useRef<HTMLDivElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const sourceSelectId = useId()
  const sourceOptions = useMemo(() => bookshelfImportSourceOptions(sources), [sources])
  const usableSourceCount = sourceOptions.length - 1
  const selectedSource = selectedSourceId
    ? sourceOptions.find(option => option.value === selectedSourceId)
    : undefined
  const sourceHint = bookshelfImportSourceHint({
    state: sourcesState,
    usableCount: usableSourceCount,
    selectedSourceLabel: selectedSource?.label,
    error: sourcesError,
  })
  useEffect(() => {
    if (selectedSourceId && !sourceOptions.some(option => option.value === selectedSourceId)) {
      setSelectedSourceId('')
    }
  }, [selectedSourceId, sourceOptions])
  useEffect(() => () => requestRef.current?.abort(), [])

  const cancelImport = () => {
    requestRef.current?.abort()
    requestRef.current = null
    onClose()
  }

  useEscapeClose(cancelImport)
  useFocusTrap(shellRef)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = url.trim()
    if (!trimmed) {
      setError('请输入书籍详情页链接')
      return
    }
    const controller = new AbortController()
    requestRef.current?.abort()
    requestRef.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await bookshelf.addFromUrlWithOutcome(
        trimmed,
        selectedSourceId || undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const notice = bookshelfImportNotice(result)
      if (notice.type === 'existing') toast.info(notice.message)
      else toast.success(notice.message)
      onAdded(result.item)
      onClose()
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : '从链接添加失败')
    } finally {
      if (requestRef.current === controller) requestRef.current = null
      setBusy(false)
    }
  }

  return (
    <div
      className="overlay-backdrop is-topped"
      onClick={cancelImport}
    >
      <div
        ref={shellRef}
        className="dialog-shell size-s"
        onClick={event => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="从链接添加书籍"
        aria-busy={busy}
      >
        <header className="dialog-head">
          <div>
            <h2>从链接添加</h2>
          </div>
          <button
            type="button"
            className="overlay-close"
            onClick={cancelImport}
            aria-label={zh.common.close}
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={submit} className="book-info-edit-form" aria-busy={busy}>
          <div className="book-info-edit-body">
            <label className="edit-form-label">
              <span>书籍详情页链接 <span className="required-mark">*</span></span>
              <input
                type="text"
                inputMode="url"
                autoFocus
                value={url}
                disabled={busy}
                onChange={event => setUrl(event.target.value)}
                placeholder="https://example.com/book/123"
              />
              <small>
                由服务端应用所选书源的规则抓取书籍详情，成功后加入书架。
              </small>
            </label>

            <div className="edit-form-label">
              <label htmlFor={sourceSelectId}>书源</label>
              <Select
                id={sourceSelectId}
                ariaLabel="选择链接导入书源"
                value={selectedSourceId}
                onChange={setSelectedSourceId}
                options={sourceOptions}
                disabled={busy || (sourcesState === 'loading' && usableSourceCount === 0)}
              />
              <div className="bookshelf-import-source-guide">
                <small aria-live="polite">{sourceHint}</small>
                {sourcesState === 'failed' && (
                  <button type="button" className="link-button" onClick={onRetrySources} disabled={busy}>
                    重试
                  </button>
                )}
              </div>
            </div>

            {error && <p className="form-error">{error}</p>}
          </div>

          <footer className="book-info-edit-footer">
            <button type="button" className="subtle-button" onClick={cancelImport}>
              {busy ? '取消匹配' : '取消'}
            </button>
            <button type="submit" className="primary-button" disabled={busy}>
              {busy ? '正在匹配…' : '匹配并加入书架'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
