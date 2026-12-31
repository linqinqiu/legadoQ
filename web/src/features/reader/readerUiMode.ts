/**
 * 阅读器界面代号。
 *
 * `v5` = `prototype-turn4-v3.html` 的落地形态（桌面外壳不再被阅读器接管：保留左侧导航栏
 * + 顶栏 + 常驻目录列 + 底栏）；`v3` = 旧界面（窄屏与回退档）。`v4` 外壳已退休，
 * 旧链接/存储里的 `v4` 一律归一到 `v5`。
 *
 * 默认值：**桌面（宿主宽 ≥ 960）走 v5，窄屏继续 v3** —— 原型只覆盖桌面两档窗口，
 * 移动端按单列处理，所以默认值跟着宿主宽度走。
 * 显式选择顺序：URL `?readerUi=v3|v5`（只对本次加载生效）→ `localStorage['legado.readerUi']`
 * → 按宿主宽度取默认。
 */

import { UI_VERSION_STORAGE_KEY } from '../../lib/uiVersion'
import { READER_SPLIT_MIN_HOST } from './interaction/readerPanelState'

export type ReaderUiMode = 'v3' | 'v4' | 'v5'

/** 纯函数：只有桌面两档（v4/v5）才有「分栏 + 常驻目录 + 悬浮笔记」那套形态。 */
export function isDesktopUi(mode: ReaderUiMode): boolean {
  return mode === 'v4' || mode === 'v5'
}

export const READER_UI_STORAGE_KEY = 'legado.readerUi'

/** 纯函数：没有任何显式选择时，桌面回 v5、窄屏回 v3。 */
export function defaultReaderUiMode(hostWidth: number | null | undefined): ReaderUiMode {
  return typeof hostWidth === 'number' && Number.isFinite(hostWidth) && hostWidth >= READER_SPLIT_MIN_HOST
    ? 'v5'
    : 'v3'
}

/** 纯函数：v4 归一到 v5；其余只认精确的 `v3` / `v5`，未知值回落到调用方给的默认档。 */
export function resolveReaderUiMode(
  raw: string | null | undefined,
  fallback: ReaderUiMode = 'v3',
): ReaderUiMode {
  const safeFallback: ReaderUiMode = fallback === 'v4' ? 'v5' : fallback
  if (raw === 'v4' || raw === 'v5') return 'v5'
  return raw === 'v3' ? 'v3' : safeFallback
}

/**
 * 纯函数：URL 参数优先于存储，其次默认档。
 *
 * `?readerUi=` 是「临时看一眼、不改用户设置」的入口，所以只对本次加载生效、不落库；
 * 非法值不覆盖存储，避免手抖把用户的选择打回默认。
 */
export function resolveReaderUiModeFromSearch(
  search: string | null | undefined,
  stored: string | null | undefined,
  fallback: ReaderUiMode = 'v3',
): ReaderUiMode {
  const params = new URLSearchParams(search ?? '')
  const fromUrl = params.get('readerUi')
  if (fromUrl === 'v3') return 'v3'
  if (fromUrl === 'v4' || fromUrl === 'v5') return 'v5'
  /**
   * 整站开关也管阅读器：`?ui=v5` 的意思就是「这一趟全站按 turn4 那版看」，
   * 阅读器不该还留在旧档。v4 已退休，`?ui=v4` 同样归一为 v5。
   */
  const site = params.get('ui')
  if (site === 'v5' || site === 'v4') return 'v5'
  return resolveReaderUiMode(stored, fallback)
}

/** 读一次开关：URL → localStorage → 按当前宿主宽度取默认（隐私模式等异常也回落 v3）。 */
export function readReaderUiMode(): ReaderUiMode {
  try {
    const fallback = defaultReaderUiMode(typeof window === 'undefined' ? 0 : window.innerWidth)
    return resolveReaderUiModeFromSearch(
      window.location.search,
      // 阅读器自己的键优先；没设过就跟整站开关（`legado.uiVersion`）走。
      window.localStorage.getItem(READER_UI_STORAGE_KEY)
        ?? (window.localStorage.getItem(UI_VERSION_STORAGE_KEY) === 'v5' ? 'v5' : null),
      fallback,
    )
  } catch {
    return 'v3'
  }
}

// 密度 2026-12-13 从「独立 localStorage 键」改由阅读设置承载（Q2：与字号同面板可调），
// 类型/默认值/清洗都在 `settingsPanel/readerSettings.ts` 与 `readerConfigRegistry.ts`。
