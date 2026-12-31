package io.legado.export

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.time.Instant
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** 导出用的一章：标题与已经取到的正文。 */
data class ExportChapter(val title: String, val content: String)

/** 导出用的封面图（字节 + MIME）；没有封面时传 null，EPUB 里就不出现封面页。 */
data class ExportCover(val bytes: ByteArray, val mediaType: String)

/** 导出的文件内容、下载文件名与 MIME 类型。 */
data class BookExportFile(val fileName: String, val contentType: String, val bytes: ByteArray)

/** 导出格式（文件名后缀与 Content-Type 一起放这里，路由不必再拼）。 */
enum class BookExportFormat(val extension: String, val contentType: String) {
    EPUB("epub", "application/epub+zip"),
    TXT("txt", "text/plain; charset=utf-8"),
}

/**
 * 把已缓存的章节打成 EPUB 3 或纯文本。
 *
 * 只做「字节怎么排」这一件事：取书、取目录、取缓存正文都在 [io.legado.data.BookshelfRepository.exportBook]，
 * 这样打包逻辑能脱离数据库直接用判据钉住（见 `BookExportTest`）。
 */
object BookExport {

    /** 基名加调用方后缀后的 UTF-8 字节预算；常见文件系统单个名字上限 255 字节，留出余量。 */
    private const val EXPORT_NAME_BYTES = 200

    /** 现有调用方最长的后缀是「-笔记.txt」的 11 字节。 */
    private const val LONGEST_EXPORT_SUFFIX_BYTES = 11

    /** 超长名截断前占用的基名字节预算。 */
    private const val SAFE_NAME_BYTES = EXPORT_NAME_BYTES - LONGEST_EXPORT_SUFFIX_BYTES

    /** 截断名附加的 SHA-256 十六进制摘要长度（48 位）。 */
    private const val NAME_DIGEST_HEX_LENGTH = 12

    private const val HEX_DIGITS = "0123456789abcdef"

    /** Windows 保留设备名：带任意扩展名也保留，所以按第一个点之前的词干判断。 */
    private val windowsReservedName = Regex(
        """CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9]""",
        RegexOption.IGNORE_CASE,
    )

    /**
     * 书名会被当文件名：去掉各平台不接受的字符，修掉 Windows 保留设备名与结尾点号，
     * 超长时按 UTF-8 字节截断并附加原名的稳定摘要；全被削光时退回「未命名」。
     */
    fun safeFileName(title: String): String {
        val cleaned = title.trim().map { ch ->
            when {
                ch.isISOControl() || ch == '\u2028' || ch == '\u2029' -> ' '
                ch in "\\/:*?\"<>|" -> ' '
                else -> ch
            }
        }.joinToString("").replace(Regex("\\s+"), " ")
            .trimStart { it.isWhitespace() }
            .trimEnd { it.isWhitespace() || it == '.' }
        if (cleaned.isEmpty()) return "未命名"

        val base = keepOffReservedDeviceName(cleaned)
        if (base.toByteArray(Charsets.UTF_8).size <= SAFE_NAME_BYTES) return base

        // 摘要按清洗后的完整基名计算，保证只有被截掉的中段不同时仍能区分；结尾落在摘要上，不会再撞保留名或结尾点号。
        val marker = "-" + shortDigest(base)
        val head = takeUtf8Prefix(base, SAFE_NAME_BYTES - marker.toByteArray(Charsets.UTF_8).size)
            .trimEnd { it.isWhitespace() }
        return head + marker
    }

    private fun keepOffReservedDeviceName(name: String): String {
        val stem = name.substringBefore('.').trimEnd()
        if (!windowsReservedName.matches(stem)) return name
        return stem + "_" + name.substring(stem.length)
    }

    private fun shortDigest(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        return buildString(NAME_DIGEST_HEX_LENGTH) {
            for (byte in digest) {
                if (length >= NAME_DIGEST_HEX_LENGTH) break
                append(HEX_DIGITS[(byte.toInt() shr 4) and 0xF])
                if (length >= NAME_DIGEST_HEX_LENGTH) break
                append(HEX_DIGITS[byte.toInt() and 0xF])
            }
        }
    }

    private fun takeUtf8Prefix(text: String, maxBytes: Int): String {
        var index = 0
        var used = 0
        while (index < text.length) {
            val codePoint = text.codePointAt(index)
            val next = index + Character.charCount(codePoint)
            val bytes = text.substring(index, next).toByteArray(Charsets.UTF_8).size
            if (used + bytes > maxBytes) break
            used += bytes
            index = next
        }
        return text.substring(0, index)
    }

    fun epub(title: String, author: String?, chapters: List<ExportChapter>, cover: ExportCover? = null): ByteArray {
        require(chapters.isNotEmpty()) { "没有可导出的章节" }
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            // EPUB OCF：mimetype 必须是第一个条目且不压缩，否则阅读器会当成普通 zip。
            writeStored(zip, "mimetype", "application/epub+zip".toByteArray(Charsets.US_ASCII))
            writeDeflated(
                zip,
                "META-INF/container.xml",
                """
                <?xml version="1.0" encoding="utf-8"?>
                <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                  <rootfiles>
                    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                  </rootfiles>
                </container>
                """.trimIndent(),
            )
            val ids = chapters.indices.map { "ch${(it + 1).toString().padStart(4, '0')}" }
            val coverHref = cover?.let { "cover${extensionOf(it.mediaType)}" }
            if (cover != null && coverHref != null) {
                // 封面用 deflate 存：EPUB 只要求 mimetype 第一条不压缩，封面没有限制。
                writeDeflated(zip, "OEBPS/$coverHref", cover.bytes)
                writeDeflated(zip, "OEBPS/cover.xhtml", coverXhtml(title, coverHref))
            }
            writeDeflated(zip, "OEBPS/content.opf", contentOpf(title, author, chapters, ids, cover?.mediaType?.let { it to coverHref!! }))
            writeDeflated(zip, "OEBPS/nav.xhtml", navXhtml(title, chapters, ids))
            writeDeflated(zip, "OEBPS/style.css", STYLE_CSS)
            chapters.forEachIndexed { index, chapter ->
                writeDeflated(zip, "OEBPS/${ids[index]}.xhtml", chapterXhtml(chapter.title, chapter.content))
            }
        }
        return out.toByteArray()
    }

    fun txt(title: String, author: String?, chapters: List<ExportChapter>): ByteArray {
        val builder = StringBuilder()
        builder.append(title).append("\r\n")
        if (!author.isNullOrBlank()) builder.append(author).append("\r\n")
        builder.append("\r\n")
        chapters.forEach { chapter ->
            builder.append(chapter.title).append("\r\n")
            builder.append(chapter.content.trim()).append("\r\n\r\n")
        }
        return builder.toString().toByteArray(Charsets.UTF_8)
    }

    private fun contentOpf(
        title: String,
        author: String?,
        chapters: List<ExportChapter>,
        ids: List<String>,
        cover: Pair<String, String>? = null,
    ): String {
        val modified = Instant.now().toString().substringBefore('.').ifEmpty { "1970-01-01T00:00:00Z" } + "Z"
        val creator = if (author.isNullOrBlank()) "" else "<dc:creator>${escapeXml(author)}</dc:creator>\n    "
        val manifest = chapters.indices.joinToString("\n    ") { i ->
            """<item id="${ids[i]}" href="${ids[i]}.xhtml" media-type="application/xhtml+xml"/>"""
        }
        val coverMeta = if (cover == null) "" else """<meta name="cover" content="cover-image"/>\n    """
        val coverManifest = if (cover == null) "" else """<item id="cover-image" href="${cover.second}" media-type="${cover.first}" properties="cover-image"/>\n    """
        val coverSpine = if (cover == null) "" else """<itemref idref="cover" />\n    """
        val spine = coverSpine + ids.joinToString("\n    ") { """<itemref idref="$it"/>""" }
        return """
            <?xml version="1.0" encoding="utf-8"?>
            <package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0" xml:lang="zh">
              <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="bookid">legadoq-${title.hashCode().toUInt().toString(16)}</dc:identifier>
                <dc:title>${escapeXml(title)}</dc:title>
                <dc:language>zh</dc:language>
                $creator$coverMeta<meta property="dcterms:modified">$modified</meta>
              </metadata>
              <manifest>
                <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                <item id="css" href="style.css" media-type="text/css"/>
                $coverManifest$manifest
              </manifest>
              <spine>
                $spine
              </spine>
            </package>
        """.trimIndent()
    }

    /** 封面页：只放一张等比缩放、不越界的图，阅读器不认 SVG 包裹时也照样能显示。 */
    private fun coverXhtml(title: String, href: String): String = """
        <?xml version="1.0" encoding="utf-8"?>
        <!DOCTYPE html>
        <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh">
        <head><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
        <body class="cover-page">
          <img src="$href" alt="封面" style="max-width:100%;max-height:100%;display:block;margin:0 auto"/>
        </body></html>
    """.trimIndent()

    private fun extensionOf(mediaType: String): String = when (mediaType.lowercase().substringBefore(';').trim()) {
        "image/png" -> ".png"
        "image/gif" -> ".gif"
        "image/svg+xml" -> ".svg"
        "image/webp" -> ".webp"
        else -> ".jpg"
    }

    private fun navXhtml(title: String, chapters: List<ExportChapter>, ids: List<String>): String {
        val items = chapters.indices.joinToString("\n        ") { i ->
            """<li><a href="${ids[i]}.xhtml">${escapeXml(chapters[i].title)}</a></li>"""
        }
        return """
            <?xml version="1.0" encoding="utf-8"?>
            <!DOCTYPE html>
            <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh">
            <head><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
            <body>
              <nav epub:type="toc" id="toc">
                <h1>目录</h1>
                <ol>
                $items
                </ol>
              </nav>
            </body></html>
        """.trimIndent()
    }

    private fun chapterXhtml(title: String, content: String): String {
        // 缓存下来的正文是纯文本：逐行包成 <p>，并且整段转义 —— 书源里的尖括号不能变成标签。
        val paragraphs = content.split('\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString("\n") { "<p>${escapeXml(it)}</p>" }
        return """
            <?xml version="1.0" encoding="utf-8"?>
            <!DOCTYPE html>
            <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh">
            <head><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
            <body>
              <h1>${escapeXml(title)}</h1>
              $paragraphs
            </body></html>
        """.trimIndent()
    }

    private fun escapeXml(value: String): String = buildString(value.length + 16) {
        value.forEach { ch ->
            when (ch) {
                '&' -> append("&amp;")
                '<' -> append("&lt;")
                '>' -> append("&gt;")
                '"' -> append("&quot;")
                '\'' -> append("&apos;")
                else -> append(ch)
            }
        }
    }

    private fun writeStored(zip: ZipOutputStream, name: String, bytes: ByteArray) {
        val crc = CRC32().apply { update(bytes) }
        val entry = ZipEntry(name).apply {
            method = ZipEntry.STORED
            size = bytes.size.toLong()
            compressedSize = bytes.size.toLong()
            this.crc = crc.value
        }
        zip.putNextEntry(entry)
        zip.write(bytes)
        zip.closeEntry()
    }

    private fun writeDeflated(zip: ZipOutputStream, name: String, text: String) =
        writeDeflated(zip, name, text.toByteArray(Charsets.UTF_8))

    private fun writeDeflated(zip: ZipOutputStream, name: String, bytes: ByteArray) {
        zip.putNextEntry(ZipEntry(name))
        zip.write(bytes)
        zip.closeEntry()
    }

    private const val STYLE_CSS = """
        body { margin: 0 1.2em; line-height: 1.7; font-family: serif; }
        h1 { font-size: 1.3em; margin: 1em 0 0.8em; }
        p { margin: 0.6em 0; text-indent: 2em; }
    """
}
