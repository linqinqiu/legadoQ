import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookNote } from '../../../lib/api'
import type { NoteExportMeta } from './noteExport'
import { NotesPanel } from './NotesPanel'
import { clampNotesFloat, defaultNotesFloat, type FloatRect } from './floatPlacement'

const STORAGE_KEY = 'legado.notesFloatRect'

function readSavedRect(viewport: { width: number; height: number }, height: number): FloatRect {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as FloatRect
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && typeof parsed.width === 'number' && typeof parsed.height === 'number') {
        return clampNotesFloat(parsed, viewport)
      }
    }
  } catch {
    /* 隐私模式 / 脏数据：用默认落点 */
  }
  return defaultNotesFloat(viewport, height)
}

/**
 * 浮动笔记面板（B4）：不占栏宽，浮在正文右下，可拖动、可收起。
 *
 * 层级：**不新增一档遮罩** —— 卡片没有 `inset:0` 背景，也没有独立遮罩，定位与划词条同一层；
 * 卡片自己也不写「圆角 + 最大高 + 阴影」三件套（那是 `.dialog-shell` 的几何签名，门禁按它认外壳）。
 *
 * 几何全在 `floatPlacement.ts`，这里只管手势与持久化（`legado.notesFloatRect`）。
 */
export function NotesFloat({ notes, onJump, meta, onClose, onBookmarkHere }: {
  notes: BookNote[]
  onJump: (note: BookNote) => void
  meta?: NoteExportMeta
  onClose: () => void
  onBookmarkHere?: () => void
}) {
  const [rect, setRect] = useState<FloatRect>(() =>
    readSavedRect({ width: window.innerWidth, height: window.innerHeight }, Math.round(window.innerHeight * 0.5)),
  )
  const drag = useRef<{ dx: number; dy: number } | null>(null)

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { dx: event.clientX - rect.x, dy: event.clientY - rect.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [rect.x, rect.y])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    setRect(clampNotesFloat({ ...rect, x: event.clientX - d.dx, y: event.clientY - d.dy }, {
      width: window.innerWidth,
      height: window.innerHeight,
    }))
  }, [rect])

  const onPointerUp = useCallback(() => { drag.current = null }, [])

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rect)) } catch { /* 忽略 */ }
  }, [rect])

  useEffect(() => {
    const onResize = () => setRect(r => clampNotesFloat(r, { width: window.innerWidth, height: window.innerHeight }))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  return (
    <aside className="reader-notes-float" style={{ left: rect.x, top: rect.y, width: rect.width }} data-testid="reader-notes-float">
      <div
        className="reader-notes-float-head"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        role="button"
        aria-label="拖动笔记面板"
      >
        <b>笔记 · {notes.length}</b>
        <button className="icon-btn" onClick={onClose} aria-label="收起浮动笔记">×</button>
      </div>
      <div className="reader-notes-float-body">
        <NotesPanel notes={notes} onJump={onJump} meta={meta} onBookmarkHere={onBookmarkHere} />
      </div>
    </aside>
  )
}
