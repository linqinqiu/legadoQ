package io.legado

import io.legado.cache.BookCacheService
import io.legado.cache.CachedCover
import io.legado.cache.CoverCache
import io.legado.data.BookshelfRepository
import io.legado.data.Database
import io.legado.data.cacheBookContent
import io.legado.data.saveBookshelf
import io.legado.data.saveTocCache
import io.legado.export.BookExportFormat
import io.legado.localbook.LocalBookParser
import io.legado.model.BookshelfWriteRequest
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.rules.RuleRunner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipInputStream

/**
 * `BookshelfRepository.exportBook` 的判据：目录顺序、未缓存章跳过、整本无缓存返回 null。
 *
 * 这些是导出链路里唯一「读库」的一段 —— 纯格式化器 `BookExportTest` 覆盖不到它。
 * 走真实 SQLite（临时文件）+ 真实 `BookContentCache` 写入，避免手搓缓存表结构。
 */
class BookExportRepositoryTest {

    @Test
    fun `按目录顺序打包已缓存章，未缓存章跳过`() {
        withRepository { repository, database, _ ->
            val sourceId = "source-export"
            val bookUrl = "https://example.com/book"
            val tocUrl = "https://example.com/toc"
            database.saveTocCache(sourceId, tocUrl, listOf(
                Chapter(1, "第一章", "https://example.com/1"),
                Chapter(2, "第二章", "https://example.com/2"),
                Chapter(3, "第三章", "https://example.com/3"),
            ))
            // 故意乱序写入：导出必须按目录顺序（1 → 3），而不是按缓存写入顺序。
            database.cacheBookContent(sourceId, bookUrl, "https://example.com/3", ChapterContent(content = "第三章正文"), 3)
            database.cacheBookContent(sourceId, bookUrl, "https://example.com/1", ChapterContent(content = "第一章正文"), 1)
            database.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "导出测试书", "测试作者", tocUrl), null)

            val file = repository.exportBook(sourceId, bookUrl, BookExportFormat.EPUB)!!
            val entries = unzip(file.bytes)
            val opf = String(entries.getValue("OEBPS/content.opf"), StandardCharsets.UTF_8)
            // 版式：spine 顺序与目录顺序一致，第二章没缓存所以只剩两条。
            assertTrue("spine 应含两个已缓存章", opf.indexOf("ch0001") in 0 until opf.indexOf("ch0002"))
            assertTrue("spine 共用两个 itemref", Regex("itemref").findAll(opf).count() >= 2)
            val text = entries.values.joinToString("\n") { String(it, StandardCharsets.UTF_8) }
            assertTrue("第一章正文应在包里", text.contains("第一章正文"))
            assertTrue("第三章正文应在包里", text.contains("第三章正文"))
            assertTrue("未缓存的第二章不应出现", !text.contains("第二章正文"))
        }
    }

    @Test
    fun `整本都没缓存时返回 null`() {
        withRepository { repository, database, _ ->
            val sourceId = "source-empty"
            val bookUrl = "https://example.com/empty"
            val tocUrl = "https://example.com/empty-toc"
            database.saveTocCache(sourceId, tocUrl, listOf(Chapter(1, "第一章", "https://example.com/e1")))
            database.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "空缓存书", null, tocUrl), null)
            assertNull(repository.exportBook(sourceId, bookUrl, BookExportFormat.TXT))
        }
    }


    @Test
    fun `导出的 EPUB 能被本地导入器重新读回`() {
        withRepository { repository, database, _ ->
            val sourceId = "source-roundtrip"
            val bookUrl = "https://example.com/roundtrip"
            val tocUrl = "https://example.com/rt-toc"
            database.saveTocCache(sourceId, tocUrl, listOf(
                Chapter(1, "第一章", "https://example.com/r1"),
                Chapter(2, "第二章", "https://example.com/r2"),
            ))
            database.cacheBookContent(sourceId, bookUrl, "https://example.com/r1", ChapterContent(content = "第一段。\n第二段。"), 1)
            database.cacheBookContent(sourceId, bookUrl, "https://example.com/r2", ChapterContent(content = "第三章正文"), 2)
            database.saveBookshelf(BookshelfWriteRequest(sourceId, bookUrl, "回环测试书", "回环作者", tocUrl), null)

            val file = repository.exportBook(sourceId, bookUrl, BookExportFormat.EPUB)!!
            // 用本地导入器读回来：它只认真正的 EPUB 结构（container/opf/spine），不认"长得像 zip"。
            val parsed = LocalBookParser.parse("roundtrip.epub", file.bytes)
            assertEquals("回环测试书", parsed.title)
            assertEquals("回环作者", parsed.author)
            assertEquals(listOf("第一章", "第二章"), parsed.chapters.map { it.title })
            assertTrue(parsed.chapters[0].content.contains("第一段"))
            assertTrue(parsed.chapters[1].content.contains("第三章正文"))
        }
    }


    @Test
    fun `封面随 EPUB 一起导出，导入器能读回封面`() {
        withRepository { repository, database, covers ->
            val sourceId = "source-cover"
            val bookUrl = "https://example.com/cover-book"
            val tocUrl = "https://example.com/cover-toc"
            // 1x1 PNG（真实文件头）——导入器会凭 opf 的 cover-image 声明取回它。
            val png = byteArrayOf(
                0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
                0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            )
            val coverKey = covers.saveCoverBytes(png, "image/png")
            database.saveTocCache(sourceId, tocUrl, listOf(Chapter(1, "第一章", "https://example.com/c1")))
            database.cacheBookContent(sourceId, bookUrl, "https://example.com/c1", ChapterContent(content = "封面章正文"), 1)
            database.saveBookshelf(
                BookshelfWriteRequest(sourceId, bookUrl, "封面测试书", "作者", tocUrl),
                CachedCover(coverKey, "image/png"),
            )

            val file = repository.exportBook(sourceId, bookUrl, BookExportFormat.EPUB)!!
            val parsed = LocalBookParser.parse("cover.epub", file.bytes)
            assertEquals("image/png", parsed.coverContentType)
            assertTrue("封面字节应原样带回", parsed.coverBytes?.contentEquals(png) == true)
        }
    }

    private fun withRepository(block: (BookshelfRepository, Database, CoverCache) -> Unit) {
        val path = Files.createTempFile("legado-export-repo", ".sqlite").toString()
        val database = Database(path)
        database.initialize()
        val covers = CoverCache(Files.createTempDirectory("legado-export-covers"))
        val repository = BookshelfRepository(
            database,
            BookCacheService(database, RuleRunner { "" }, covers) {},
            covers,
            Files.createTempDirectory("legado-export-books"),
        )
        try {
            block(repository, database, covers)
        } finally {
            database.close()
            Files.deleteIfExists(Path.of(path))
        }
    }

    private fun unzip(bytes: ByteArray): Map<String, ByteArray> = buildMap {
        ZipInputStream(bytes.inputStream()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                put(entry.name, zip.readBytes())
            }
        }
    }
}
