import type { Dispatch, SetStateAction } from 'react'
import { readerImageSrc } from '../content/readerImage'
import type { ReaderSettings } from '../settingsPanel/readerSettings'

/**
 * 「这张图长什么样」的三种画法（2026-12-08 大改优化 A2-6：从 `ReaderScreen.tsx` 搬出，逐字未改）。
 *
 * 三件事放在一起，因为它们共用同一套状态与同一条出路：
 * - 取失败的那一行：说清失败了、为什么，并给一条「重取这一张」；
 * - 正文里的 `![图片](url)` 占位行：还原成走代理的 `<img>`，点开进灯箱；
 * - 漫画的一页：同一套地址算法、同一条失败出路。
 *
 * 「什么时候画哪一行」仍留在 `ReaderScreen`（段落 / 图片的分派、漫画一屏的容器与页码角标）：
 * 那边要的是章节归属与翻页状态，这里只管这张图本身。
 *
 * 依赖全部走 `ReaderImageBlockContext` 显式传进来 —— 以前它们是 `ReaderScreen` 里的闭包，
 * 搬出来之后没有隐式依赖，谁改这里都得说清要哪个值。
 */
export interface ReaderImageBlockContext {
  /** 原图地址 → 重取过几次。只用来改浏览器侧的缓存键，不进服务端那份副本。 */
  imageGeneration: Record<string, number>
  /** 原图地址 → 失败原因。取失败的那一张**不许**被静默藏掉（见下）。 */
  failedImages: Record<string, string>
  setFailedImages: Dispatch<SetStateAction<Record<string, string>>>
  /** 让服务端绕开盘上那份重取一次。 */
  refetchChapterImage: (image: string, referer: string | undefined) => void | Promise<void>
  /** 点开预览（灯箱）。 */
  setLightboxSrc: (src: string | null) => void
  pageMode: ReaderSettings['pageMode']
  /** 分页模式下图片加载完要重新量一次页数（图片高度此前按 3:4 占位）。 */
  measurePagination: () => void
}

/**
 * 取图失败的那一行：说清失败了、为什么，并给一条「重取这一张」的出路。
 * 正文配图与漫画单图共用这一处，避免两套文案与两条重取路径。
 */
export function renderImageFailure(
  ctx: ReaderImageBlockContext,
  image: string,
  referer: string | undefined,
  key?: number,
) {
  return (
    <p key={key} className="reader-image-failed">
      <span>{ctx.failedImages[image] ?? '这张图没取到'}</span>
      <button type="button" className="link-button" onClick={event => { event.stopPropagation(); void ctx.refetchChapterImage(image, referer) }}>重取这一张</button>
    </p>
  )
}

/**
 * 正文里的一张配图。
 *
 * `referer` 用**这一段属于哪一章**：续接进来的下一章的图，不能拿锚点章的地址当来源。
 * `sourceId` 只有正文配图传（走服务端代取时用它定位书源），漫画单图那一路不传。
 */
export function renderContentImage(
  ctx: ReaderImageBlockContext,
  image: string,
  referer: string | undefined,
  index: number,
  sourceId: string,
  isFullImage: boolean,
) {
  // 本地 EPUB 的插图本来就是站内地址，再过一道图片代理是错的（那一层只收 http(s)）
  const src = readerImageSrc(image, referer, ctx.imageGeneration[image] ?? 0, sourceId)
  const failure = ctx.failedImages[image]
  if (failure) {
    // 取失败不当成"没有图"藏起来：这一行说清失败了、为什么，并给一条出路。
    return renderImageFailure(ctx, image, referer, index)
  }
  return (
    <figure key={index} className={`reader-paragraph-image${isFullImage ? ' is-full' : ''}`}>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        role="button"
        tabIndex={0}
        // 图没加载出来之前按 3:4 预留高度：否则分页量的时候图片高度是 0，量完图一进来页面就错位。
        // 加载完把比例交还给图片本身（真实宽高比），并在分页模式下重新量一次。
        style={{ cursor: 'zoom-in', aspectRatio: '3 / 4' }}
        onClick={event => { event.stopPropagation(); ctx.setLightboxSrc(src) }}
        onLoad={event => {
          const element = event.currentTarget
          element.style.aspectRatio = 'auto'
          if (ctx.pageMode === 'paginate') window.requestAnimationFrame(() => ctx.measurePagination())
        }}
        onError={event => {
          event.currentTarget.hidden = true
          ctx.setFailedImages(current => (current[image] ? current : { ...current, [image]: '这张图没取到' }))
        }}
      />
    </figure>
  )
}

/**
 * 漫画一屏里的第 `index` 张。翻页交给 `goNextPage` / `goPrevPage`，这里只画这一张；
 * 失败仍复用「重取这一张」的出路。
 */
export function renderMangaPage(
  ctx: ReaderImageBlockContext,
  index: number,
  image: string | undefined,
  referer: string | undefined,
) {
  if (!image) return null
  const src = readerImageSrc(image, referer, ctx.imageGeneration[image] ?? 0)
  if (ctx.failedImages[image]) return renderImageFailure(ctx, image, referer, index)
  return (
    <img
      key={index}
      className="manga-page-image"
      src={src}
      alt=""
      decoding="async"
      onClick={event => { event.stopPropagation(); ctx.setLightboxSrc(src) }}
      onError={event => {
        event.currentTarget.hidden = true
        ctx.setFailedImages(current => (current[image] ? current : { ...current, [image]: '这张图没取到' }))
      }}
    />
  )
}
