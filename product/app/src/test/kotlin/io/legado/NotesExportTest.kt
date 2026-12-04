package io.legado

import io.legado.export.NotesExport
import io.legado.model.BookNote
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotesExportTest {

    private fun note(
        chapterIndex: Int,
        excerpt: String,
        text: String = "",
        bookmark: Boolean = false,
        createdAt: Long = 0,
    ) = BookNote(
        id = chapterIndex.toLong() + 1,
        sourceId = "s",
        bookUrl = "u",
        bookName = "测试书",
        chapterUrl = "c$chapterIndex",
        chapterIndex = chapterIndex,
        startOffset = 0,
        endOffset = excerpt.length,
        excerpt = excerpt,
        note = text,
        createdAt = createdAt,
        updatedAt = createdAt,
        bookmark = bookmark,
    )

    @Test
    fun `Markdown 带书名、计数和章序`() {
        val text = NotesExport.markdown("测试书", listOf(note(0, "第一段"), note(2, "第三段")))
        assertTrue(text.startsWith("# 《测试书》笔记"))
        assertTrue(text.contains("共 2 条"))
        assertTrue(text.indexOf("第 1 章") < text.indexOf("第 3 章"))
    }

    @Test
    fun `摘录进引用块，想法单独成段，书签单独标出`() {
        val text = NotesExport.markdown(
            "测试书",
            listOf(note(0, "多行\n摘录", "我的想法", bookmark = false), note(1, "位置", bookmark = true)),
        )
        assertTrue(text.contains("> 多行"))
        assertTrue(text.contains("> 摘录"))
        assertTrue(text.contains("我的想法"))
        assertTrue(text.contains("· 书签"))
        assertTrue(text.contains("其中书签 1 条"))
    }

    @Test
    fun `纯文本用缩进区分摘录与想法，不掺 Markdown 标记`() {
        val text = NotesExport.text("测试书", listOf(note(0, "摘录一", "想法一")))
        assertTrue(text.startsWith("《测试书》笔记"))
        assertTrue(text.contains("[第 1 章]"))
        assertTrue(text.contains("  摘录一"))
        assertTrue(text.contains("  想法：想法一"))
        assertFalse(text.contains("## "))
        assertFalse(text.contains("> "))
    }

    @Test
    fun `空书名回落未命名，文件名带后缀且清洗非法字符`() {
        assertEquals("未命名-笔记.md", NotesExport.fileName("", markdown = true))
        assertEquals("测试书-笔记.txt", NotesExport.fileName("测试书", markdown = false))
        assertEquals("A B-笔记.md", NotesExport.fileName("A/B", markdown = true))
    }

    @Test
    fun `没有笔记时仍给出可读的头部（路由层会拦空列表）`() {
        val text = NotesExport.markdown("测试书", emptyList())
        assertTrue(text.contains("共 0 条"))
        assertFalse(text.contains("## "))
    }
}
