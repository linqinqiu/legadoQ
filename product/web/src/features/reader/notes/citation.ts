/**
 * 选区引用的统一格式（快捷条与右键菜单共用，避免两处各拼一份）。
 * 上游 MaterialSelectionMenu 的「复制为引用」就是 正文 + 一行出处。
 */
export function citationOf(text: string, bookName: string, chapterTitle?: string | null): string {
  const chapter = chapterTitle ? ` · ${chapterTitle}` : ''
  return `${text}\n—— 《${bookName}》${chapter}`
}
