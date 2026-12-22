import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { progress } from '../../lib/api'
import { createProgressSaver, type ProgressSnapshot } from './content/progressSaver'
import type { ReadingProgress } from '../../lib/api/types'

type Options = {
  sourceId: string
  bookUrl: string
  readSnapshot: () => ProgressSnapshot | null
  /** G1-03：写前版本号；返回 undefined 表示没读到（不带 If-Match）。 */
  readEpoch?: () => number | undefined
  /** 写成功后回传服务端版本号，供下一次写入继续带 If-Match。 */
  onSaved?: (progress: ReadingProgress) => void
}

export function useReaderProgress({ sourceId, bookUrl, readSnapshot, readEpoch, onSaved }: Options) {
  const readEpochRef = useRef(readEpoch)
  const onSavedRef = useRef(onSaved)
  readEpochRef.current = readEpoch
  onSavedRef.current = onSaved
  const saver = useMemo(() => createProgressSaver(async snapshot => {
    const saved = await progress.save(
      sourceId,
      bookUrl,
      snapshot.chapterUrl,
      snapshot.chapterIndex,
      snapshot.scrollPosition,
      snapshot.position,
      readEpochRef.current?.(),
    )
    onSavedRef.current?.(saved)
    return saved
  }), [sourceId, bookUrl])
  const state = useSyncExternalStore(saver.subscribe, saver.getState, saver.getState)

  const schedule = useCallback(() => {
    saver.schedule(readSnapshot)
  }, [readSnapshot, saver])

  const persist = useCallback(() => {
    const snapshot = readSnapshot()
    if (snapshot) saver.persist(snapshot)
    else saver.flush()
  }, [readSnapshot, saver])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') persist()
    }
    window.addEventListener('online', persist)
    window.addEventListener('pagehide', persist)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('online', persist)
      window.removeEventListener('pagehide', persist)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      saver.flush()
    }
  }, [persist, saver])

  return { schedule, persist, state }
}
