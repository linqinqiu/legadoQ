import React, { useEffect, useMemo, useRef, useState } from 'react'
import { type SourceRecord, type SourceSummary, sources } from '../../lib/api'
import { Icon } from '../../icons'
import { SOURCE_FIELD_GROUPS, type SourceField } from './bookSourceFields'
import { Select } from '../../components/Select'

type Json = Record<string, unknown>

/** 上游 App 的新建书源即一个空 BookSource()：只铺关键字段，规则留空由用户填。 */
export function newSourceDraft(): Json {
  return {
    bookSourceUrl: '',
    bookSourceName: '',
    bookSourceGroup: '',
    bookSourceComment: '',
    bookSourceType: 0,
    enabled: true,
    enabledExplore: true,
    customOrder: 0,
    weight: 0,
    searchUrl: '',
    ruleSearch: { checkKeyWord: '', bookList: '', name: '', bookUrl: '', author: '' },
    ruleExplore: { bookList: '', name: '', bookUrl: '' },
    ruleBookInfo: { name: '', author: '', kind: '', wordCount: '', lastChapter: '', intro: '', coverUrl: '', tocUrl: '' },
    ruleToc: { chapterList: '', chapterName: '', chapterUrl: '' },
    ruleContent: { content: '', nextContentUrl: '' },
  }
}

/** 与服务端 SourceCodec.normalizeSourceUrl 同口径：书源主键是去掉 `#` / `##` 注解后的域名。 */
const declaredSourceId = (json: Json | null) =>
  String(json?.bookSourceUrl ?? '').split('##')[0].split('#')[0].trim()

const isEmpty = (value: unknown) => value === '' || value === null || value === undefined

function fieldValue(json: Json, field: SourceField): unknown {
  if (!field.ns) return json[field.id]
  const scope = json[field.ns]
  return scope && typeof scope === 'object' && !Array.isArray(scope) ? (scope as Json)[field.id] : undefined
}

function withFieldValue(json: Json, field: SourceField, value: unknown): Json {
  const next: Json = { ...json }
  if (!field.ns) {
    if (isEmpty(value)) delete next[field.id]
    else next[field.id] = value
    return next
  }
  const current = json[field.ns]
  const scope: Json = current && typeof current === 'object' && !Array.isArray(current) ? { ...(current as Json) } : {}
  if (isEmpty(value)) delete scope[field.id]
  else scope[field.id] = value
  if (Object.keys(scope).length) next[field.ns] = scope
  else delete next[field.ns]
  return next
}

const MULTILINE = /^(bookSourceComment|exploreUrl|loginUi|header|jsLib|variableComment)$/
const isMultiline = (field: SourceField) => MULTILINE.test(field.id) || field.id.endsWith('Js')

const SourceFieldRow: React.FC<{
  json: Json
  field: SourceField
  onChange: (field: SourceField, value: unknown) => void
}> = ({ json, field, onChange }) => {
  const raw = fieldValue(json, field)
  const id = `source-field-${field.ns ?? 'root'}-${field.id}`
  const hint = field.hint && <small className="source-field-hint">{field.hint}</small>
  const label = (
    <label className="source-field-label" htmlFor={id}>
      <span>{field.title}</span>
      {field.required && <em className="source-field-required">必填</em>}
      <code>{field.ns ? `${field.ns}.${field.id}` : field.id}</code>
    </label>
  )

  if (field.type === 'Array' && field.array) {
    const index = Number.isFinite(Number(raw)) ? Number(raw) : 0
    return (
      <div className="source-field">
        {label}
        <Select
          id={id}
          value={String(index)}
          onChange={v => onChange(field, Number(v))}
          ariaLabel={field.title}
          options={field.array.map((name, i) => ({ value: String(i), label: name }))}
        />
        {hint}
      </div>
    )
  }
  if (field.type === 'Boolean') {
    return (
      <div className="source-field source-field-inline">
        <label className="source-field-switch" htmlFor={id}>
          <input id={id} type="checkbox" checked={raw === true} onChange={e => onChange(field, e.target.checked)} />
          <span>{field.title}</span>
        </label>
        {hint}
      </div>
    )
  }
  const value = isEmpty(raw) ? '' : String(raw)
  const common = {
    id,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(field, e.target.value),
    spellCheck: false as const,
  }
  return (
    <div className="source-field">
      {label}
      {isMultiline(field)
        ? <textarea className="source-field-textarea" rows={3} {...common} />
        : <input className="source-field-input" type={field.type === 'Number' ? 'number' : 'text'} {...common} />}
      {hint}
    </div>
  )
}

const JSON_TAB = '__json__'

const TOTAL_FIELDS = SOURCE_FIELD_GROUPS.reduce((sum, group) => sum + group.fields.length, 0)

/** 字段算不算"填了"：布尔看真值，其余看非空。折叠标题上那句「N / M 条有值」用它。 */
function fieldHasValue(json: Json, field: SourceField): boolean {
  const raw = fieldValue(json, field)
  if (field.type === 'Boolean') return raw === true
  return !isEmpty(raw)
}

/** 搜字段：标题、`ns.id` 路径、说明文字都算命中 —— 人记不住 `bookSourceGroup`，但记得住"分组"。 */
function matchFields(fields: SourceField[], needle: string): SourceField[] {
  const query = needle.trim().toLowerCase()
  if (!query) return fields
  return fields.filter(field => field.title.toLowerCase().includes(query)
    || `${field.ns ? `${field.ns}.` : ''}${field.id}`.toLowerCase().includes(query)
    || (field.hint ?? '').toLowerCase().includes(query))
}
const TABS = [...SOURCE_FIELD_GROUPS.map(group => ({ key: group.key, name: group.name })), { key: JSON_TAB, name: 'JSON' }]

/**
 * 库里存的是**压缩成一行**的 JSON。直接铺进编辑框，两千多字符挤成一片，
 * 既看不出结构，也看不出到底缺没缺字段 —— 用户看到的就是"JSON 不全"。
 * 打开就格式化；解析不了（真坏了）就原样给出，让下面的报错条去解释。
 */
function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export const SourceEditor: React.FC<{
  selected: SourceSummary | null
  /** 新建模式：左侧列表不选中任何书源，编辑器填一份空模板，保存时才落库。 */
  creating: boolean
  summary?: { total: number; enabled: number; login: number; groups: number }
  groups?: Array<{ name: string; count: number }>
  ungrouped?: number
  attention?: { disabled: number; noRules: number; webview: number }
  loading?: boolean
  failed?: boolean
  activeGroup?: string
  onOpenHealth?: () => void
  onFilterGroup?: (value: string) => void
  onRetry?: () => void
  onSaved: () => void
  onCreateCancel: () => void
  onCreated: (source: SourceSummary) => void
  onOpenLogin?: (source: SourceSummary) => void
  onOpenDebug?: (source: SourceSummary) => void
  /** 跳到「书库」搜索页、范围切成「指定书源」并用这一条（用户 2026-10-09 的建议）。 */
  onSearchInLibrary?: (source: SourceSummary) => void
  /**
   * 删除当前这条书源。放在编辑器自己的操作行里，而不是页面标题栏 ——
   * 标题栏那位置离"要删的是哪一条"隔着整块版面，红色按钮又挂在页头，看着像在删这一页。
   */
  onDelete?: (source: SourceSummary) => void
  onCreate?: () => void
  onImport?: () => void
}> = ({
  selected,
  creating,
  summary,
  groups,
  ungrouped,
  attention,
  loading,
  failed,
  activeGroup,
  onOpenHealth,
  onFilterGroup,
  onRetry,
  onSaved,
  onCreateCancel,
  onCreated,
  onOpenLogin,
  onOpenDebug,
  onSearchInLibrary,
  onDelete,
  onCreate,
  onImport,
}) => {
  const [record, setRecord] = useState<SourceRecord | null>(null)
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  const [tab, setTab] = useState(SOURCE_FIELD_GROUPS[0].key)
  /** 跨分组搜字段（用户 2026-10-03：「字段太多太乱，要分组/折叠/搜索」）。95 条按 8 栏摆开，找一条要翻半天。 */
  const [fieldQuery, setFieldQuery] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([SOURCE_FIELD_GROUPS[0].key]))
  const [saving, setSaving] = useState(false)
  const loadedKey = useRef<string | null>(null)
  const skipNextLoad = useRef(false)
  /** 点页签触发的平滑滚动期间，别让滚动联动把高亮改回中间那几组。 */
  const spyLockUntil = useRef(0)

  useEffect(() => {
    const key = creating ? '__new__' : selected?.id ?? ''
    // 重复点同一行不该重读：正在编辑的内容会被服务端旧版本盖掉。
    if (key === loadedKey.current) return
    const justCreated = skipNextLoad.current
    skipNextLoad.current = false
    loadedKey.current = key
    setTab(SOURCE_FIELD_GROUPS[0].key)
    setFieldQuery('')
    setExpanded(new Set([SOURCE_FIELD_GROUPS[0].key]))
    // 保存后父组件把新建的书源回选给我们，内容就是刚写回去的那份；重读会顺手抹掉「已保存」。
    if (justCreated) return
    setStatus('')
    if (creating) {
      setRecord(null)
      setText(JSON.stringify(newSourceDraft(), null, 2))
      return
    }
    if (!selected) { setRecord(null); setText(''); return }
    // 响应可能乱序落地：先点 A 再点 B，A 的 JSON 若后到就会填进 B 的编辑器，
    // 用户一按保存就用 A 的规则覆盖了 B（换源即丢一个可用书源）。
    let cancelled = false
    void sources.get(selected.id)
      .then(value => { if (!cancelled) { setRecord(value); setText(prettyJson(value.json)) } })
      .catch(error => { if (!cancelled) setStatus(error instanceof Error ? error.message : '无法读取书源') })
    return () => { cancelled = true }
  }, [selected, creating])

  const json = useMemo<Json | null>(() => {
    try {
      const parsed: unknown = JSON.parse(text)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Json : null
    } catch {
      return null
    }
  }, [text])

  const setField = (field: SourceField, value: unknown) => {
    if (!json) return
    setText(JSON.stringify(withFieldValue(json, field, value), null, 2))
  }

  const urlChanged = !creating && !!selected && !!json && declaredSourceId(json) !== selected.id
  const searching = fieldQuery.trim().length > 0
  /**
   * 这份 JSON 里到底有没有规则。
   *
   * 判据是"五个规则对象里至少有一个非空字段"——不看对象存不存在：
   * 只剩元数据的条目通常连 `ruleToc` 这个键都没有，也有的是 `{}`。
   */
  const hasRules = useMemo(() => {
    if (!json) return true
    const keys = ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent']
    return keys.some(key => {
      const rule = json[key]
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return false
      return Object.values(rule as Record<string, unknown>)
        .some(value => typeof value === 'string' && value.trim() !== '')
    })
  }, [json])
  const matched = useMemo(() => searching
    ? SOURCE_FIELD_GROUPS
      .map(group => ({ group, fields: matchFields(group.fields, fieldQuery) }))
      .filter(item => item.fields.length > 0)
    : [], [searching, fieldQuery])

  const save = async () => {
    const targetId = creating ? declaredSourceId(json) : selected?.id ?? ''
    if (!targetId) { setStatus('请先填写「源域名」'); setTab('base'); return }
    setSaving(true)
    try {
      const next = await sources.save(targetId, text, creating ? undefined : record?.version)
      setRecord(next)
      setStatus('已保存')
      onSaved()
      if (creating) {
        skipNextLoad.current = true
        const group = json?.bookSourceGroup
        onCreated({
          id: next.id,
          name: String(json?.bookSourceName ?? '').trim() || next.id,
          url: next.id,
          group: typeof group === 'string' ? group : undefined,
          enabled: json?.enabled !== false,
          isJsSource: typeof json?.mainJs === 'string' && json.mainJs.trim() !== '',
          hasLogin: ['loginUrl', 'loginUi', 'loginCheckJs'].some(key => typeof json?.[key] === 'string' && (json[key] as string).trim() !== ''),
          updatedAt: next.updatedAt,
          version: next.version,
        })
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  /*
    滚到某一组。

    不用 `scrollIntoView`：它会把**所有**可滚祖先都滚一遍，包括 window ——
    而书源页在宽屏是定高两栏，整页本来不该动。实测点一次页签，window 被滚 62px，
    顶栏跟着消失。这里只滚右栏那个容器，位置自己算，顶栏纹丝不动。
    窄屏没有那个容器（整页在滚），退回 scrollIntoView。
  */
  const scrollToGroup = (key: string) => {
    const section = document.getElementById(`source-group-${key}`)
    if (!section) return
    const scroller = document.querySelector<HTMLElement>('.sources-page .sources-main')
    const scrollable = scroller && scroller.scrollHeight > scroller.clientHeight + 1
    if (!scroller || !scrollable) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    const sticky = document.querySelector<HTMLElement>('.sources-page .source-form-toolbar')
    const offset = sticky?.getBoundingClientRect().height ?? 0
    const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - offset - 8
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }

  const validate = async () => {
    try {
      // 送当前编辑内容而不是书源 id：否则校验的是上一次落库的旧版本，改坏了也看不出。
      const result = await sources.validate(creating ? declaredSourceId(json) || 'draft' : selected!.id, text)
      if (result.valid) {
        setStatus(result.warnings.length
          ? `校验通过，有 ${result.warnings.length} 条兼容性提示：${result.warnings.join('；')}`
          : '校验通过：结构完整，未发现兼容性问题')
      } else {
        setStatus(`校验未通过，共 ${result.errors.length} 项错误：${result.errors.join('；') || '请检查书源 JSON 内容'}`)
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '校验失败')
    }
  }

  /*
    页签跟着滚动走（用户 2026-11-07：「这些为什么不随下滑进度改变」）。

    这一排是锚点，不是"当前只显示这一栏"——所以滚到哪一组，上面就该亮哪一组。
    不联动的话，深表里滚了半天，高亮还停在「基础」，人分不清自己在哪一段。

    两种滚动容器都要认：宽屏滚 `.sources-main`，窄屏整页滚。不写死哪个，
    回调里直接比矩形，谁在滚都对。
  */
  useEffect(() => {
    const pick = () => SOURCE_FIELD_GROUPS
      .map(group => document.getElementById(`source-group-${group.key}`))
      .filter((node): node is HTMLElement => Boolean(node))
    if (!pick().length) return

    const scroller = document.querySelector<HTMLElement>('.sources-page .sources-main')
    const target: HTMLElement | Window =
      scroller && scroller.scrollHeight > scroller.clientHeight + 1 ? scroller : window
    const toolbar = document.querySelector<HTMLElement>('.sources-page .source-form-toolbar')

    let frame = 0
    const sync = () => {
      frame = 0
      if (Date.now() < spyLockUntil.current) return
      // 判定线放在可视区的 20% 处，而不是紧贴页签下沿：贴着下沿时，
      // 下一组的标题已经在眼前了，高亮却还停在上一个（实测"看着像没联动"）。
      const barBottom = toolbar?.getBoundingClientRect().bottom ?? 0
      const line = barBottom + Math.max(24, (window.innerHeight - barBottom) * 0.2)
      let current = ''
      for (const section of pick()) {
        if (section.getBoundingClientRect().top <= line) current = section.id.replace('source-group-', '')
      }
      if (!current) return
      setTab(previous => (previous === current ? previous : current))
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(sync) }

    target.addEventListener('scroll', onScroll, { passive: true })
    sync()
    return () => {
      target.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [json, searching])

  if (!selected && !creating) {
    if (loading || failed) return (
      <section className="source-editor source-workbench">
        {loading ? (
          <div className="source-list-state" role="status">
            <Icon name="refresh" />
            <span>正在载入书源清单…</span>
          </div>
        ) : (
          <div className="source-list-state is-error" role="alert">
            <Icon name="info" />
            <span>书源清单载入失败</span>
            {onRetry && (
              <button type="button" className="subtle-button" onClick={onRetry}>重试</button>
            )}
          </div>
        )}
      </section>
    )

    const groupList = groups ?? []
    const shownGroups = groupList.slice(0, 8)
    const activeNamedGroup = activeGroup && activeGroup !== '__none__' && activeGroup !== '__norules__'
      ? groupList.find(group => group.name === activeGroup)
      : undefined
    if (activeNamedGroup && !shownGroups.some(group => group.name === activeNamedGroup.name)) {
      shownGroups.push(activeNamedGroup)
    }
    const hiddenGroupCount = groupList.length - shownGroups.length
    const hasGroups = groupList.length > 0 || (ungrouped ?? 0) > 0 || (attention?.noRules ?? 0) > 0
    const hasAttention = Boolean(attention && (attention.disabled > 0 || attention.noRules > 0 || attention.webview > 0))
    const hasActions = Boolean(onCreate || onImport || onOpenHealth)
    const empty = summary?.total === 0

    return (
      <section className="source-editor source-workbench">
        <div className="source-workbench-intro">
          <span className="section-kicker">书源工作台</span>
          <h2>{empty ? '还没有书源' : '挑选一个书源开始'}</h2>
          <p>
            {empty
              ? '当前书源库是空的。先从下方新建一条，或导入本地 JSON / 地址；保存后会出现在左侧列表。'
              : summary
                ? `左侧有 ${summary.total} 条书源。选中任意一条即可查看和编辑规则与字段，也可以从下方新建、导入或批量体检。`
                : '从左侧挑选一条书源查看和编辑规则；也可以从下方新建、导入，或批量检查现有书源。'}
          </p>
        </div>

        {hasActions && (
          <div className="settings-section">
            <h2>常用操作</h2>
            <div className="settings-rows">
              {onCreate && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>新建书源</strong>
                    <small>从空白模板开始，保存后进入左侧书源列表。</small>
                  </div>
                  <button type="button" className="primary-button" onClick={onCreate}>新建书源</button>
                </div>
              )}
              {onImport && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>导入 JSON / 地址</strong>
                    <small>载入本地 JSON 文件，或粘贴能返回书源 JSON 的地址。</small>
                  </div>
                  <button type="button" className="subtle-button" onClick={onImport}>导入 JSON</button>
                </div>
              )}
              {onOpenHealth && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>批量体检</strong>
                    <small>批量联网试搜一轮，把搜索结果异常的源标出来。</small>
                  </div>
                  <button type="button" className="subtle-button" onClick={onOpenHealth}>批量体检</button>
                </div>
              )}
            </div>
          </div>
        )}

        {hasAttention && attention && (
          <div className="settings-section">
            <h2>需要关注</h2>
            <div className="settings-rows">
              {attention.disabled > 0 && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>未启用 · {attention.disabled} 条</strong>
                    <small>这些书源已关闭，不会参与搜索与发现。</small>
                  </div>
                </div>
              )}
              {attention.noRules > 0 && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>无规则 · {attention.noRules} 条</strong>
                    <small>只有元数据，没有搜索、目录或正文规则，搜书时会直接跳过。</small>
                  </div>
                  {onFilterGroup && (
                    <button type="button" className="subtle-button" onClick={() => onFilterGroup('__norules__')}>查看无规则</button>
                  )}
                </div>
              )}
              {attention.webview > 0 && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <strong>需页面渲染 · {attention.webview} 条</strong>
                    <small>最近一次体检标为需 WebView；本机服务端无法直接执行，建议在支持浏览器插件的环境使用。</small>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {hasGroups && (
          <div className="settings-section">
            <h2>按分组浏览</h2>
            <div className="explore-tabs" role="group" aria-label="按分组筛选书源">
              {summary && (
                <button
                  type="button"
                  className={`explore-tab${activeGroup === '' ? ' active' : ''}`}
                  aria-pressed={activeGroup === ''}
                  onClick={() => onFilterGroup?.('')}
                >
                  <span>全部</span>
                  <span className="explore-tab-count">{summary.total}</span>
                </button>
              )}
              {shownGroups.map(group => (
                <button
                  key={group.name}
                  type="button"
                  className={`explore-tab${activeGroup === group.name ? ' active' : ''}`}
                  aria-pressed={activeGroup === group.name}
                  onClick={() => onFilterGroup?.(group.name)}
                >
                  <span title={group.name}>{group.name}</span>
                  <span className="explore-tab-count">{group.count}</span>
                </button>
              ))}
              {(ungrouped ?? 0) > 0 && (
                <button
                  type="button"
                  className={`explore-tab${activeGroup === '__none__' ? ' active' : ''}`}
                  aria-pressed={activeGroup === '__none__'}
                  onClick={() => onFilterGroup?.('__none__')}
                >
                  <span>未分组</span>
                  <span className="explore-tab-count">{ungrouped}</span>
                </button>
              )}
              {(attention?.noRules ?? 0) > 0 && (
                <button
                  type="button"
                  className={`explore-tab${activeGroup === '__norules__' ? ' active' : ''}`}
                  aria-pressed={activeGroup === '__norules__'}
                  onClick={() => onFilterGroup?.('__norules__')}
                >
                  <span>无规则</span>
                  <span className="explore-tab-count">{attention!.noRules}</span>
                </button>
              )}
            </div>
            {hiddenGroupCount > 0 && (
              <small>其余 {hiddenGroupCount} 组可在左侧分组筛选查看。</small>
            )}
          </div>
        )}

        {summary && (
          <dl className="source-summary">
            <div><dt>书源</dt><dd>{summary.total}</dd></div>
            <div><dt>已启用</dt><dd>{summary.enabled}</dd></div>
            <div><dt>支持登录</dt><dd>{summary.login}</dd></div>
            <div><dt>分组</dt><dd>{summary.groups}</dd></div>
          </dl>
        )}
      </section>
    )
  }

  return (
    <section className="source-editor source-editor-form">
      <header>
        <div>
          <span className="section-kicker">{creating ? '新建书源' : '书源编辑'}</span>
          <div className="source-editor-name-row">
            <h2>{creating ? String(json?.bookSourceName || '').trim() || '未命名书源' : selected!.name}</h2>
            {!creating && selected!.hasLogin && <span className="source-login-badge" title="支持登录鉴权">登录</span>}
          </div>
          <small>{creating ? '保存后才会进入书源列表' : selected!.url}</small>
        </div>
        <div className="editor-actions">
          {/* 删除是这一条书源的动作，和 登录/调试/校验/保存 摆在同一行；
              放在最左并用分隔线隔开，避免和主按钮「保存」挨在一起误点。 */}
          {!creating && onDelete && (
            <button
              type="button"
              className="danger-button editor-delete-btn"
              onClick={() => onDelete(selected!)}
            >
              删除
            </button>
          )}
          {creating
            ? <button type="button" className="subtle-button" onClick={onCreateCancel}>取消新建</button>
            : selected!.hasLogin && <button type="button" className="subtle-button source-login-entry-btn" onClick={() => onOpenLogin?.(selected!)}>登录</button>
          }
          {!creating && (
            <button
              type="button"
              className="subtle-button"
              title="跳到「书库」搜索页，范围自动切到「指定书源」并选中这个源 —— 用来快速看它还能不能搜到东西（比「调试」快，走的是正常的搜索链路）。"
              onClick={() => onSearchInLibrary?.(selected!)}
            >
              在书库搜
            </button>
          )}
          {!creating && (
            <button
              type="button"
              className="subtle-button"
              title="分阶段调试：真联网跑完整链路 搜索 → 详情 → 目录 → 正文，逐步看每一步拿到了什么。单源、慢、看得细。"
              onClick={() => onOpenDebug?.(selected!)}
            >
              调试
            </button>
          )}
          <button
            type="button"
            className="subtle-button"
            title="结构校验：只判这份 JSON 合不合法、必填字段在不在，不发任何网络请求。侧栏的「体检」才是联网批量轻探测（只看能否搜出条目）；顺序就是先校验、再体检、体检不过再调试。"
            onClick={() => void validate()}
          >
            校验
          </button>
          <button type="button" className="primary-button" disabled={saving || !json} onClick={() => void save()}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </header>

      {!json && <div className="source-editor-broken">JSON 无法解析，已切到原文编辑：{text.slice(0, 200)}</div>}
      {/*
        一条规则都没有的源：兄弟包的备份里确实有这种"只剩元数据"的条目
        （本机库实测 5,600 条里 556 条）。JSON 栏看着就是"不全"，
        不说清的话人会以为是编辑器把规则弄丢了。
      */}
      {!creating && json && !hasRules && (
        <div className="source-editor-broken source-editor-no-rules">
          这条书源没有任何规则字段（ruleSearch / ruleToc / ruleContent 都是空的），只有元数据：
          搜不到书，也取不到目录与正文。导入的备份里这一条多半只剩了元数据，需要重新导入完整的那一份。
        </div>
      )}
      {urlChanged && (
        <div className="source-editor-broken">
          源域名已从 <code>{selected!.id}</code> 改成 <code>{declaredSourceId(json) || '（空）'}</code>。
          书源以域名为主键，保存会<strong>新增一条书源</strong>，原来那条仍保留 —— 需要换址请保存后删除旧条目。
        </div>
      )}

      {/*
        分组现在是一页里的折叠段，不再是"一栏只显示一组"（用户 2026-10-03：「字段太多太乱，
        要分组/折叠/搜索」）。上面那排标签还在，但它退成锚点：点一下展开那一组并滚过去，
        于是"对比搜索栏和目录栏的同类字段"不用来回切。搜索是跨全部分组的 —— 95 条字段里
        找一个的名字，按栏翻比输入名字慢得多。
      */}
      <div className="source-form-toolbar">
        <div className="source-form-tabs" role="tablist">
          {TABS.map(item => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={tab === item.key ? 'active' : ''}
              onClick={() => {
                if (item.key === JSON_TAB) { setTab(JSON_TAB); return }
                // 平滑滚动要几百毫秒，这期间锁住联动，否则高亮会一路扫过中间那几组。
                spyLockUntil.current = Date.now() + 800
                setTab(item.key)
                setFieldQuery('')
                setExpanded(current => new Set(current).add(item.key))
                scrollToGroup(item.key)
              }}
            >
              {item.name}
            </button>
          ))}
        </div>
        {tab !== JSON_TAB && json && (
          <label className="source-field-search">
            <Icon name="search" />
            <input
              value={fieldQuery}
              placeholder={`搜字段（共 ${TOTAL_FIELDS} 条，跨分组）`}
              aria-label="搜索书源字段"
              onChange={e => setFieldQuery(e.target.value)}
            />
            {fieldQuery && (
              <button type="button" className="subtle-button" onClick={() => setFieldQuery('')}>清除</button>
            )}
          </label>
        )}
      </div>

      {tab === JSON_TAB || !json ? (
        <>
          {/* 「全不全」要能自己回答：给出字段数与行数，不用去数括号。 */}
          {tab === JSON_TAB && json && (
            <p className="source-json-facts">
              库里存的原文，共 {Object.keys(json).length} 个字段 · {text.split('\n').length} 行。改完按右上角「保存」生效。
            </p>
          )}
          {/* rows 跟着行数走：小源正好铺满，大源封顶 52 行后内滚 ——
              固定高度时 47 行要在一个 495px 的窗口里滚，看着就像"被截了"。 */}
          <textarea
            className="source-editor-raw"
            aria-label="书源 JSON 编辑器"
            value={text}
            rows={Math.min(52, Math.max(14, text.split('\n').length + 1))}
            onChange={e => setText(e.target.value)}
            spellCheck={false}
          />
        </>
      ) : searching ? (
        matched.length === 0 ? (
          <p className="source-field-no-match">
            没有名字或路径里带「{fieldQuery}」的字段。要看全部原文请切到 JSON 那一栏。
          </p>
        ) : (
          <div className="source-form-fields">
            {matched.map(({ group, fields }) => (
              <section key={group.key} className="source-field-group is-matched">
                <header>
                  <span>{group.name}</span>
                  <small>匹配 {fields.length} 条</small>
                </header>
                {fields.map(field => (
                  <SourceFieldRow key={`${field.ns ?? 'root'}/${field.id}`} json={json} field={field} onChange={setField} />
                ))}
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="source-form-fields">
          {SOURCE_FIELD_GROUPS.map(group => {
            const open = expanded.has(group.key)
            const filled = group.fields.filter(field => fieldHasValue(json, field)).length
            return (
              <section key={group.key} id={`source-group-${group.key}`} className={`source-field-group${open ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="source-field-group-head"
                  aria-expanded={open}
                  onClick={() => setExpanded(current => {
                    const next = new Set(current)
                    if (next.has(group.key)) next.delete(group.key); else next.add(group.key)
                    return next
                  })}
                >
                  <Icon name={open ? 'chevronDown' : 'chevronRight'} />
                  <span>{group.name}</span>
                  <i
                    className="source-group-meter"
                    style={{ '--p': `${Math.round((filled / group.fields.length) * 100)}%` } as React.CSSProperties}
                    aria-hidden
                  />
                  <small>{filled} / {group.fields.length} 条有值</small>
                </button>
                {open && group.fields.map(field => (
                  <SourceFieldRow key={`${field.ns ?? 'root'}/${field.id}`} json={json} field={field} onChange={setField} />
                ))}
              </section>
            )
          })}
        </div>
      )}
      {status && <footer className={status.includes('失败') || status.includes('错误') ? 'form-error' : ''}>{status}</footer>}
    </section>
  )
}
