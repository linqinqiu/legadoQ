/**
 * 阅读器界面代号（B1）。
 *
 * `v3` = 现行界面（默认，逐像素不变）；`v4` = 桌面端原型 `prototype-v0.4.html` 的落地形态。
 *
 * 为什么先做成开关而不是直接替换：原型是视觉真源、产品是行为真源，两者合并时先让
 * 两套外壳共存一段时间，出问题只要把 localStorage 里的一个键去掉就回退到旧界面。
 * 开关只影响阅读器根节点的类名与 `data-reader-ui`，不参与任何状态机。
 */

export type ReaderUiMode = 'v3' | 'v4'

export type ReaderDensity = 'comfortable' | 'compact'

export const READER_UI_STORAGE_KEY = 'legado.readerUi'

export const READER_DENSITY_STORAGE_KEY = 'legado.readerDensity'

/** 纯函数：给定存储值判断界面代号；未知值一律回落到 `v3`。 */
export function resolveReaderUiMode(raw: string | null | undefined): ReaderUiMode {
  return raw === 'v4' ? 'v4' : 'v3'
}

/** 纯函数：只有精确的 `compact` 才是紧凑档，其余（含未知值）都是舒适档。 */
export function resolveReaderDensity(raw: string | null | undefined): ReaderDensity {
  return raw === 'compact' ? 'compact' : 'comfortable'
}

/**
 * 纯函数：URL 参数优先于存储。
 *
 * `?readerUi=v4` 是「临时看一眼原型、不改用户设置」的入口，所以只对本次加载生效、不落库；
 * 非法值不覆盖存储，避免手抖把用户的选择打回默认。
 */
export function resolveReaderUiModeFromSearch(
  search: string | null | undefined,
  stored: string | null | undefined,
): ReaderUiMode {
  const fromUrl = new URLSearchParams(search ?? '').get('readerUi')
  if (fromUrl === 'v4' || fromUrl === 'v3') return fromUrl
  return resolveReaderUiMode(stored)
}

/** 读一次开关：URL → localStorage → `v3`（隐私模式等异常也回落 `v3`）。 */
export function readReaderUiMode(): ReaderUiMode {
  try {
    return resolveReaderUiModeFromSearch(
      window.location.search,
      window.localStorage.getItem(READER_UI_STORAGE_KEY),
    )
  } catch {
    return 'v3'
  }
}

/** 读一次密度：只有 v4 会消费它，读不到按舒适档。 */
export function readReaderDensity(): ReaderDensity {
  try {
    return resolveReaderDensity(window.localStorage.getItem(READER_DENSITY_STORAGE_KEY))
  } catch {
    return 'comfortable'
  }
}

