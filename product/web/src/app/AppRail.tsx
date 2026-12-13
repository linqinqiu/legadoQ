import { useEffect, useState, useSyncExternalStore } from 'react'
import { Icon, type IconName } from '../icons'
import { api, type BookshelfItem } from '../lib/api'
import { PRIMARY_PAGES } from '../lib/pageMeta'
import type { Page } from '../lib/nav'
import { getBrand, subscribeBrand } from '../lib/brandStore'

/**
 * 桌面外壳左侧导航栏（v4 骨架，只在一行 ≥960px 时由 CSS 显示）。
 *
 * 与顶栏的分工：<960px 仍由 `AppHeader` 里的横向 nav 负责一级导航；
 * ≥960px 顶栏退化成工作区工具条（只剩右上「我的」菜单），一级导航搬到这里。
 * 两份入口都从 `PRIMARY_PAGES` 取名字与顺序，不各自手写。
 */
export interface AppRailProps {
  page: Page
  onNavigate: (page: Page) => void
  /** 「外观」：打开皮肤浮层，与顶栏「我的 → 皮肤 → 管理」同一入口。 */
  onOpenSkins: () => void
  /** 「正在阅读」卡：点开这本继续读；与书架页的 resume 同一条数据。 */
  onOpenBook?: (item: BookshelfItem) => void
  version?: string
  revision?: string
}

/** rail 的固定顺序照 v2 原型：阅读 / 书架 / 书库 / 发现 / 书源 / 订阅。 */
const RAIL_ORDER: { page: Page; icon: IconName }[] = [
  { page: 'reader', icon: 'book' },
  { page: 'shelf', icon: 'bookmark' },
  { page: 'library', icon: 'home' },
  { page: 'explore', icon: 'sparkles' },
  { page: 'sources', icon: 'file' },
  { page: 'subscriptions', icon: 'rss' },
]

const NAV_LABEL: Record<string, string> = Object.fromEntries(
  PRIMARY_PAGES.map(item => [item.page, item.nav]),
)

/** 数字键 1–6 的真实归属：顺序与 `PRIMARY_PAGES` 一致，不在 rail 里另编一套。 */
const NUMBER_KEY: Record<string, number> = Object.fromEntries(
  PRIMARY_PAGES.map((item, index) => [item.page, index + 1]),
)

/** 设置页下面的子页（规则 / 备份）打开时，rail 仍高亮「设置」。 */
function isCurrent(page: Page, item: Page): boolean {
  if (item === 'settings') {
    const key = page as string
    return key === 'settings' || key === 'rules' || key === 'backup'
  }
  return page === item
}

/**
 * 窗口标题条（骨架）。它不承载产品功能，只是把 Web 界面包装成"本地应用窗口"的样子：
 * 三个圆点 + 居中的「应用名 · 地址」。≥960px 才由 CSS 显示。
 */
export function AppTitlebar({ pageLabel }: { pageLabel: string }) {
  const brand = useSyncExternalStore(subscribeBrand, getBrand, getBrand)
  return (
    <div className="app-titlebar" aria-hidden="true">
      <span className="app-tdots"><i /><i /><i /></span>
      {/*
        照原型 `.tshell`：「应用名 · 我在哪 · 连的是谁」三段居中。
        「我在哪」取当前页名 —— 窗口标题条本来就是给「这是哪个窗口」用的，
        只写域名时两个窗口长得一样。
      */}
      <span className="app-titlebar-name">{brand.displayName} · {pageLabel} · {location.host}</span>
      <span className="app-tdots" />
    </div>
  )
}

export function AppRail({ page, onNavigate, onOpenSkins, onOpenBook, version, revision }: AppRailProps) {
  const brand = useSyncExternalStore(subscribeBrand, getBrand, getBrand)
  const mark = brand.displayName.trim().charAt(0) || 'L'
  const [nowBook, setNowBook] = useState<BookshelfItem | null>(null)
  /*
    「正在阅读」卡的数据：取书架里最近读过、还没读完的那本。
    只在挂载时取一次（切页不重取）；失败就当没有 —— 左栏少一块，不影响导航。
  */
  useEffect(() => {
    let cancelled = false
    api.bookshelf()
      .then(items => {
        if (cancelled) return
        const reading = items
          .filter(item => !item.completed && item.lastReadAt > 0)
          .sort((a, b) => b.lastReadAt - a.lastReadAt)[0] ?? null
        setNowBook(reading)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return (
    <nav className="app-rail" aria-label="侧边导航">
      <button type="button" className="rail-brand" onClick={() => onNavigate('library')} aria-label={brand.displayName}>
        <span className="rail-brand-mark" aria-hidden="true">{mark}</span>
        <span className="rail-brand-text">
          <b>{brand.displayName}</b>
          {version && <small>{version}{revision ? ` · ${revision}` : ''}</small>}
        </span>
      </button>
      <div className="rail-nav">
        {RAIL_ORDER.map(item => (
          <button
            key={item.page}
            type="button"
            className={isCurrent(page, item.page) ? 'is-on' : ''}
            aria-current={isCurrent(page, item.page) ? 'page' : undefined}
            onClick={() => onNavigate(item.page)}
          >
            <Icon name={item.icon} width={16} height={16} />
            <span className="rail-label">{NAV_LABEL[item.page] ?? item.page}</span>
            {NUMBER_KEY[item.page] && <span className="rail-kbd" aria-hidden="true">{NUMBER_KEY[item.page]}</span>}
          </button>
        ))}
      </div>
      {/*
        「正在阅读」一段照原型：分隔线 + 小标题 + 一张书卡。
        没有在读的书时整段不渲染 —— 空着比写「暂无」更像没做完。
      */}
      {nowBook && (
        <>
          <div className="rail-sep" />
          <div className="rail-title">正在阅读</div>
          <button
            type="button"
            className="rail-nowbook"
            onClick={() => onOpenBook?.(nowBook)}
            title={`继续阅读《${nowBook.name}》`}
          >
            <span className="rail-nowbook-cover" aria-hidden="true" />
            <span className="rail-nowbook-text">
              <b>{nowBook.name}</b>
              <small>
                第 {(nowBook.chapterIndex ?? 0) + 1} 章
                {nowBook.totalChapters ? ` · ${Math.round((((nowBook.chapterIndex ?? 0) + 1) / nowBook.totalChapters) * 100)}%` : ''}
              </small>
            </span>
          </button>
        </>
      )}
      <div className="rail-foot">
        <button type="button" onClick={() => onNavigate('settings')}>
          <Icon name="settings" width={16} height={16} />
          <span className="rail-label">设置</span>
          {NUMBER_KEY.settings && <span className="rail-kbd" aria-hidden="true">{NUMBER_KEY.settings}</span>}
        </button>
        <button type="button" onClick={onOpenSkins}>
          <Icon name="moon" width={16} height={16} />
          <span className="rail-label">外观</span>
        </button>
      </div>
    </nav>
  )
}
