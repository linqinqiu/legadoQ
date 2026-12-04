import { useCallback, useEffect, useRef, useState } from 'react'
import { clampPan, clampScale, toggleScale, wheelScale, zoomAt, type Pan } from './content/imageZoom'

/**
 * 正文配图灯箱（P1 补齐：缩放 / 拖拽 / 双击复位）。
 *
 * 交互契约：
 * - 滚轮缩放（以指针为不动点），放大后拖动平移，双击在 1×/2× 间切换；
 * - `Esc` 或点背景关闭；拖动结束不触发关闭；
 * - 缩放与平移只作用于这一张图，关闭即丢弃，不写设置。
 */
export function ReaderImageLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const dragRef = useRef<{ x: number; y: number; pan: Pan; moved: boolean } | null>(null)
  const scaleRef = useRef(1)
  scaleRef.current = scale

  useEffect(() => {
    setScale(1)
    setPan({ x: 0, y: 0 })
  }, [src])


  const baseSize = useCallback((): { width: number; height: number; viewWidth: number; viewHeight: number } | null => {
    const img = imgRef.current
    const box = boxRef.current
    if (!img || !box) return null
    const rect = img.getBoundingClientRect()
    const boxRect = box.getBoundingClientRect()
    return {
      width: rect.width / scale,
      height: rect.height / scale,
      viewWidth: boxRect.width,
      viewHeight: boxRect.height,
    }
  }, [scale])

  const applyZoom = useCallback((nextScale: number, pointX: number, pointY: number) => {
    const size = baseSize()
    setScale(current => {
      const target = clampScale(nextScale)
      if (target === current) return current
      setPan(currentPan => {
        const zoomed = zoomAt(currentPan, current, target, pointX, pointY)
        return size ? clampPan(zoomed, target, size.width, size.height, size.viewWidth, size.viewHeight) : zoomed
      })
      return target
    })
  }, [baseSize])

  /** 放大后方向键平移：看图时手可以离开鼠标，键盘也要能挪到边角（每次 32px，夹在平移范围内）。 */
  const panBy = (dx: number, dy: number) => {
    const size = baseSize()
    setPan(current => {
      const next = { x: current.x + dx, y: current.y + dy }
      return size ? clampPan(next, scaleRef.current, size.width, size.height, size.viewWidth, size.viewHeight) : next
    })
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (scaleRef.current <= 1) return
      const step = 32
      const dx = event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0
      const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0
      if (dx === 0 && dy === 0) return
      event.preventDefault()
      panBy(dx, dy)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, baseSize])

  // 滚轮必须用原生非 passive 监听：React 的 onWheel 在 Chrome 下是 passive 的，
  // preventDefault 会被忽略，缩放的同时背景页面还会跟着滚。
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const handle = (event: WheelEvent) => {
      event.preventDefault()
      const rect = box.getBoundingClientRect()
      applyZoom(
        wheelScale(scaleRef.current, event.deltaY),
        event.clientX - (rect.left + rect.width / 2),
        event.clientY - (rect.top + rect.height / 2),
      )
    }
    box.addEventListener('wheel', handle, { passive: false })
    return () => box.removeEventListener('wheel', handle)
  }, [applyZoom])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    dragRef.current = { x: event.clientX, y: event.clientY, pan, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) start.moved = true
    const size = baseSize()
    const next = { x: start.pan.x + dx, y: start.pan.y + dy }
    setPan(size ? clampPan(next, scale, size.width, size.height, size.viewWidth, size.viewHeight) : next)
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current
    dragRef.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    // 拖动过就不当点击（避免拖完松手把灯箱关了）。
    if (start?.moved) event.stopPropagation()
  }

  const onDoubleClick = (event: React.MouseEvent) => {
    event.stopPropagation()
    const size = baseSize()
    const rect = boxRef.current?.getBoundingClientRect()
    const next = toggleScale(scale)
    if (next.resetPan) {
      setScale(next.scale)
      setPan({ x: 0, y: 0 })
      return
    }
    const px = rect ? event.clientX - (rect.left + rect.width / 2) : 0
    const py = rect ? event.clientY - (rect.top + rect.height / 2) : 0
    setScale(next.scale)
    setPan(current => {
      const zoomed = zoomAt(current, scale, next.scale, px, py)
      return size ? clampPan(zoomed, next.scale, size.width, size.height, size.viewWidth, size.viewHeight) : zoomed
    })
  }

  return (
    <div
      className="overlay-backdrop is-viewer"
      onClick={() => { if (!dragRef.current?.moved) onClose() }}
      role="dialog"
      aria-label="图片预览"
    >
      <div
        ref={boxRef}
        className="reader-image-lightbox"
        style={{ touchAction: 'none', cursor: dragging ? 'grabbing' : scale > 1 ? 'grab' : 'zoom-in' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={onDoubleClick}
        onClick={event => event.stopPropagation()}
      >
        <img
          ref={imgRef}
          src={src}
          alt=""
          draggable={false}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`, transition: dragging ? 'none' : 'transform .12s ease-out' }}
        />
      </div>
      <div className="reader-image-lightbox-bar" onClick={event => event.stopPropagation()}>
        <button type="button" aria-label="缩小" onClick={() => applyZoom(scale / 1.4, 0, 0)} disabled={scale <= 1.01}>−</button>
        <span className="reader-image-lightbox-zoom">{Math.round(scale * 100)}%</span>
        <button type="button" aria-label="放大" onClick={() => applyZoom(scale * 1.4, 0, 0)} disabled={scale >= 5.99}>＋</button>
        <button type="button" onClick={() => { setScale(1); setPan({ x: 0, y: 0 }) }}>复位</button>
      </div>
      <button type="button" className="reader-image-lightbox-close" aria-label="关闭预览" onClick={onClose}>×</button>
      <div className="reader-image-lightbox-hint">滚轮缩放 · 拖动平移 · 双击复位</div>
    </div>
  )
}
