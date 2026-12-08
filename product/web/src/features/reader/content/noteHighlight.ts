/**
 * 笔记划线的样式与颜色（2026-12-08，对齐上游 Legado 的划线样式档）。
 *
 * 上游把划线做成 7 种线型 + 颜色 + 宽度 + 距离，且正文与标题分开开关；
 * 本仓只取用户真正会调的三个自由度：**线型、颜色、是否跟随主题**。
 * 样式是全局偏好，不逐条存进 `BookNote` —— 老笔记没有 style 字段，也不该被某次调样式改写。
 *
 * 颜色存空串表示「跟随主题强调色」（`var(--accent)`），存 `#rrggbb` 表示用户自己挑的颜色。
 * 只认六位十六进制：`<input type="color">` 给的就是这个形状，其余一律当没填。
 */

export type NoteHighlightStyle = 'background' | 'solid' | 'dashed' | 'wavy' | 'double'

export const NOTE_HIGHLIGHT_STYLES = [
  { id: 'background', label: '底色' },
  { id: 'solid', label: '实线' },
  { id: 'dashed', label: '虚线' },
  { id: 'wavy', label: '波浪线' },
  { id: 'double', label: '双线' },
] as const

export const NOTE_HIGHLIGHT_STYLE_IDS = NOTE_HIGHLIGHT_STYLES.map(style => style.id)

/** 颜色输入框的兜底值：与旧版 `.reader-note-highlight` 的琥珀底色同一支。 */
export const NOTE_HIGHLIGHT_FALLBACK_COLOR = '#f2b134'

export function parseNoteHighlightColor(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : ''
}

/** 落到 CSS 变量的颜色：空串跟随主题强调色，其余用用户挑的十六进制。 */
export function noteHighlightColorValue(color: string): string {
  return parseNoteHighlightColor(color) || 'var(--accent)'
}

/**
 * 阅读器根节点要挂的 CSS 变量。线型走 `data-note-style` 属性（CSS 按属性分规则），
 * 颜色走变量，这样样式切换不需要给每一处 `<mark>` 重算 class。
 */
export function noteHighlightVars(settings: { highlightColor: string }): { '--reader-note-color': string } {
  return { '--reader-note-color': noteHighlightColorValue(settings.highlightColor) }
}
