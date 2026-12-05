import { useLayoutEffect, useRef, useState } from 'react'
import { zh } from '../../../i18n/zh'
import { placeMarkingMenu } from './markingMenuPlacement'
import { useEscapeClose } from '../../../lib/useEscapeClose'
/**
 * 标记快捷条（MD3 MarkingSelectionMenu 形态，PROPOSAL 阅读器增强）：
 * 选中正文后先摆这一条，而不是立刻弹笔记输入框。五个动作：
 *   划线（仅高亮，不写备注）/ 笔记（展开 NoteToolbar 编辑器）/ 复制 / 复制为引用 / 段评 / 关闭。
 *
 * 挂在 `<section class="reader-main">` **之外** —— 它自己的点击不该再触发 onReaderMouseUp，
 * 所以和 NoteToolbar 一样是独立的一块，只跟选区坐标与回调打交道。
 */
export type MarkingMenuProps = {
  /** 选区中心 x（视口坐标）。 */
  x: number
  /** 选区顶部 y（视口坐标）。 */
  y: number
  onHighlight: () => void
  onNote: () => void
  onCopy: () => void
  /** 复制为引用（正文 + 《书名》·章节名）。 */
  onCopyCite: () => void
  /** 段评（只读详情层）：打开这一章的段评浮层。 */
  onReviews: () => void
  onDismiss: () => void
}

export function MarkingMenu({ x, y, onHighlight, onNote, onCopy, onCopyCite, onReviews, onDismiss }: MarkingMenuProps) {
  useEscapeClose(onDismiss)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  // 量到实际尺寸后再夹取：CSS 未加载或字体未定时宽度会变，所以每次坐标变化都重算。
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const placed = placeMarkingMenu(
      { x, y, width: el.offsetWidth, height: el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    )
    setPos(current => (current.left === placed.left && current.top === placed.top ? current : placed))
  }, [x, y])
  return (
    <div
      ref={ref}
      className="reader-marking-menu"
      style={{ left: pos.left, top: pos.top }}
      role="toolbar"
      aria-label="选中文字操作"
    >
      <button type="button" className="reader-marking-btn" title="划线（仅高亮）" aria-label="划线" onClick={onHighlight}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
      </button>
      <button type="button" className="reader-marking-btn" title="写笔记" aria-label="笔记" onClick={onNote}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3v5h5" /><path d="M15 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-4-5Z" /></svg>
      </button>
      <button type="button" className="reader-marking-btn" title="复制" aria-label="复制" onClick={onCopy}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="13" height="13" x="9" y="9" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
      </button>
      <button type="button" className="reader-marking-btn" title="复制为引用" aria-label="复制为引用" onClick={onCopyCite}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" /></svg>
      </button>
      <button type="button" className="reader-marking-btn" title="段评（这一章的读者评论）" aria-label="段评" onClick={onReviews}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.6 9.6 0 0 1-3.4-.6L4 21l1.7-4.3A8 8 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3A8.4 8.4 0 0 1 21 11.5Z" /><path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01" /></svg>
      </button>
      <button type="button" className="reader-marking-btn" title="关闭" aria-label={zh.common.close} onClick={onDismiss}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </div>
  )
}
