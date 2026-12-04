/**
 * 笔记导出的前端薄层：文件名与「把服务端字节存下来」。
 *
 * 拼 Markdown 的活儿 2026-12-05 起挪到服务端（`GET /api/notes/export`）：
 * 一份排版规则只能有一处实现，否则界面导出的文件与接口给的文件迟早对不上。
 * 留在这里的只有两件纯前端的事：文件名、触发浏览器下载。
 */

/** 书籍元信息，只取导出需要的几个字段。 */
export type NoteExportMeta = {
  bookName: string
  author?: string
  sourceId?: string
}

/** 建议的文件名。用书名，去掉文件系统不接受的字符；服务端也返回同样的名字。 */
export function notesExportFileName(bookName: string, format: 'md' | 'txt' = 'md'): string {
  const safe = (bookName || '未命名书籍')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return `${safe || '未命名书籍'}-笔记.${format === 'txt' ? 'txt' : 'md'}`
}

/** 在浏览器里触发一次下载；副作用集中在这里，方便测试时绕开。 */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // 立刻 revoke 会让部分浏览器来不及读：下一拍再释放。
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
