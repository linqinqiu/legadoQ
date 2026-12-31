import type { LogicalPosition } from './logicalPosition'

export type ProgressSnapshot = {
  chapterUrl: string
  chapterIndex: number
  scrollPosition: number
  position?: LogicalPosition
}

export type ProgressSaveState = {
  saving: boolean
  failed: boolean
}

/**
 * 存档前最后一道守卫：`charOffset<0` 是 A-lite 的「没有可用偏移」占位，只许在内存里
 * 用于段首降级，不许落到服务端；非安全整数同理。这是第二道（第一道在 ReaderScreen
 * 的 readProgressSnapshot），防未来新增调用点绕过组件。
 */
function sanitize(snapshot: ProgressSnapshot): ProgressSnapshot {
  const position = snapshot.position
  if (!position) return snapshot
  if (!Number.isSafeInteger(position.charOffset) || position.charOffset < 0) {
    const { position: _dropped, ...rest } = snapshot
    return rest
  }
  return snapshot
}

export function createProgressSaver(save: (snapshot: ProgressSnapshot) => Promise<unknown>) {
  let pending: ProgressSnapshot | (() => ProgressSnapshot | null) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let state: ProgressSaveState = { saving: false, failed: false }
  const listeners = new Set<() => void>()

  const updateState = (next: ProgressSaveState) => {
    if (state.saving === next.saving && state.failed === next.failed) return
    state = next
    listeners.forEach(listener => listener())
  }

  const cancelTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const drain = async () => {
    updateState({ saving: true, failed: state.failed })
    while (pending !== null) {
      cancelTimer()
      const raw = typeof pending === 'function' ? pending() : pending
      pending = null
      if (raw === null) continue
      const snapshot = sanitize(raw)
      try {
        await save(snapshot)
      } catch {
        if (pending !== null) {
          updateState({ saving: true, failed: true })
          continue
        }
        pending = snapshot
        updateState({ saving: false, failed: true })
        return
      }
    }
    updateState({ saving: false, failed: false })
  }

  const flush = () => {
    cancelTimer()
    if (!state.saving && pending !== null) void drain()
  }

  return {
    schedule(readSnapshot: () => ProgressSnapshot | null) {
      pending = readSnapshot
      if (timer === null) timer = setTimeout(flush, 1200)
    },
    persist(snapshot: ProgressSnapshot) {
      pending = snapshot
      flush()
    },
    flush,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
