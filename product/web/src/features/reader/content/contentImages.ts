// 正文图片预热（0.8.2 结构重排从 ReaderScreen.tsx 逐字拆出）：把 `![图](url)` 提前发给服务端图片代理。
// 只预热外域图；失败静默 —— 渲染层那一张会自己退化成「这张图没取到 + 重取这一张」。
import { contentImageUrl, isSameSiteAsset } from '../interaction/readerInteractions'
import { readerImageSrc } from './readerImage'

/**
 * 图片预热：把一段正文里的 `![图](url)` 地址提前发给服务端图片代理，
 * 趁用户在看首屏时把后续图片取回落盘缓存（代理命中 7 天有效），
 * 滚动/翻页下去就不必每张都等服务端联网一次。漫画章节正文就是一张张图，
 * 这一项直接决定翻页顺不顺。
 * 只预热外域图（站内资产本就在本地）；失败静默 —— 渲染层那一张会自己退化成「这张图没取到 + 重取这一张」。
 */
/**
 * 单次预热的图片上限：图多的一章（漫画/图集）几十张一起发会让连接池和
 * 服务端图片代理同时排队，反而拖慢首屏那一张。超出部分留给渲染层按需取。
 */
export const MAX_WARM_IMAGES = 24

// 已经预热过的地址：ReaderScreen 每次重排都可能再喊一次预热，
// 同一张图重复 new Image() 只是白占连接池。上限只防「翻了一千章还全记着」。
const warmedSrcs = new Set<string>()
const MAX_REMEMBERED_SRCS = 512

/** 浏览器明确说离线时不预热：这些请求必然失败，还会占掉重连后的连接。 */
function offline(): boolean {
  return (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false
}

export function warmContentImages(text: string, page: string | undefined, sourceId?: string) {
  if (!text || offline()) return
  let warmed = 0
  for (const raw of text.split('\n')) {
    if (warmed >= MAX_WARM_IMAGES) break
    const image = contentImageUrl(raw)
    if (!image || isSameSiteAsset(image)) continue
    // 与渲染层同一个地址算法（generation 都是 0），否则预热取回来的那张用不上。
    const src = readerImageSrc(image, page, 0, sourceId)
    if (warmedSrcs.has(src)) continue
    if (warmedSrcs.size >= MAX_REMEMBERED_SRCS) warmedSrcs.clear()
    warmedSrcs.add(src)
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    warmed++
  }
}

/** 只给测试用：清空「已预热」记忆，避免用例之间互相影响。 */
export function resetWarmedContentImages(): void {
  warmedSrcs.clear()
}
