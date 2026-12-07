import { useCallback, useEffect, useReducer } from 'react'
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
  chapterIndex: number
  layout: LayoutMode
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
  next = reduceSession(next, { type: 'jump', target: { chapterIndex: input.chapterIndex, position: emptyPosition() } })
  next = reduceSession(next, { type: 'layout', layout: input.layout })
  return next
}

/** 镜像是否与外壳一致（A3-1 的唯一判据）。目录为空时没有「当前章」可比，视为一致。 */
export function mirrorMatches(session: ReaderSession, input: SessionMirrorInput): boolean {
  if (session.chapters.length === 0) return input.chapters.length === 0
  return session.currentIndex === input.chapterIndex && session.layout === input.layout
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
  const [session, dispatch] = useReducer(reduceSession, undefined, () =>
    createSession(input.bookUrl, input.sourceId, input.layout),
  )

  useEffect(() => {
    dispatch({ type: 'open', bookUrl: input.bookUrl, sourceId: input.sourceId })
  }, [input.bookUrl, input.sourceId])

  useEffect(() => {
    dispatch({ type: 'chapters', chapters: chapterRefsOf(input.chapters) })
  }, [input.chapters])

  // 目录变化也要重放一次 jump：新目录可能让外壳的下标与模型夹取后的下标不同（例如换源后目录变短）。
  useEffect(() => {
    dispatch({ type: 'jump', target: { chapterIndex: input.chapterIndex, position: emptyPosition() } })
  }, [input.chapterIndex, input.chapters])

  useEffect(() => {
    dispatch({ type: 'layout', layout: input.layout })
  }, [input.layout])

  const jump = useCallback((chapterIndex: number) => {
    dispatch({ type: 'jump', target: { chapterIndex, position: emptyPosition() } })
  }, [])

  return { session, jump }
}
