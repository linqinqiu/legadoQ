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

export const READER_UI_STORAGE_KEY = 'legado.readerUi'

/** 纯函数：给定存储值判断界面代号；未知值一律回落到 `v3`。 */
export function resolveReaderUiMode(raw: string | null | undefined): ReaderUiMode {
  return raw === 'v4' ? 'v4' : 'v3'
}

/** 读一次 localStorage；读不到（隐私模式、未定义）就按 `v3`。 */
export function readReaderUiMode(): ReaderUiMode {
  try {
    return resolveReaderUiMode(window.localStorage.getItem(READER_UI_STORAGE_KEY))
  } catch {
    return 'v3'
  }
}
