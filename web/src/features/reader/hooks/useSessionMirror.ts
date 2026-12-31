import { useCallback, useEffect, useReducer, useRef } from 'react'
import { createSession, reduceSession } from '../core/session'
import { emptyPosition } from '../core/types'
import type { ChapterRef, LayoutMode, ReaderSession } from '../core/types'

/**
 * A3-1：**只读镜像**。
 *
 * 外壳（`ReaderScreen`）仍然自己维护 `chapterIndex` / `settings.pageMode`，这里只是把同一份
 * 事实喂给 `core/session` 的 reducer，让「模型里的当前章」与「外壳看到的当前章」始终一致 ——
 * 为 A3-2 接管导航铺路，但**不接管任何写入**：本模块不回写外壳状态。
 *
 * 为什么先做镜像而不是直接接管：接管要一次改掉外壳里全部换章入口（翻页/切章、目录跳转、
 * 首屏恢复、章末提示条，以及把它传给子 hook 的那一处），一旦模型与外壳语义有偏差，偏差会直接
 * 变成翻页/跳转 bug。镜像阶段的判据是「一致」，不是「接管」。
 */
export type MirrorChapter = { index: number; url: string; title: string; isVolume?: boolean }

/** 目录 → reducer 的 `ChapterRef[]`：`index` 按**当前顺序**重排（规则里认章的身份是 `url`）。 */
export function chapterRefsOf(chapters: readonly MirrorChapter[]): ChapterRef[] {
  return chapters.map((chapter, index) => ({
    index,
    url: chapter.url,
    title: chapter.title,
    ...(chapter.isVolume ? { isVolume: true } : {}),
  }))
}

export type SessionMirrorInput = {
  bookUrl: string
  sourceId: string
  chapters: readonly MirrorChapter[]
  /**
   * 外壳观察到的当前章。A3-3 之后**只有纯函数判据用得到它**（`mirrorSession`/`mirrorMatches`），
   * hook 自己不再拿它重放 jump —— 模型是唯一真源，换章只会经 `jump()` 进来。
   */
  chapterIndex?: number
  layout: LayoutMode
  /**
   * A3-3：模型成为唯一真源之后，**首帧的当前章由模型自己决定**。
   *
   * 外壳不再有 `chapterIndex` state 可以在 `useState(startIndex)` 里种下初值，所以恢复进度
   * 算出来的起始章必须从这里进模型：初始化时直接 `currentIndex = initialChapterIndex`，
   * 等目录到达后 `chapters` 动作再按 URL 找回（目录里没有这条 URL 才夹取）。
   */
  initialChapterIndex?: number
}

/**
 * 纯函数版：把外壳的四个事实按固定顺序喂给 reducer。
 *
 * 与 hook 里的 effect 顺序一一对应（open → chapters → jump → layout），抽出来是为了能
 * 在 `test/` 里在没有 React 的情况下断言「镜像最终等于外壳」。
 */
export function mirrorSession(state: ReaderSession, input: SessionMirrorInput): ReaderSession {
  let next = reduceSession(state, { type: 'open', bookUrl: input.bookUrl, sourceId: input.sourceId })
  next = reduceSession(next, { type: 'chapters', chapters: chapterRefsOf(input.chapters) })
  next = reduceSession(next, { type: 'jump', target: { chapterIndex: input.chapterIndex ?? 0, position: emptyPosition() } })
  next = reduceSession(next, { type: 'layout', layout: input.layout })
  return next
}

/** 镜像是否与外壳一致（A3-1 的唯一判据）。目录为空时没有「当前章」可比，视为一致。 */
export function mirrorMatches(session: ReaderSession, input: SessionMirrorInput): boolean {
  if (session.chapters.length === 0) return input.chapters.length === 0
  return session.currentIndex === (input.chapterIndex ?? session.currentIndex) && session.layout === input.layout
}

export type SessionMirrorHandle = {
  /** 当前模型状态（只读；渲染到 `data-session-index` 供门禁比对）。 */
  session: ReaderSession
  /**
   * A3-2：**换章的唯一入口**里「模型先动」的那一半。
   *
   * 外壳的所有换章入口（翻页/切章、目录跳转、换源、续接推进、目录自愈）统一走
   * `ReaderScreen.goToChapter`，它先调这里再改外壳状态 —— 于是模型不再只是"事后跟随的
   * 镜像"，而是写入的先行者。任何绕过入口直接 setState 的写法都会让「模型先行、外壳落后」
   * 在屏幕上现形，被判据 11 抓到。
   */
  jump: (chapterIndex: number) => void
}

export function useSessionMirror(input: SessionMirrorInput): SessionMirrorHandle {
  const [session, dispatch] = useReducer(reduceSession, undefined, () => ({
    ...createSession(input.bookUrl, input.sourceId, input.layout),
    currentIndex: input.initialChapterIndex ?? 0,
  }))

  /**
   * `open` 只在**书真换了**的时候发。
   *
   * A3-3 之前可以无条件发：外壳自己还持有 `chapterIndex`，open 把模型打回 0 也会被外壳的
   * 下一次 jump 重放纠正。模型成为唯一真源之后，无条件 open 会把首帧种下的恢复进度（
   * `initialChapterIndex`）冲掉 —— 判据里表现为「保存的章节 index 0 !== 1」。
   * 首个 bookKey 只登记不派发：初始 state 已经带着起始章建好了。
   */
  const bookKeyRef = useRef<string | null>(null)
  const bookKey = `${input.bookUrl}#${input.sourceId}`
  useEffect(() => {
    if (bookKeyRef.current === bookKey) return
    const first = bookKeyRef.current === null
    bookKeyRef.current = bookKey
    if (first) return
    dispatch({ type: 'open', bookUrl: input.bookUrl, sourceId: input.sourceId })
  }, [bookKey, input.bookUrl, input.sourceId])

  useEffect(() => {
    dispatch({ type: 'chapters', chapters: chapterRefsOf(input.chapters) })
  }, [input.chapters])

  useEffect(() => {
    dispatch({ type: 'layout', layout: input.layout })
  }, [input.layout])

  const jump = useCallback((chapterIndex: number) => {
    dispatch({ type: 'jump', target: { chapterIndex, position: emptyPosition() } })
  }, [])

  return { session, jump }
}
