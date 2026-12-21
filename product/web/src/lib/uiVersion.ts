/**
 * 整站界面版本。
 *
 * v5 是当前唯一正式外壳（`prototype-turn4-v3.html` 的落地形态）：左侧栏 + 页面头 52px
 * 平顶带 + 控件 32px，不再有窗口标题条。v4 外壳已退休，旧存储值/URL 一律归一到 v5。
 * 阅读器那一侧另有 `readerUiMode.ts` 的 `?readerUi=v3|v5`，两者互不覆盖：管理页按
 * `data-ui` 走，阅读器按 `data-reader-ui` 走。
 *
 * 读取顺序：URL `?ui=v5`（只对本次加载生效）→ `localStorage['legado.uiVersion']` → 默认 `v5`。
 */

export type UiVersion = 'v4' | 'v5'

export const UI_VERSION_STORAGE_KEY = 'legado.uiVersion'

/** 纯函数：v4 是退休档，读到就归一到 v5；非法值回落到调用方给的默认档。 */
export function resolveUiVersion(raw: string | null | undefined, fallback: UiVersion = 'v5'): UiVersion {
  if (raw === 'v4' || raw === 'v5') return 'v5'
  return fallback === 'v4' ? 'v5' : fallback
}

/** 纯函数：URL 参数优先于存储（`?ui=` 是「看一眼，不改设置」的入口）。 */
export function resolveUiVersionFromSearch(
  search: string | null | undefined,
  stored: string | null | undefined,
  fallback: UiVersion = 'v5',
): UiVersion {
  const fromUrl = new URLSearchParams(search ?? '').get('ui')
  if (fromUrl === 'v5' || fromUrl === 'v4') return 'v5'
  return resolveUiVersion(stored, fallback)
}

/** 读一次开关：隐私模式/无 localStorage 时回落 v5。 */
export function readUiVersion(): UiVersion {
  try {
    return resolveUiVersionFromSearch(
      typeof window === 'undefined' ? null : window.location.search,
      typeof window === 'undefined' ? null : window.localStorage.getItem(UI_VERSION_STORAGE_KEY),
    )
  } catch {
    return 'v5'
  }
}

/** 落存储 + 立刻挂到 `<html data-ui>`，不刷新也能换（`applyUiVersion` 负责挂）。 */
export function writeUiVersion(version: UiVersion): void {
  const normalized: UiVersion = version === 'v4' ? 'v5' : version
  try {
    window.localStorage.setItem(UI_VERSION_STORAGE_KEY, normalized)
  } catch {
    // 隐私模式写不进去就只在本次生效，不报错
  }
  applyUiVersion(normalized)
}

/** 把版本挂到根节点：CSS 只认 `html[data-ui="v5"]`，不靠类名叠加。 */
export function applyUiVersion(version: UiVersion): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.ui = version === 'v4' ? 'v5' : version
}
