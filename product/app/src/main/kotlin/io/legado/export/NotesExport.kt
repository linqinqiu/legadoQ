package io.legado.export

import io.legado.model.BookNote

/**
 * 把一本书的划线、笔记与书签按章序拼成一份可带走的文件。
 *
 * 只做纯文本拼装，不碰数据库、不碰路由：导出内容必须能一条一条对回原笔记，
 * 顺序也必须和「目录顺序」一致 —— 用户在笔记面板里看到什么顺序，导出就是什么顺序。
 *
 * 格式取舍：
 * - Markdown 用 `>` 引用摘录、空行分隔想法，方便直接贴进笔记软件；
 * - 纯文本用缩进区分摘录与想法，给不用 Markdown 的场景；
 * - 书签（`bookmark = true`）单列，不冒充「笔记」。
 */
object NotesExport {

    /** 文件名：复用书籍导出的清洗规则，再加「-笔记」。 */
    fun fileName(bookName: String, markdown: Boolean): String {
        val base = BookExport.safeFileName(bookName.ifBlank { "未命名" })
        return if (markdown) "$base-笔记.md" else "$base-笔记.txt"
    }

    fun markdown(bookName: String, notes: List<BookNote>): String = buildString {
        val title = bookName.ifBlank { "未命名" }
        val bookmarks = notes.count { it.bookmark }
        append("# 《").append(title).append("》笔记\n\n")
        append("共 ").append(notes.size).append(" 条")
        if (bookmarks > 0) append("（其中书签 ").append(bookmarks).append(" 条）")
        append("\n")
        for (note in notes) {
            append("\n## ").append(chapterLabel(note))
            if (note.bookmark) append(" · 书签")
            append("\n\n")
            val excerpt = note.excerpt.trim()
            if (excerpt.isNotEmpty()) append(quote(excerpt)).append("\n")
            val thought = note.note.trim()
            if (thought.isNotEmpty()) append("\n").append(thought).append("\n")
        }
    }

    fun text(bookName: String, notes: List<BookNote>): String = buildString {
        val title = bookName.ifBlank { "未命名" }
        val bookmarks = notes.count { it.bookmark }
        append("《").append(title).append("》笔记\n")
        append("共 ").append(notes.size).append(" 条")
        if (bookmarks > 0) append("（其中书签 ").append(bookmarks).append(" 条）")
        append("\n")
        for (note in notes) {
            append("\n[").append(chapterLabel(note)).append("]")
            if (note.bookmark) append("（书签）")
            append("\n")
            val excerpt = note.excerpt.trim()
            if (excerpt.isNotEmpty()) append("  ").append(excerpt).append("\n")
            val thought = note.note.trim()
            if (thought.isNotEmpty()) append("  想法：").append(thought).append("\n")
        }
    }

    private fun chapterLabel(note: BookNote): String = "第 ${note.chapterIndex + 1} 章"

    /** 摘录贴进 Markdown 引用块：多行各自成引用，避免第二行掉出引用区。 */
    private fun quote(excerpt: String): String =
        excerpt.lines().joinToString("\n") { line -> if (line.isBlank()) ">" else "> $line" }
}
