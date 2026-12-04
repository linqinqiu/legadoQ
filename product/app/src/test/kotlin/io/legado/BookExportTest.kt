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
}
