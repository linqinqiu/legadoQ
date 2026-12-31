// 书籍管理弹窗：分组 / 换源 / 离线缓存 / 读完标记 / 移出书架，内嵌书籍信息编辑。
// 从 ShelfPage.tsx 拆出（2026-11-12 第 2 批降成本）：组件体逐字未动，import 按导出面补全。
// 调用点只有 ShelfPage（右键菜单「书籍管理」与卡片入口）。

import { useEffect, useState } from 'react'
import { zh } from '../../i18n/zh'
import { BookCover } from '../../components/Cover'
import { BookGroup, BookshelfItem, SearchResult, cache } from '../../lib/api'
import { Icon } from '../../icons'
import { Select } from '../../components/Select'
import { bookTypeMeta } from '../../lib/bookType'
import { useEscapeClose } from '../../lib/useEscapeClose'
import { BookInfoEditModal } from './BookInfoEditModal'
import { ShelfSourceFallback, shelfFallbackActionLabel, shelfFallbackTitle } from '../../lib/shelfSourceFallback'
import { CacheOrphan, orphanExportFileName, orphanExportText, orphanPreview, orphanSummary } from '../../lib/cacheOrphans'

export function BookManageModal({
  item,
  onClose,
  onSwitchSource,
  onCache,
  onCancelCache,
  onToggleCompleted,
  onUpdateInfo,
  onRemove,
  groups,
  onAssignGroup,
  sourceFallback,
  onSwitchAlternate,
  onSearchInOwnedSources,
}: {
  item: BookshelfItem
  onClose: () => void
  onSwitchSource: () => void
  onCache: () => void
  onCancelCache: () => void
  onToggleCompleted: () => void
  onUpdateInfo: (updated: BookshelfItem) => void
  onRemove: () => void
  groups: BookGroup[]
  onAssignGroup: (groupId: number) => void
  /** 书源不见了/停用时的兜底动作（口径见 shelfSourceFallback.ts）；available/unknown 时没有提示。 */
  sourceFallback?: ShelfSourceFallback
  onSwitchAlternate: (candidate: SearchResult) => void
  onSearchInOwnedSources: () => void
}) {
  const [editingInfo, setEditingInfo] = useState(false)
  const [orphansOpen, setOrphansOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [exportingBook, setExportingBook] = useState<'epub' | 'txt' | null>(null)
  const [cacheInfo, setCacheInfo] = useState<{ tocKnown?: boolean; orphanChapters?: CacheOrphan[] } | null>(null)
  useEscapeClose(onClose, editingInfo ? '.book-info-edit-modal' : undefined)
  const isCaching = item.cacheState === 'caching'
  const isReady = item.cacheState === 'ready'
  const isFailed = item.cacheState === 'failed'
  const percent = Math.min(100, Math.round((item.cachedChapters / Math.max(1, item.totalChapters || 1)) * 100))

  // 只有「已缓存完成」的书才问旧缓存：没缓存的书没有可清理的历史，别多打一次接口。
  useEffect(() => {
    if (!isReady) return
    let alive = true
    cache
      .getCachedChapters(item.sourceId, item.bookUrl)
      .then(info => {
        if (alive) setCacheInfo({ tocKnown: info.tocKnown, orphanChapters: info.orphanChapters })
      })
      .catch(() => {
        // 旧缓存摘要只是附加信息，取不到就不显示，不影响管理动作。
      })
    return () => {
      alive = false
    }
  }, [item.sourceId, item.bookUrl, isReady])

  const orphanText = orphanSummary(cacheInfo?.tocKnown, cacheInfo?.orphanChapters)
  const orphanCount = cacheInfo?.orphanChapters?.length ?? 0
  const orphanMore = Math.max(0, orphanCount - orphanPreview(cacheInfo?.orphanChapters).length)

  /**
   * 把目录之外的旧缓存正文导成 txt。
   *
   * 只读：服务端不删缓存也不改目录；导出文件里保留每章原地址 —— 那是把正文对回旧章节的
   * 唯一凭据。目录未知/没有可导出正文时只提示，不生成空文件。
   */
  const handleExportOrphans = async () => {
    if (exporting) return
    setExporting(true)
    setExportNote(null)
    try {
      const result = await cache.cachedChapterExport(item.sourceId, item.bookUrl)
      const chapters = result.chapters ?? []
      if (!result.tocKnown || chapters.length === 0) {
        setExportNote('服务端没有给出可导出的旧缓存正文')
        return
      }
      const blob = new Blob([orphanExportText(item.name, chapters)], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchorEl = document.createElement('a')
      anchorEl.href = url
      anchorEl.download = orphanExportFileName(item.name)
      anchorEl.click()
      URL.revokeObjectURL(url)
      if (result.truncated) setExportNote(`只导出了前 ${chapters.length} 章，还有更多旧缓存未包含`)
    } catch {
      setExportNote('导出失败，请稍后重试')
    } finally {
      setExporting(false)
    }
  }

  /**
   * 整本导出：服务端按目录顺序只挑已缓存正文，缺章跳过。
   *
   * 走 `cache.bookExport` 而不是裸 `<a href>`：外网访问模式带了访问 token，链接下载不会带
   * Authorization —— 那样要么 401，要么在没设 token 的机器上悄悄换出一条不同的请求。
   */
  const handleExportBook = async (format: 'epub' | 'txt') => {
    if (exportingBook) return
    setExportingBook(format)
    setExportNote(null)
    try {
      const blob = await cache.bookExport(item.sourceId, item.bookUrl, format)
      const url = URL.createObjectURL(blob)
      const anchorEl = document.createElement('a')
      anchorEl.href = url
      anchorEl.download = `${item.name}.${format}`
      anchorEl.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setExportNote(error instanceof Error && error.message ? error.message : '导出失败，请稍后重试')
    } finally {
      setExportingBook(null)
    }
  }

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="dialog-shell size-s book-manage-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`书籍管理: ${item.name}`}>
        <header className="manage-sheet-header">
          <div className="manage-sheet-cover">
            <BookCover coverKey={item.coverKey} name={item.name} author={item.author} compact />
          </div>
          <div className="manage-sheet-info">
            <h3>{item.name}</h3>
            <p>
              {item.author || '未知作者'}
              {bookTypeMeta(item.sourceType) && <span className={`book-type-badge type-${item.sourceType}`}>{bookTypeMeta(item.sourceType)!.label}</span>}
            </p>
            <small>{item.completed ? '已读完' : item.chapterIndex === undefined ? '刚加入书架' : `阅读至第 ${item.chapterIndex + 1} 章`}</small>
          </div>
          <button type="button" className="overlay-close" onClick={onClose} aria-label={zh.common.close}><Icon name="close" /></button>
        </header>

        <div className="manage-sheet-actions">
          {(() => {
            const title = sourceFallback ? shelfFallbackTitle(sourceFallback) : null
            if (!title || !sourceFallback) return null
            if (sourceFallback.kind === 'switch-alternate') {
              return (
                <button className="manage-action-row manage-source-fallback" onClick={() => onSwitchAlternate(sourceFallback.candidate)}>
                  <div className="action-icon"><Icon name="info" /></div>
                  <div className="action-text">
                    <strong>{title}：{shelfFallbackActionLabel(sourceFallback)}</strong>
                    <small>用书架里已记录的备选书源一键换过去，不用重新全网搜</small>
                  </div>
                  <Icon name="arrowRight" />
                </button>
              )
            }
            if (sourceFallback.kind === 'search-owned') {
              return (
                <button className="manage-action-row manage-source-fallback" onClick={onSearchInOwnedSources}>
                  <div className="action-icon"><Icon name="info" /></div>
                  <div className="action-text">
                    <strong>{title}：{shelfFallbackActionLabel(sourceFallback)}</strong>
                    <small>只在你已拥有的书源里找同名书，找到后无缝替换</small>
                  </div>
                  <Icon name="arrowRight" />
                </button>
              )
            }
            return null
          })()}

          <button className="manage-action-row" onClick={() => setEditingInfo(true)}>
            <div className="action-icon"><Icon name="edit" /></div>
            <div className="action-text">
              <strong>编辑书籍信息</strong>
              <small>修改书名、作者或更换封面</small>
            </div>
            <Icon name="arrowRight" />
          </button>

          <div className="manage-group-box">
            <div className="manage-group-box-head">
              <div className="action-icon"><Icon name="folder" /></div>
              <div className="action-text">
                <strong>分组</strong>
                <small>{groups.find(group => group.id === (item.groupId ?? 0))?.name ?? '未分组'}</small>
              </div>
            </div>
            {/*
              这里原来是把**全部**分组摊成一排胶囊：十几个分组时还行，"分组一大堆"（用户 2026-09-30
              问的就是这个）就变成一堵墙，而且右键菜单那条「更多分组…」正是落到这里，等于把问题搬了个家。
              换成站内 Select：能按名字过滤、每条带本数，规模再大也只有一个控件的高度。
            */}
            <Select
              className="manage-group-select"
              ariaLabel="这本书的分组"
              searchable
              value={String(item.groupId ?? 0)}
              onChange={value => onAssignGroup(Number(value))}
              options={[
                { value: '0', label: '未分组' },
                ...groups.map(group => ({ value: String(group.id), label: group.name, hint: `${group.bookCount} 本` })),
              ]}
            />
          </div>

          {item.sourceId !== 'loc_book' && (
            <button className="manage-action-row" onClick={() => { onClose(); onSwitchSource() }}>
              <div className="action-icon"><Icon name="sliders" /></div>
              <div className="action-text">
                <strong>切换书源</strong>
                <small>{item.alternateSources?.length ? `已有 ${item.alternateSources.length} 个备选书源，可全网检索` : '在其他书源中搜索匹配并无缝替换'}</small>
              </div>
              <Icon name="arrowRight" />
            </button>
          )}

          {isCaching ? (
            <div className="manage-cache-box">
              <div className="manage-cache-info-row">
                <div className="action-icon"><Icon name="download" /></div>
                <div className="action-text">
                  <strong>正在离线缓存全本</strong>
                  <small>{percent}% ({item.cachedChapters} / {item.totalChapters || '?'}) 章</small>
                </div>
                <button className="subtle-button cancel-cache-link" onClick={onCancelCache}>取消缓存</button>
              </div>
              <div className="manage-cache-bar-track">
                <div className="manage-cache-bar-fill" style={{ width: `${percent}%` }} />
              </div>
            </div>
          ) : (
            <button className="manage-action-row" onClick={() => onCache()}>
              <div className="action-icon"><Icon name="download" /></div>
              <div className="action-text">
                <strong>{isReady ? '重新缓存 / 校验全本' : isFailed ? '重试离线缓存' : '离线缓存全本'}</strong>
                <small>{isReady ? `已离线缓存 ${item.cachedChapters} 章` : isFailed ? (item.cacheError || '部分章节未缓存，点击重试') : '预先下载全书正文以供离线阅读'}</small>
              </div>
              <Icon name="arrowRight" />
            </button>
          )}

          {item.cachedChapters > 0 && (
            <div className="manage-export-row">
              <span className="manage-export-label">导出整本（已缓存 {item.cachedChapters} 章）</span>
              <button className="subtle-button" disabled={exportingBook !== null} onClick={() => void handleExportBook('epub')}>
                {exportingBook === 'epub' ? '导出中…' : 'EPUB'}
              </button>
              <button className="subtle-button" disabled={exportingBook !== null} onClick={() => void handleExportBook('txt')}>
                {exportingBook === 'txt' ? '导出中…' : 'TXT'}
              </button>
            </div>
          )}

          {orphanText && (
            <div className="manage-orphan-box">
              <button
                className="subtle-button manage-orphan-toggle"
                onClick={() => setOrphansOpen(value => !value)}
                aria-expanded={orphansOpen}
              >
                {orphanText}{orphansOpen ? '（收起）' : '（查看）'}
              </button>
              {orphansOpen && (
                <ul className="manage-orphan-list">
                  {orphanPreview(cacheInfo?.orphanChapters).map(orphan => (
                    <li key={orphan.chapterUrl}>
                      <span className="manage-orphan-title">{orphan.title || orphan.chapterUrl}</span>
                      {orphan.wordCount ? <small>{orphan.wordCount} 字</small> : null}
                    </li>
                  ))}
                  {orphanMore > 0 && <li className="manage-orphan-more">还有 {orphanMore} 章未列出</li>}
                </ul>
              )}
              <div className="manage-orphan-actions">
                <button className="subtle-button" onClick={handleExportOrphans} disabled={exporting}>
                  {exporting ? '正在导出…' : '导出正文'}
                </button>
              </div>
              {exportNote && <small className="manage-orphan-note">{exportNote}</small>}
              <small className="manage-orphan-note">这些正文不在当前目录里，清理前请确认书源是否只是改了目录结构。</small>
            </div>
          )}

          <button className="manage-action-row" onClick={() => { onClose(); onToggleCompleted() }}>
            <div className="action-icon"><Icon name="check" /></div>
            <div className="action-text">
              <strong>{item.completed ? '恢复为正在阅读' : '标记为已读完'}</strong>
              <small>{item.completed ? '移回「正在阅读」分组' : '移至「已读完」分组'}</small>
            </div>
            <Icon name="arrowRight" />
          </button>

          <button className="manage-action-row danger" onClick={() => { onClose(); onRemove() }}>
            <div className="action-icon"><Icon name="close" /></div>
            <div className="action-text">
              <strong>移出书架</strong>
              <small>清除阅读进度与离线缓存</small>
            </div>
            <Icon name="arrowRight" />
          </button>
        </div>
      </div>

      {editingInfo && (
        <BookInfoEditModal
          item={item}
          onSaved={updated => {
            onUpdateInfo(updated)
          }}
          onClose={() => setEditingInfo(false)}
        />
      )}
    </div>
  )
}