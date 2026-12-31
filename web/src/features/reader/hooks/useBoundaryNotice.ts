import { useCallback, useEffect, useRef, useState } from 'react'

/** 章末/首章提示条自动消失的时长（毫秒）。 */
const HOLD_MS = 1400

/**
 * 阅读器边界提示条（「已是第一章」「已是最后一章」这类）。
 *
 * 2026-12-07 大改优化 A2 第 4 刀：从 ReaderScreen 搬出，逻辑未改——
 * 同一条消息重复触发时重新计时，而不是排队；卸载时清掉定时器。
 */
export function useBoundaryNotice() {
  const [boundaryMessage, setBoundaryMessage] = useState('')
  const boundaryTimerRef = useRef<number | null>(null)

  const showBoundaryNotice = useCallback((msg: string) => {
    setBoundaryMessage(msg)
    if (boundaryTimerRef.current !== null) window.clearTimeout(boundaryTimerRef.current)
    boundaryTimerRef.current = window.setTimeout(() => {
      boundaryTimerRef.current = null
      setBoundaryMessage('')
    }, HOLD_MS)
  }, [])

  useEffect(() => () => { if (boundaryTimerRef.current !== null) window.clearTimeout(boundaryTimerRef.current) }, [])

  return { boundaryMessage, showBoundaryNotice }
}
