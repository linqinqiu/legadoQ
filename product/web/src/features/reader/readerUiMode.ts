/**
 * 阅读器界面代号（B1 / B5 默认档）。
 *
 * `v4` = 桌面端原型 `prototype-v0.4.html` 的落地形态；`v3` = 旧界面（保留作回退档）。
 *
 * 默认值：**桌面（宿主宽 ≥ 960）走 v4，窄屏继续 v3** —— 原型只覆盖桌面两档窗口，
 * 移动端按 Q3 单列下一刀，所以默认值也跟着宿主宽度走，不在窄屏上提前铺开。
 * 显式选择顺序：URL `?readerUi=v3|v4`（只对本次加载生效）→ `localStorage['legado.readerUi']`
 * → 按宿主宽度取默认。两档都能强制，回退不需要改代码。
 */

import { READER_SPLIT_MIN_HOST } from './interaction/readerPanelState'

export type ReaderUiMode = 'v3' | 'v4'

export const READER_UI_STORAGE_KEY = 'legado.readerUi'

/** 纯函数：没有任何显式选择时，桌面回 v4、窄屏回 v3。 */
export function defaultReaderUiMode(hostWidth: number | null | undefined): ReaderUiMode {
  return typeof hostWidth === 'number' && Number.isFinite(hostWidth) && hostWidth >= READER_SPLIT_MIN_HOST
    ? 'v4'
    : 'v3'
}

/** 纯函数：显式值只有精确的 `v4` / `v3` 生效，其余（含未知值）回落到调用方给的默认档。 */
export function resolveReaderUiMode(
  raw: string | null | undefined,
  fallback: ReaderUiMode = 'v3',
): ReaderUiMode {
  return raw === 'v4' || raw === 'v3' ? raw : fallback
}

/**
 * 纯函数：URL 参数优先于存储，其次默认档。
 *
 * `?readerUi=v4` 是「临时看一眼、不改用户设置」的入口，所以只对本次加载生效、不落库；
 * 非法值不覆盖存储，避免手抖把用户的选择打回默认。
 */
export function resolveReaderUiModeFromSearch(
  search: string | null | undefined,
  stored: string | null | undefined,
  fallback: ReaderUiMode = 'v3',
): ReaderUiMode {
  const fromUrl = new URLSearchParams(search ?? '').get('readerUi')
  if (fromUrl === 'v4' || fromUrl === 'v3') return fromUrl
  return resolveReaderUiMode(stored, fallback)
}

/** 读一次开关：URL → localStorage → 按当前宿主宽度取默认（隐私模式等异常也回落 v3）。 */
export function readReaderUiMode(): ReaderUiMode {
  try {
    const fallback = defaultReaderUiMode(typeof window === 'undefined' ? 0 : window.innerWidth)
    return resolveReaderUiModeFromSearch(
      window.location.search,
      window.localStorage.getItem(READER_UI_STORAGE_KEY),
      fallback,
    )
  } catch {
    return 'v3'
  }
}

// 密度 2026-12-13 从「独立 localStorage 键」改由阅读设置承载（Q2：与字号同面板可调），
// 类型/默认值/清洗都在 `settingsPanel/readerSettings.ts` 与 `readerConfigRegistry.ts`。
