import { useState } from 'react'
import { api } from '../../../lib/api'

/**
 * 正文配图（漫画就是一页页图）的三件事，键都是**原图地址**：
 *
 * - `imageGeneration`：那一张被重取过几次，只用来改浏览器侧的缓存键；
 * - `failedImages`：哪几张取失败了、为什么；
 * - `lightboxSrc`：当前被放大查看的那一张。
 *
 * 以前取失败的那张被 `setAttribute('hidden')` 整块藏掉 —— 于是"这张没取到"与"这一页本来没图"
 * 在界面上是同一个样子（与 RSS 那条「还没到 / 取失败 / 确实没有是三件事」同一个病），
 * 而站点用同一个 URL 换过图时，服务端那份按 `sha256(地址)` 落盘的副本永不过期，用户没有任何出路。
 *
 * 2026-12-07 大改优化 A2 第 3 刀：从 ReaderScreen 搬出，逻辑未改。
 */
export function useReaderImages() {
  // 正文配图点击放大（借鉴 Legado「点击预览图片」）：position:fixed 遮罩，点任意处关闭。
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [imageGeneration, setImageGeneration] = useState<Record<string, number>>({})
  const [failedImages, setFailedImages] = useState<Record<string, string>>({})

  /** 让服务端绕开盘上那份重取一次，成功后换代次（浏览器那份 7 天副本就此作废）。 */
  const refetchChapterImage = async (image: string, referer: string | undefined) => {
    try {
      await api.refreshBookImage(image, referer)
      setImageGeneration(current => ({ ...current, [image]: (current[image] ?? 0) + 1 }))
      setFailedImages(current => {
        const next = { ...current }
        delete next[image]
        return next
      })
    } catch (error) {
      // 站点这次也可能不给：把原因留在这一行，让用户知道"又试了一次，还是不行，是因为什么"。
      setFailedImages(current => ({ ...current, [image]: error instanceof Error ? error.message : '重取失败' }))
    }
  }

  return {
    lightboxSrc,
    setLightboxSrc,
    imageGeneration,
    failedImages,
    setFailedImages,
    refetchChapterImage,
  }
}
