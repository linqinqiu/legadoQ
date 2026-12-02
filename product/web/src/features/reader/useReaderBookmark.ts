import { api, type BookNote, type Chapter } from '../../lib/api'
import { toast } from '../../components/Toast'
import { bookmarkPayload, findBookmarkAt } from './notes/bookmark'
import type { LogicalPosition } from './content/logicalPosition'

/**
 * 书签：把当前读到的那一段记下来，再点一次取消。
 *
 * 位置用调用方给的 `readLogicalPosition` 取（与保存进度同一套算法：翻页取视口第一段、
 * 滚动取第一段相交），所以两种翻页模式都落在用户正看的地方。只标位置、不要求选中正文 ——
 * 那是书签与划线的边界，写在 `product/docs/待定功能.md` 里。同一段落只留一条，判重在
 * `findBookmarkAt`。
 *
 * 之所以把这个动作从 `ReaderScreen` 搬出来、但位置算法仍由它传进来：位置算法要读本组件的
 * 分页测量结果（`logicalMetaRef`、`bodyRef`、视口），属于编排层；而「查重、拼 payload、
 * 写库、提示」是纯动作，搬走后 `ReaderScreen` 只剩一行接线。
 */
export interface ReaderBookmarkNotes {
  notes: BookNote[]
  addNoteRecord: (note: BookNote) => void
  removeNoteRecord: (id: number) => void
}

export interface UseReaderBookmarkDeps {
  chapter: Chapter | null
  content: string
  bookName: string
  sourceId: string
  bookUrl: string
  readLogicalPosition: (chapter: Chapter) => LogicalPosition | null
  notesApi: ReaderBookmarkNotes
}

export function useReaderBookmark({
  chapter,
  content,
  bookName,
  sourceId,
  bookUrl,
  readLogicalPosition,
  notesApi,
}: UseReaderBookmarkDeps) {
  const toggleBookmark = async () => {
    if (!chapter) return
    const position = readLogicalPosition(chapter)
    if (!position) { toast.warning('这一章还没排版好，稍等一下再试'); return }
    const existing = findBookmarkAt(notesApi.notes, chapter.index, position.paragraphAnchor, position.charOffset)
    if (existing) {
      const ok = await api.deleteNote(existing.id).then(() => true).catch(() => false)
      if (!ok) { toast.warning('书签没能取消'); return }
      notesApi.removeNoteRecord(existing.id)
      toast.success('已取消书签')
      return
    }
    const payload = bookmarkPayload({
      sourceId,
      bookUrl,
      bookName,
      chapterIndex: chapter.index,
      chapterUrl: chapter.url,
      charOffset: position.charOffset,
      paragraphAnchor: position.paragraphAnchor,
      positionChecksum: position.positionChecksum,
      text: content.slice(position.charOffset, position.charOffset + 60),
    })
    if (!payload) { toast.warning('这一章还没有正文，等它加载完再试'); return }
    const created = await api.addNote(payload).catch(() => null)
    if (!created) { toast.warning('书签没能保存'); return }
    notesApi.addNoteRecord(created)
    toast.success('已加书签')
  }
  return { toggleBookmark }
}
