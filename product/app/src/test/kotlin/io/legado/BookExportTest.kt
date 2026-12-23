package io.legado

import io.legado.export.BookExport
import io.legado.export.ExportChapter
import io.legado.export.ExportCover
import java.io.File
import java.nio.file.Files
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BookExportTest {

    private fun epub(chapters: List<ExportChapter>): ByteArray {
        val file = Files.createTempFile("book-export", ".epub").toFile()
        file.deleteOnExit()
        file.writeBytes(BookExport.epub("探针书", "探针作者", chapters))
        return file.readBytes()
    }

    private fun <T> withZip(bytes: ByteArray, block: (ZipFile) -> T): T {
        val file = Files.createTempFile("book-export", ".epub").toFile()
        file.deleteOnExit()
        file.writeBytes(bytes)
        return ZipFile(file).use(block)
    }

    @Test
    fun `epub 的第一个条目是未压缩的 mimetype`() {
        withZip(epub(listOf(ExportChapter("第一章", "正文")))) { zip ->
            val entries = zip.entries().toList()
            assertEquals("mimetype", entries.first().name)
            assertEquals(ZipEntry.STORED, entries.first().method)
            assertEquals("application/epub+zip", zip.getInputStream(entries.first()).readBytes().toString(Charsets.US_ASCII))
        }
    }

    @Test
    fun `epub 里有 container、opf、nav 与每章一个 xhtml`() {
        withZip(epub(listOf(ExportChapter("第一章", "甲"), ExportChapter("第二章", "乙")))) { zip ->
            listOf(
                "META-INF/container.xml",
                "OEBPS/content.opf",
                "OEBPS/nav.xhtml",
                "OEBPS/style.css",
                "OEBPS/ch0001.xhtml",
                "OEBPS/ch0002.xhtml",
            ).forEach { name -> assertTrue("缺条目 $name", zip.getEntry(name) != null) }
            val opf = zip.getInputStream(zip.getEntry("OEBPS/content.opf")).readBytes().toString(Charsets.UTF_8)
            assertEquals(2, "<itemref idref=".toRegex().findAll(opf).count())
            assertTrue(opf.indexOf("ch0001.xhtml") < opf.indexOf("ch0002.xhtml"))
            val nav = zip.getInputStream(zip.getEntry("OEBPS/nav.xhtml")).readBytes().toString(Charsets.UTF_8)
            assertTrue(nav.contains("第一章"))
            assertTrue(nav.contains("第二章"))
        }
    }

    @Test
    fun `章节正文按行成段，尖括号被转义`() {
        withZip(epub(listOf(ExportChapter("第一章", "第一段 <b>粗</b> & 单引号'\n\n第二段")))) { zip ->
            val html = zip.getInputStream(zip.getEntry("OEBPS/ch0001.xhtml")).readBytes().toString(Charsets.UTF_8)
            assertEquals(2, "<p>".toRegex().findAll(html).count())
            assertTrue(html.contains("&lt;b&gt;粗&lt;/b&gt; &amp;"))
            assertTrue(html.contains("&apos;"))
            assertFalse(html.contains("<b>粗</b>"))
        }
    }


    @Test
    fun `有封面时按 media-type 落扩展名，封面页排在正文前且 opf 标 cover-image`() {
        val file = Files.createTempFile("book-export", ".epub").toFile()
        file.deleteOnExit()
        file.writeBytes(
            BookExport.epub(
                "探针书", "探针作者",
                listOf(ExportChapter("第一章", "正文")),
                ExportCover(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47), "image/png"),
            )
        )
        val bytes = file.readBytes()
        withZip(bytes) { zip ->
            assertTrue(zip.getEntry("OEBPS/cover.png") != null)
            assertTrue(zip.getEntry("OEBPS/cover.xhtml") != null)
            val opf = zip.getInputStream(zip.getEntry("OEBPS/content.opf")).readBytes().decodeToString()
            assertTrue(opf.contains("""properties="cover-image""""))
            assertTrue(opf.contains("""<meta name="cover" content="cover-image"/>"""))
            assertTrue("封面页必须在第一本正文之前", opf.indexOf("""<itemref idref="cover"""") < opf.indexOf("""<itemref idref="ch0001""""))
        }
    }

    @Test
    fun `没有封面时不生成封面页`() {
        withZip(epub(listOf(ExportChapter("第一章", "正文")))) { zip ->
            assertFalse(zip.getEntry("OEBPS/cover.xhtml") != null)
        }
    }

    @Test
    fun `txt 导出带书名作者与章序`() {
        val text = BookExport.txt("探针书", "探针作者", listOf(ExportChapter("第一章", "甲\n乙"), ExportChapter("第二章", "丙"))).toString(Charsets.UTF_8)
        val normalized = text.replace("\r\n", "\n")
        assertTrue(normalized.startsWith("探针书\n探针作者\n"))
        assertTrue(normalized.contains("第一章\n甲\n乙"))
        assertTrue(normalized.indexOf("第一章") < normalized.indexOf("第二章"))
    }

    @Test
    fun `文件名去掉非法字符，全空时退回未命名`() {
        assertEquals("书 名 册", BookExport.safeFileName(" 书:名?/册 "))
        assertEquals("未命名", BookExport.safeFileName(" /:*? "))
    }

    @Test
    fun `文件名清理控制字符与行分隔符，保留普通标点`() {
        assertEquals("前 后", BookExport.safeFileName("\u0000前 \r\n\t\u2028 后\u007F"))
        assertEquals("三体 2：黑暗森林 (修订版)", BookExport.safeFileName(" 三体 2：黑暗森林 (修订版) "))
    }

    @Test
    fun `文件名去掉结尾点号，点号基名退回未命名`() {
        assertEquals("书名", BookExport.safeFileName(" 书名... "))
        assertEquals("书名", BookExport.safeFileName("书名. . "))
        assertEquals("未命名", BookExport.safeFileName("."))
        assertEquals("未命名", BookExport.safeFileName(".."))
        assertEquals("未命名", BookExport.safeFileName(" . . "))
        assertEquals(".hack", BookExport.safeFileName(".hack"))
        assertEquals("..epub", BookExport.safeFileName("..epub"))
    }

    @Test
    fun `文件名避开 Windows 保留设备名`() {
        listOf("CON", "con", "Prn", "AUX", "NUL", "COM1", "com9", "LPT1", "lPt9", "CONIN\$", "CONOUT\$").forEach { reserved ->
            assertEquals("${reserved}_", BookExport.safeFileName(reserved))
        }
        assertEquals("CON_.txt", BookExport.safeFileName("CON.txt"))
        assertEquals("CON_ .txt", BookExport.safeFileName("CON .txt"))
        assertEquals("COM10", BookExport.safeFileName("COM10"))
        assertEquals("CONSOLE", BookExport.safeFileName("CONSOLE"))
        assertEquals("CON_", BookExport.safeFileName(BookExport.safeFileName("CON")))
    }

    private fun assertExportNameBudget(name: String) {
        listOf(".epub", ".txt", "-笔记.md", "-笔记.txt").forEach { suffix ->
            val bytes = (name + suffix).toByteArray(Charsets.UTF_8).size
            assertTrue("$suffix 后 ${bytes} 字节超过 200: $name", bytes <= 200)
        }
    }

    @Test
    fun `超长书名按 UTF-8 字节截断，不同中段仍可区分且重复调用稳定`() {
        val left = BookExport.safeFileName("长书名" + "甲".repeat(80) + "结尾")
        val right = BookExport.safeFileName("长书名" + "乙".repeat(80) + "结尾")

        assertNotEquals(left, right)
        assertEquals(left, BookExport.safeFileName("长书名" + "甲".repeat(80) + "结尾"))
        assertEquals(left, BookExport.safeFileName(left))
        assertTrue(left.startsWith("长书名甲"))
        assertFalse(left.contains('\uFFFD'))
        assertExportNameBudget(left)
        assertExportNameBudget(right)
    }

    @Test
    fun `超长 ASCII 书名截断到字节预算并保留可读前缀`() {
        val name = BookExport.safeFileName("a".repeat(300))
        assertTrue(name.startsWith("a".repeat(100)))
        assertEquals(189, name.toByteArray(Charsets.UTF_8).size)
        assertExportNameBudget(name)
    }

    @Test
    fun `超长 emoji 书名不切断代理对，不同书名仍可区分`() {
        val emoji = BookExport.safeFileName("📚".repeat(80) + "甲")
        val other = BookExport.safeFileName("📚".repeat(80) + "乙")
        val mixed = BookExport.safeFileName("a" + "📚".repeat(50))

        assertNotEquals(emoji, other)
        assertEquals(emoji, emoji.toByteArray(Charsets.UTF_8).toString(Charsets.UTF_8))
        assertEquals(mixed, mixed.toByteArray(Charsets.UTF_8).toString(Charsets.UTF_8))
        assertFalse(emoji.contains('\uFFFD'))
        assertExportNameBudget(emoji)
        assertExportNameBudget(other)
        assertExportNameBudget(mixed)
    }

    @Test
    fun `清洗后的保留名、超长名和 emoji 书名能在临时目录实际落盘`() {
        val dir = Files.createTempDirectory("book-export-name").toFile()
        try {
            listOf(
                "CON",
                "NUL.txt",
                "COM1",
                "书名...",
                "长书名" + "甲".repeat(80),
                "📚".repeat(80),
                "a".repeat(300),
                "..",
            ).forEach { title ->
                val file = File(dir, BookExport.safeFileName(title) + ".epub")
                assertTrue("落盘失败: $title -> ${file.name}", file.createNewFile())
            }
        } finally {
            dir.deleteRecursively()
        }
    }
}
