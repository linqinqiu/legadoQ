import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { type Chapter, book } from '../../lib/api'
import {
  ChapterContentCache,
  type ReaderFetchedContent,
} from './content/chapterContentCache'

export type { ReaderFetchedContent }

export interface ReaderChapterProgress {
  scrollPosition?: number
  charOffset?: number
  paragraphAnchor?: string | null
  positionChecksum?: string | null
}

export interface ReaderChapterContentOptions {
  chapter: Chapter | undefined
  chapters: Chapter[]
  sourceId: string
  bookUrl: string
  startIndex: number
  /**
   * 首屏恢复用的存档位置（由 onLoaded 闭包读取）。**不参与**正文加载 effect：
   * 保存成功后 onSaved 会把服务端进度回写进来，若它进依赖数组，加载 effect 会重跑、
   * onLoaded 再按「已恢复」走一遍首屏逻辑，把刚翻到的页重置回存档位置（实测 1.2s 后）。
   */
  progress?: ReaderChapterProgress | null
  /** 正文落地后的阅读器簿记（字数、缓存标记、首屏定位、图片预热）。 */
  onLoaded: (content: string, mediaUrl: string | null, chapter: Chapter) => void
}

/**
 * 章节正文加载：状态、预取、请求与取消都在这里，阅读器只做「正文到了之后」的簿记。
 *
 * 从 `ReaderScreen.tsx` 整段搬出来（第二刀）。三个容易改坏的细节原样保留：
 * - 用 `useLayoutEffect`：预载命中时正文在绘制前就换好，不会先闪一帧骨架屏；
 * - 预取缓存只留最近 12 章：只增不清的 Map 会跟着长书无界增长；
 * - `onLoaded` 放在 ref 里而不是依赖数组：它是阅读器每次渲染新建的回调，进依赖会让
 *   加载 effect 每帧重跑（表现为"正文反复重新请求"）。
 *
 * 缓存与在飞去重收进 `content/chapterContentCache.ts`（R2/H2）：键是「书源 + 书 + 章」，
 * 换书/换源后同一个 chapterUrl 不再命中上一本的正文；`clear()` 之后迟到的回包也不许写回。
 */
export function useReaderChapterContent({
  chapter,
  chapters,
  sourceId,
  bookUrl,
  startIndex,
  onLoaded,
}: ReaderChapterContentOptions) {
  const [content, setContent] = useState('')
  const [mediaUrl, setMediaUrl] = useState<string | null>(null)
  const [loadedChapterUrl, setLoadedChapterUrl] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)

  /** 手动重试：自增一次就让加载 effect 重跑（正文失败时界面上的"重新加载"）。 */
  const [reloadToken, setReloadToken] = useState(0)
  const onLoadedRef = useRef(onLoaded)
  onLoadedRef.current = onLoaded

  const cacheRef = useRef<ChapterContentCache | null>(null)
  if (!cacheRef.current) {
    cacheRef.current = new ChapterContentCache(async (identity, signal) => {
      // signal 由缓存按「还有几个人在等」决定要不要真掐：单方取消不连累共享请求（R3）。
      const result = await book.content(identity.sourceId, identity.chapterUrl, identity.bookUrl, signal)
      return { content: result.content, mediaUrl: result.mediaUrl ?? null }
    })
  }

  /**
   * 预取请求的「代际」控制器：换书/换源或关闭阅读器时中止上一代预取。
   * 主加载另有自己的 controller（useLayoutEffect），这里只收后台预取，两者互不连累。
   */
  const preloadAbortRef = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    preloadAbortRef.current?.abort()
    preloadAbortRef.current = new AbortController()
    return () => {
      preloadAbortRef.current?.abort()
      preloadAbortRef.current = null
    }
  }, [sourceId, bookUrl])

  /**
   * 单一正文获取口（R3）——缓存命中直接回、同身份在飞复用同一个 Promise，
   * 否则发起请求并写预载缓存。续接窗口、向前接章、预取三条路径都走这里，
   * 消除"同一章被请求两次"（hook 的 preload 已在飞时，续接窗口不再另发一次）。
   *
   * 只管"取 + 缓存"；图片预热仍由调用方决定（预取不需要、续接窗口才要），
   * 避免把渲染层的关注点塞进获取层。
   */
  const fetchContent = useCallback((url: string, signal?: AbortSignal): Promise<ReaderFetchedContent | null> =>
    cacheRef.current!.request({ sourceId, bookUrl, chapterUrl: url }, signal), [bookUrl, sourceId])

  const preload = useCallback((index: number, step: 1 | -1) => {
    const controller = preloadAbortRef.current
    if (!controller || controller.signal.aborted) return
    let j = index + step
    while (j >= 0 && j < chapters.length && (chapters[j].isVolume || !chapters[j].url)) j += step
    const target = chapters[j]
    if (!target || !target.url) return
    // 预取属于「这一本书的这一代」后台流量：换书/关阅读器就一起掐掉，别让它在切走后继续占连接。
    void fetchContent(target.url, controller.signal)
  }, [chapters, fetchContent])

  const preloadNextChapter = useCallback((index: number) => preload(index, 1), [preload])
  const preloadPrevChapter = useCallback((index: number) => preload(index, -1), [preload])
  const clearPreload = useCallback(() => cacheRef.current?.clear(), [])

  /** 正文被服务端改写/重切目录后忘掉这一章：只删当前书籍身份，不误删别本书同 URL 的缓存。 */
  const forgetCachedContent = useCallback((url: string) => {
    cacheRef.current?.forget({ sourceId, bookUrl, chapterUrl: url })
  }, [bookUrl, sourceId])

  /**
   * 重拉当前章：先把这个 URL 的预取缓存删掉，否则重试会直接命中那份旧的
   * （失败时通常是空的，但"正文加载到一半被取消"这类也会留一条）。
   */
  const reload = useCallback(() => {
    if (!chapter) return
    forgetCachedContent(chapter.url)
    setReloadToken(token => token + 1)
  }, [chapter?.url, forgetCachedContent])

  useLayoutEffect(() => {
    let cancelled = false
    setLoading(true)
    setMessage('')
    if (!chapter) {
      setContent('')
      setMediaUrl(null)
      setLoadedChapterUrl('')
      setLoading(false)
      return () => {
        cancelled = true
      }
    }
    const apply = (nextContent: string, nextMediaUrl: string | null) => {
      if (cancelled) return
      setContent(nextContent)
      setMediaUrl(nextMediaUrl)
      setLoadedChapterUrl(chapter.url)
      onLoadedRef.current(nextContent, nextMediaUrl, chapter)
      setLoading(false)
    }
    // 主加载也必须走 fetchContent：直接 book.content 会绕过预取缓存与在飞表，
    // 首屏就会跟续接窗口/预取各发一次同一章（2026-12-05 真浏览器门禁量到 3 次 1 条地址）。
    // 换章/关阅读器时真把请求掐掉，而不是只丢结果干等网络（R3）。
    const controller = new AbortController()
    void fetchContent(chapter.url, controller.signal)
      .then(result => {
        if (!result) {
          if (!cancelled) setMessage('无法读取正文')
          return
        }
        apply(result.content, result.mediaUrl ?? null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [chapter, sourceId, bookUrl, startIndex, reloadToken, fetchContent])

  return {
    content,
    setContent,
    mediaUrl,
    setMediaUrl,
    loadedChapterUrl,
    setLoadedChapterUrl,
    message,
    setMessage,
    loading,
    setLoading,
    fetchContent,
    forgetCachedContent,
    preloadNextChapter,
    preloadPrevChapter,
    clearPreload,
    reload,
  }
}
