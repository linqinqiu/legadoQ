import { useEffect, useRef } from 'react'

/**
 * 原生 HLS 判定（2026-12-04 从 effect 里抽出的纯函数）：Safari 系 `canPlayType` 返回
 * 'maybe'/'probably' 就走原生播放，Chrome/Firefox 返回 '' 才需要动态加载 hls.js。
 * 抽出来是为了有判据 —— 两条分支一条会发 bundle 请求、一条不会，行为差别不小。
 */
export function canPlayNativeHls(video: Pick<HTMLVideoElement, 'canPlayType'>): boolean {
  return video.canPlayType('application/vnd.apple.mpegurl') !== ''
}

/**
 * HLS（m3u8）播放器：Chrome/Firefox 原生不认 m3u8，用 hls.js 动态加载（不进首屏包）。
 *
 * 服务端 `/api/book/media` 已把播放列表里的分片、密钥、初始化段都改写成同源代理地址，
 * 所以这里直接把代理地址交给 hls.js 即可；Safari 这类原生支持 HLS 的浏览器走 `canPlayType` 分支。
 */
export function HlsVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    if (!video || !src) return
    let hls: { destroy(): void } | null = null
    let cancelled = false

    if (canPlayNativeHls(video)) {
      video.src = src
      return () => {
        video.removeAttribute('src')
        video.load()
      }
    }

    // light 构建保留常规 HLS（TS/fMP4、AES、音视频、Worker），省掉 DRM/字幕/多音轨等扩展。
    void import('hls.js/light').then(({ default: Hls }) => {
      if (cancelled) return
      if (!Hls.isSupported()) {
        video.src = src
        return
      }
      const instance = new Hls({ enableWorker: true })
      hls = instance
      instance.loadSource(src)
      instance.attachMedia(video)
    }).catch(() => {
      if (!cancelled) video.src = src
    })

    return () => {
      cancelled = true
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [src])

  return <video ref={ref} controls playsInline data-media-type="video" />
}
