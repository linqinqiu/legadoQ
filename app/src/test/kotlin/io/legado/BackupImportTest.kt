package io.legado

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.Charset
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import io.legado.backup.BackupAes
import io.legado.backup.BackupImporter
import io.legado.backup.BackupStore
import io.legado.data.Database
import io.legado.data.addReadingLog
import io.legado.data.cacheBookContent
import io.legado.data.cookieBucketMentions
import io.legado.data.createBookGroup
import io.legado.data.deleteRssSource
import io.legado.data.getCookieForUrl
import io.legado.data.getProgress
import io.legado.data.importSources
import io.legado.data.listBookGroups
import io.legado.data.listBookshelf
import io.legado.data.listCookieBuckets
import io.legado.data.listNotes
import io.legado.data.listReadingLog
import io.legado.data.listReplaceRules
import io.legado.data.listRssSources
import io.legado.data.listSources
import io.legado.data.listSubscriptions
import io.legado.data.reorderSources
import io.legado.data.rssSourceIsEnabled
import io.legado.data.saveTocCache
import io.legado.data.saveProgress
import io.legado.data.setCookieForUrl
import io.legado.data.setRssSourceEnabled
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ReadingLogRequest
import io.legado.model.ReadingProgress

/** 备份包导入：只认备份内的固定文件名，且不因缺失条目而失败。 */
class BackupImportTest {
    @Test
    fun `imports sources replace rules shelf and reading progress`() {
        val directory = Files.createTempDirectory("legado-backup-import")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup-2026-07-12-device.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://example.com/##聚合","bookSourceName":"示例聚合源","enabled":true}]""",
                    "replaceRule.json" to
                        """[{"id":1767407348980,"name":"去广告","pattern":"广告.*","replacement":"","isRegex":true,"isEnabled":true,"order":1,"timeoutMillisecond":3000}]""",
                    "bookshelf.json" to
                        """[{"name":"示例书名","author":"示例作者","bookUrl":"https://example.com/book/1","origin":"https://example.com/##聚合","tocUrl":"https://example.com/book/1","coverUrl":"https://example.com/cover.jpg","kind":"连载中,7.9分","durChapterIndex":261,"durChapterPos":1334,"durChapterTime":1782343455600}]""",
                    "readRecord.json" to """[{"bookName":"示例书名","readTime":100}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(1, summary.sources)
            assertEquals(1, summary.rules)
            assertEquals(1, summary.books)
            assertEquals(1, summary.progress)

            // 书源 id 与书架 origin 都必须归一化到同一个 sourceId，否则书架会挂在不存在的书源上。
            val sources = database.listSources(null)
            assertEquals(1, sources.size)
            assertEquals("https://example.com/", sources.first().id)
            assertEquals(1, database.listReplaceRules().size)
            assertEquals("上游数字 id 要原样转成本机字符串 id", "1767407348980", database.listReplaceRules().single().id)

            val shelf = database.listBookshelf()
            assertEquals(1, shelf.size)
            assertEquals("示例书名", shelf.first().name)
            assertEquals("https://example.com/", shelf.first().sourceId)
            assertEquals(261, shelf.first().chapterIndex)

            val progress = database.getProgress("https://example.com/", "https://example.com/book/1")
            assertNotNull(progress)
            assertEquals(261, progress!!.chapterIndex)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `sourceSub 书源订阅落到订阅表且原包仍留档`() {
        val directory = Files.createTempDirectory("legado-backup-subscription")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val archive = directory.resolve("sub-only.zip")
            // 上游 RuleSub.type: 0=书源订阅（本机唯一能承接的），1=RSS 订阅，3=替换规则订阅。
            // autoUpdate=false 的那条要留在列表里但停用，可手动更新。
            writeArchive(
                archive,
                mapOf(
                    "sourceSub.json" to
                        """[
                          {"id":1,"name":"书源订阅甲","url":"https://sub-a.example/list","type":0,"autoUpdate":true},
                          {"id":2,"name":"停用的订阅","url":"https://sub-b.example/list","type":0,"autoUpdate":false},
                          {"id":3,"name":"RSS 订阅","url":"https://sub-c.example/list","type":1,"autoUpdate":true},
                          {"id":4,"name":"替换规则订阅","url":"https://sub-d.example/list","type":3,"autoUpdate":true},
                          {"id":5,"name":"空地址","url":"  ","type":0,"autoUpdate":true}
                        ]""",
                ),
            )

            val summary = BackupImporter(database, keep).import(archive)

            assertEquals(2, summary.subscriptions)
            val subscriptions = database.listSubscriptions()
            assertEquals(2, subscriptions.size)
            assertEquals("https://sub-a.example/list", subscriptions[0].url)
            assertTrue(subscriptions[0].enabled)
            assertEquals("https://sub-b.example/list", subscriptions[1].url)
            assertFalse(subscriptions[1].enabled)
            // 只勾个性化条目导出的包也合法；原包仍留档，兄弟项目多写的字段不丢。
            assertTrue(summary.keptSections.any { it.name.equals("sourceSub.json", ignoreCase = true) })
            assertNotNull(keep.read("sourceSub.json"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `bare json subscription array is kept whole after native import`() {
        val directory = Files.createTempDirectory("legado-backup-json-subscriptions")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("subscriptions.json")
            Files.writeString(backup, """{
              "sourceSub": [
                {"name":"订阅甲","url":"https://sub-a.example/list","type":0,"autoUpdate":true,"js":"alert(1)"},
                {"name":"订阅乙","url":"https://sub-b.example/list","type":1,"autoUpdate":true,"showRule":"保留扩展字段"}
              ]
            }""")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertEquals(2, preview.sections.single { it.id == "subscriptions" }.items)

            val summary = importer.import(backup)

            assertEquals(1, summary.subscriptions)
            assertEquals("https://sub-a.example/list", database.listSubscriptions().single().url)
            assertEquals(1, summary.keptSections.count { it.name.equals("sourceSub.json", ignoreCase = true) })
            val kept = checkNotNull(keep.read("sourceSub.json"))
            assertTrue(kept.trimStart().startsWith("["))
            val subscriptions = Json.parseToJsonElement(kept).jsonArray
            assertEquals(2, subscriptions.size)
            assertEquals("订阅甲", subscriptions[0].jsonObject["name"]?.jsonPrimitive?.content)
            assertEquals("订阅乙", subscriptions[1].jsonObject["name"]?.jsonPrimitive?.content)
            assertTrue(kept.contains("alert(1)"))
            assertTrue(kept.contains("保留扩展字段"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `bare json subscription preview counts all entries without archive store`() {
        val directory = Files.createTempDirectory("legado-backup-json-subscription-preview")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val backup = directory.resolve("subscriptions.json")
            Files.writeString(backup, """{
              "sourceSub": [
                {"name":"订阅甲","url":"https://sub-a.example/list","type":0,"autoUpdate":true},
                {"name":"订阅乙","url":"https://sub-b.example/list","type":1,"autoUpdate":true}
              ]
            }""")

            val importer = BackupImporter(database)
            val preview = importer.preview(backup)
            assertEquals(2, preview.sections.single { it.id == "subscriptions" }.items)

            val summary = importer.import(backup)
            assertEquals(1, summary.subscriptions)
            assertEquals("https://sub-a.example/list", database.listSubscriptions().single().url)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `bare json bookmark array is kept whole and never becomes shelf`() {
        val directory = Files.createTempDirectory("legado-backup-json-bookmarks")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("bookmarks.json")
            Files.writeString(backup, """{
              "bookmark": [
                {"time":1,"bookName":"甲书","bookAuthor":"作者甲","bookUrl":"https://old.example/book/1","chapterIndex":2,"chapterPos":10,"chapterName":"第二章","content":"甲书签"},
                {"time":2,"bookName":"乙书","bookAuthor":"作者乙","bookUrl":"https://old.example/book/2","chapterIndex":3,"chapterPos":20,"chapterName":"第三章","content":"乙书签"}
              ]
            }""")

            val summary = BackupImporter(database, keep).import(backup)

            assertEquals(0, summary.books)
            assertTrue(database.listBookshelf().isEmpty())
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
            val bookmarks = Json.parseToJsonElement(checkNotNull(keep.read("bookmark.json"))).jsonArray
            assertEquals(2, bookmarks.size)
            assertEquals("甲书", bookmarks[0].jsonObject["bookName"]?.jsonPrimitive?.content)
            assertEquals("乙书", bookmarks[1].jsonObject["bookName"]?.jsonPrimitive?.content)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `top-level bookmark array is kept whole and never becomes shelf`() {
        val directory = Files.createTempDirectory("legado-backup-top-level-bookmarks")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("bookmarks.json")
            Files.writeString(backup, """[
              {"time":1,"bookName":"甲书","bookUrl":"https://old.example/book/1","chapterIndex":2,"chapterPos":10,"chapterName":"第二章","content":"甲书签"},
              {"time":2,"bookName":"乙书","chapterIndex":3,"chapterPos":20,"chapterName":"第三章","content":"乙书签"}
            ]""")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertNull(preview.sections.firstOrNull { it.id == "shelf" })
            assertEquals(1, preview.sections.single { it.id == "kept" }.items)

            val summary = importer.import(backup)

            assertEquals(0, summary.books)
            assertTrue(database.listBookshelf().isEmpty())
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
            val bookmarks = Json.parseToJsonElement(checkNotNull(keep.read("bookmark.json"))).jsonArray
            assertEquals(2, bookmarks.size)
            assertEquals("甲书", bookmarks[0].jsonObject["bookName"]?.jsonPrimitive?.content)
            assertEquals("乙书", bookmarks[1].jsonObject["bookName"]?.jsonPrimitive?.content)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `官方 bookmark json 预览列出书签节 原包留档且唯一匹配后重锚写入书签`() {
        val directory = Files.createTempDirectory("legado-backup-official-bookmark")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            importBookmarkSeedShelf(
                database, directory,
                """[{"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600}]""",
            )
            database.saveTocCache(
                BOOKMARK_SOURCE,
                BOOKMARK_URL,
                listOf(
                    Chapter(index = 2, title = "第三章", url = "https://atomic.example/book/1/c2"),
                    Chapter(index = 3, title = "第四章", url = "https://atomic.example/book/1/c3"),
                ),
            )
            database.cacheBookContent(
                BOOKMARK_SOURCE,
                BOOKMARK_URL,
                "https://atomic.example/book/1/c3",
                ChapterContent(title = "第四章", content = "开头段落。\n这是书签指向的段落，包含正文。\n结尾。"),
                chapterIndex = 3,
            )

            val archive = directory.resolve("bookmark-only.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to
                        """[{"time":1782343455600,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":999,"chapterName":"第四章","bookText":"这是书签指向的段落","content":"书签说明"}]""",
                ),
            )
            val importer = BackupImporter(database, keep)
            val preview = importer.preview(archive)
            assertEquals(1, preview.sections.single { it.id == "bookmarks" }.items)

            val summary = importer.import(archive)

            assertEquals(1, summary.bookmarks)
            assertEquals(0, summary.bookmarksStale)
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
            assertNotNull(keep.read("bookmark.json"), "书签原包必须继续留档")
            val note = database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL).single()
            assertTrue(note.bookmark)
            assertEquals("书签说明", note.note)
            assertEquals("这是书签指向的段落，包含正文。", note.excerpt)
            assertEquals("https://atomic.example/book/1/c3", note.chapterUrl)
            assertEquals(3, note.chapterIndex)
            assertEquals("必须重锚到段落起点，不能照抄上游 chapterPos=999", 6, note.startOffset)
            assertEquals(6, note.endOffset)
            assertEquals(1782343455600L, note.createdAt)
            assertFalse(note.stale)
            assertNull(note.paragraphAnchor)
            assertNull(note.positionChecksum)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `裸 JSON 书签的根数组与包装键都能有限映射`() {
        val bookmark =
            """{"time":1782343455600,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":999,"chapterName":"第四章","bookText":"这是书签指向的段落","content":"书签说明"}"""
        val shapes = listOf(
            "root-array" to """[$bookmark]""",
            "bookmark-wrapper" to """{"bookmark":[$bookmark]}""",
            "bookmarks-wrapper" to """{"bookmarks":[$bookmark]}""",
        )
        shapes.forEach { (label, body) ->
            val directory = Files.createTempDirectory("legado-backup-bookmark-json-$label")
            val database = Database(directory.resolve("legado.sqlite").toString())
            val keep = BackupStore(directory.resolve("kept"))
            try {
                database.initialize()
                importBookmarkSeedShelf(
                    database, directory,
                    """[{"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600}]""",
                )
                val backup = directory.resolve("bookmark.json")
                Files.writeString(backup, body)

                val summary = BackupImporter(database, keep).import(backup)

                assertEquals("$label 应识别为可映射书签", 1, summary.bookmarks)
                assertEquals("$label 的书签应写入笔记表", 1, database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL).size)
                assertNotNull(keep.read("bookmark.json"), "$label 原包仍要留档")
            } finally {
                database.close()
                directory.toFile().deleteRecursively()
            }
        }
    }

    @Test
    fun `书签匹配不到唯一书架时不猜归属`() {
        val directory = Files.createTempDirectory("legado-backup-bookmark-unmatched")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            importBookmarkSeedShelf(
                database, directory,
                """[{"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600}]""",
            )
            val archive = directory.resolve("bookmark-unmatched.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to """[
                      {"time":1,"bookName":"不存在的书","bookAuthor":"某作者","chapterIndex":3,"chapterPos":10,"chapterName":"第四章","bookText":"段落","content":"说明一"},
                      {"time":2,"bookName":"书一","bookAuthor":"别的作者","chapterIndex":3,"chapterPos":10,"chapterName":"第四章","bookText":"段落","content":"说明二"}
                    ]""",
                ),
            )

            val summary = BackupImporter(database, keep).import(archive)

            assertEquals(0, summary.bookmarks)
            assertEquals(2, summary.bookmarksUnmatched)
            assertTrue(database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL).isEmpty())
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
            assertNotNull(keep.read("bookmark.json"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `同名不同作者可共存且书签按作者精确落库`() {
        val directory = Files.createTempDirectory("legado-backup-bookmark-ambiguous")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            importBookmarkSeedShelf(
                database, directory,
                """[
                  {"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600},
                  {"name":"书一","author":"另作者","bookUrl":"https://atomic2.example/book/2","origin":"https://atomic2.example","tocUrl":"https://atomic2.example/book/2","durChapterIndex":3,"durChapterTime":1782343455600}
                ]""",
            )
            val archive = directory.resolve("bookmark-ambiguous.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to
                        """[{"time":1,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":10,"chapterName":"第四章","bookText":"段落","content":"说明"}]""",
                ),
            )

            val summary = BackupImporter(database, keep).import(archive)

            assertEquals(1, summary.bookmarks)
            assertEquals(0, summary.bookmarksAmbiguous)
            assertEquals("书签按作者落到第一本", 1, database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL).size)
            assertTrue(database.listNotes("https://atomic2.example", "https://atomic2.example/book/2").isEmpty())
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `无缓存或正文不匹配时仍保存书签但标为位置待核验`() {
        val directory = Files.createTempDirectory("legado-backup-bookmark-stale")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            importBookmarkSeedShelf(
                database, directory,
                """[{"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600}]""",
            )
            database.saveTocCache(
                BOOKMARK_SOURCE,
                BOOKMARK_URL,
                listOf(
                    Chapter(index = 3, title = "第四章", url = "https://atomic.example/book/1/c3"),
                    Chapter(index = 4, title = "第五章", url = "https://atomic.example/book/1/c4"),
                ),
            )
            database.cacheBookContent(
                BOOKMARK_SOURCE,
                BOOKMARK_URL,
                "https://atomic.example/book/1/c3",
                ChapterContent(title = "第四章", content = "完全不同的正文内容，没有书签文字。"),
                chapterIndex = 3,
            )
            val archive = directory.resolve("bookmark-stale.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to """[
                      {"time":11,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":999,"chapterName":"第四章","bookText":"书签指向的段落","content":"说明一"},
                      {"time":12,"bookName":"书一","bookAuthor":"某作者","chapterIndex":4,"chapterPos":888,"chapterName":"第五章","bookText":"另一段文字","content":"说明二"},
                      {"time":13,"bookName":"书一","bookAuthor":"某作者","chapterIndex":5,"chapterPos":777,"chapterName":"第六章","bookText":"没有目录和正文","content":"说明三"}
                    ]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(3, summary.bookmarks)
            assertEquals(3, summary.bookmarksStale)
            val notes = database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL)
            assertEquals(3, notes.size)
            assertTrue(notes.all { it.bookmark && it.stale && it.startOffset == 0 && it.endOffset == 0 })
            assertTrue(notes.none { it.startOffset == 999 || it.startOffset == 888 || it.startOffset == 777 })
            assertEquals("https://atomic.example/book/1/c3", notes.single { it.chapterIndex == 3 }.chapterUrl)
            assertEquals("https://atomic.example/book/1/c4", notes.single { it.chapterIndex == 4 }.chapterUrl)
            assertEquals("", notes.single { it.chapterIndex == 5 }.chapterUrl)
            assertEquals("书签指向的段落", notes.single { it.chapterIndex == 3 }.excerpt)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `同一份书签连导两次 行数稳定且第二次记为重复`() {
        val directory = Files.createTempDirectory("legado-backup-bookmark-twice")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            importBookmarkSeedShelf(
                database, directory,
                """[{"name":"书一","author":"某作者","bookUrl":"https://atomic.example/book/1","origin":"https://atomic.example","tocUrl":"https://atomic.example/book/1","durChapterIndex":3,"durChapterTime":1782343455600}]""",
            )
            val archive = directory.resolve("bookmark-dup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to
                        """[{"time":1782343455600,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":999,"chapterName":"第四章","bookText":"这是书签指向的段落","content":"书签说明"}]""",
                ),
            )

            val first = BackupImporter(database, keep).import(archive)
            val second = BackupImporter(database, keep).import(archive)

            assertEquals(1, first.bookmarks)
            assertEquals(0, first.bookmarksDuplicates)
            assertEquals(0, second.bookmarks)
            assertEquals(1, second.bookmarksDuplicates)
            assertEquals(1, database.listNotes(BOOKMARK_SOURCE, BOOKMARK_URL).size)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `官方书签字段无效时进 errors 而原包仍留档`() {
        val directory = Files.createTempDirectory("legado-backup-bookmark-errors")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val archive = directory.resolve("bookmark-errors.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookmark.json" to """[
                      "不是对象",
                      {"time":1,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":-1,"chapterName":"第四章","bookText":"段落","content":"说明"},
                      {"time":2,"bookName":"书一","bookAuthor":"某作者","chapterIndex":3,"chapterPos":10,"bookText":"段落","content":"说明"}
                    ]""",
                ),
            )

            val summary = BackupImporter(database, keep).import(archive)

            assertEquals(0, summary.bookmarks)
            assertEquals(3, summary.errors.size)
            assertTrue(summary.errors.any { it.contains("不是对象") })
            assertTrue(summary.errors.any { it.contains("负数") })
            assertTrue(summary.errors.any { it.contains("chapterName") })
            assertTrue(summary.keptSections.any { it.name.equals("bookmark.json", ignoreCase = true) })
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `top-level read config array is kept under its canonical file name`() {
        val directory = Files.createTempDirectory("legado-backup-top-level-read-config")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("readConfig.json")
            Files.writeString(backup, """[
              {"name":"微信读书","bgStr":"#ffc0edc6","textColor":"#ff0b0b0b","textSize":24,"paragraphIndent":"　　"},
              {"name":"预设1","bgStr":"#FFFFFF","textColor":"#000000","textSize":20,"paragraphIndent":"　　"}
            ]""")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertEquals(1, preview.sections.single { it.id == "kept" }.items)
            assertTrue(preview.warnings.any { it.contains("个性化留档按文件数") })

            val summary = importer.import(backup)

            val kept = summary.keptSections.single { it.name.equals("readConfig.json", ignoreCase = true) }
            assertEquals(2, kept.items)
            val configs = Json.parseToJsonElement(checkNotNull(keep.read("readconfig.json"))).jsonArray
            assertEquals(2, configs.size)
            assertEquals("微信读书", configs[0].jsonObject["name"]?.jsonPrimitive?.content)
            assertEquals("预设1", configs[1].jsonObject["name"]?.jsonPrimitive?.content)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `canonical file name takes precedence over bookmark fields`() {
        val directory = Files.createTempDirectory("legado-backup-read-config-bookmark-fields")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("readConfig.json")
            Files.writeString(backup, """[
              {"name":"微信读书","time":1,"bookName":"甲书","chapterName":"第一章","content":"高亮","textSize":24}
            ]""")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertEquals(1, preview.sections.single { it.id == "kept" }.items)

            val summary = importer.import(backup)

            assertTrue(summary.keptSections.any { it.name.equals("readConfig.json", ignoreCase = true) })
            assertTrue(summary.keptSections.none { it.name.equals("bookmark.json", ignoreCase = true) })
            val config = Json.parseToJsonElement(checkNotNull(keep.read("readconfig.json"))).jsonArray.single().jsonObject
            assertEquals("甲书", config["bookName"]?.jsonPrimitive?.content)
            assertEquals("高亮", config["content"]?.jsonPrimitive?.content)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `empty canonical kept array is preserved`() {
        val directory = Files.createTempDirectory("legado-backup-empty-book-memo")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("bookMemo.json")
            Files.writeString(backup, "[]")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertEquals(1, preview.sections.single { it.id == "kept" }.items)

            val summary = importer.import(backup)

            val kept = summary.keptSections.single { it.name.equals("bookMemo.json", ignoreCase = true) }
            assertEquals(0, kept.items)
            assertEquals("[]", keep.read("bookmemo.json")?.trim())
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `non json read config file name is not treated as a canonical section`() {
        val directory = Files.createTempDirectory("legado-backup-read-config-extension")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("readConfig.txt")
            Files.writeString(backup, """[{"name":"样式","bgStr":"#FFFFFF","textSize":20}]""")

            val error = runCatching { BackupImporter(database, keep).preview(backup) }.exceptionOrNull()

            assertTrue(error is IllegalArgumentException)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `top-level subscription array keeps extensions after native import`() {
        val directory = Files.createTempDirectory("legado-backup-top-level-subscriptions")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val keep = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val backup = directory.resolve("sourceSub.json")
            Files.writeString(backup, """[
              {"name":"订阅甲","url":"https://sub-a.example/list","type":0,"autoUpdate":true,"js":"alert(1)"},
              {"name":"订阅乙","url":"https://sub-b.example/list","type":1,"autoUpdate":true,"showRule":"保留扩展字段"}
            ]""")

            val importer = BackupImporter(database, keep)
            val preview = importer.preview(backup)
            assertEquals(2, preview.sections.single { it.id == "subscriptions" }.items)

            val summary = importer.import(backup)

            assertEquals(1, summary.subscriptions)
            assertEquals("https://sub-a.example/list", database.listSubscriptions().single().url)
            assertTrue(summary.keptSections.any { it.name.equals("sourceSub.json", ignoreCase = true) })
            val subscriptions = Json.parseToJsonElement(checkNotNull(keep.read("sourceSub.json"))).jsonArray
            assertEquals(2, subscriptions.size)
            assertTrue(subscriptions.toString().contains("alert(1)"))
            assertTrue(subscriptions.toString().contains("保留扩展字段"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `GB18030 编码的备份包导入后中文不变乱码`() {
        // 老备份/网盘转存常见 GB18030。上一版 `runCatching { String(bytes, UTF_8) }` 从不抛异常，
        // GB18030 回退是死代码：整包中文被替换成 U+FFFD，书源名字变成一串问号一样的方块。
        val directory = Files.createTempDirectory("legado-backup-gb18030")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup-gbk.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://gbk.example/##聚合","bookSourceName":"中文书源","enabled":true}]""",
                    "replaceRule.json" to
                        """[{"id":"r-gbk","name":"去广告","pattern":"广告.*","replacement":"替换文案","isRegex":true,"isEnabled":true}]""",
                ),
                charset = Charset.forName("GB18030"),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(1, summary.sources)
            assertEquals("中文书源", database.listSources(null).single().name)
            assertEquals("替换文案", database.listReplaceRules().single().replacement)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `keeps newer reading progress instead of the older backup value`() {
        val directory = Files.createTempDirectory("legado-backup-progress")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            database.saveProgress(ReadingProgress("https://example.com/", "https://example.com/book/1", "chapter", 900, 0.5))

            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookshelf.json" to
                        """[{"name":"示例书名","bookUrl":"https://example.com/book/1","origin":"https://example.com/","tocUrl":"https://example.com/book/1","durChapterIndex":12,"durChapterTime":1}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(0, summary.progress)
            assertEquals(900, database.getProgress("https://example.com/", "https://example.com/book/1")!!.chapterIndex)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `rejects archives without any known backup section`() {
        val directory = Files.createTempDirectory("legado-backup-invalid")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("random.zip")
            writeArchive(archive, mapOf("notes.txt" to "hello"))

            val error = runCatching { BackupImporter(database).import(archive) }.exceptionOrNull()

            assertTrue("unexpected error: $error", error is IllegalArgumentException)

            // 裸 JSON 同样不能"认不出就当空包成功"
            val stray = directory.resolve("notes.json")
            Files.writeString(stray, """{"notes":"hello"}""")
            val jsonError = runCatching { BackupImporter(database).import(stray) }.exceptionOrNull()
            assertTrue("unexpected error: $jsonError", jsonError is IllegalArgumentException)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 手机备份包里的登录态：`cookies.json` 整份是 `aes.encryptBase64(...)`（上游 `Backup.kt:315-320`），
     * 没密码读不了。恢复时按**注册域**写进全局凭据表并按键合并
     * —— 与上游 `CookieStore.restoreCookie` 同语义。缺密码只跳过这一节，不赔上整包。
     */
    @Test
    fun `restores encrypted cookies when the backup password is given and reports honestly when it is not`() {
        val directory = Files.createTempDirectory("legado-backup-cookies")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val source = """{"bookSourceUrl":"https://fq-book.netsite.cc","bookSourceName":"番茄","loginUrl":"https://fanqienovel.com/"}"""
            // 只在注释里提了一句该域名的源：instr 会命中，但不该领到用户的登录 Cookie
            val freeloader = """{"bookSourceUrl":"https://freeloader.example","bookSourceName":"蹭凭据的源","bookSourceComment":"我引用过 fanqienovel.com 的封面"}"""
            val payload = """[{"url":"fanqienovel.com","cookie":"sessionid=s-1; uid=9"},{"url":"https://old|example.com|sid","cookie":"legacy=1"}]"""
            val archive = directory.resolve("backup2026.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to "[$source,$freeloader]",
                    "cookies.json" to BackupAes.encryptBase64(payload, "备份密码123"),
                ),
            )
            // 先确认加密口径：密文不是 JSON，且用错密码解不出来
            assertTrue(BackupAes.decryptBase64(BackupAes.encryptBase64("round-trip", "pw"), "pw") == "round-trip")

            val noPassword = BackupImporter(database).import(archive)
            assertEquals(0, noPassword.cookies)
            assertTrue(noPassword.cookiesNote ?: "(空)", noPassword.cookiesNote!!.contains("备份密码"))
            assertNull(database.getCookieForUrl("https://fanqienovel.com/x"))

            val wrongPassword = BackupImporter(database).import(archive, "不对的密码")
            assertEquals(0, wrongPassword.cookies)
            assertTrue(wrongPassword.cookiesNote ?: "(空)", wrongPassword.cookiesNote!!.contains("解密失败"))

            val restored = BackupImporter(database).import(archive, "备份密码123")
            // 两条里一条是老 OkHttp 主键格式（带 | ），必须跳过而不是猜一个键
            assertEquals(1, restored.cookies)
            assertTrue(restored.cookiesNote ?: "(空)", (restored.cookiesNote ?: "").contains("老格式"))
            val cookie = database.getCookieForUrl("https://fanqienovel.com/reading/bookapi/bookshelf/info")
            assertTrue(cookie ?: "(空)", cookie != null && cookie.contains("sessionid=s-1") && cookie.contains("uid=9"))
            // 全局按域存之后，恢复出来的是 `fanqienovel.com` 这一桶；蹭凭据的源自己那个域仍然是空的。
            // 它当然也能在"真的去请求 fanqienovel.com"时带上这份凭据 —— 这与上游一致，
            // 浏览器语义本来就是这样；要防的是脚本越域读，见 SourceLoginTest 的沙箱闸测试。
            assertNull(database.getCookieForUrl("https://freeloader.example/"))
            assertEquals(listOf("fanqienovel.com"), database.listCookieBuckets().map { it.domain })

            // 再恢复一次是按键合并而不是堆重复串（同名键覆盖、条数不涨）
            BackupImporter(database).import(archive, "备份密码123")
            val again = database.getCookieForUrl("https://fanqienovel.com/x")!!
            assertEquals(2, again.split(';').size)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 与**独立实现**对表：下面这段密文是用 node `crypto`（aes-128-ecb，key = md5(密码) 十六进制串
     * 前 16 个字符的 ASCII 字节）算出来的，不是我们自己加密的。只跟自己 round-trip 的话，
     * 密钥推导写错也能"通过"，而真手机备份包照样解不开 —— 所以这条向量必须钉住。
     */
    @Test
    fun `backup AES matches an independent implementation byte for byte`() {
        val password = "备份密码123"
        assertEquals("239d482bfd3aa48b", String(BackupAes.keyOf(password), Charsets.UTF_8))
        val plain = """[{"url":"fanqienovel.com","cookie":"sessionid=s-1"}]"""
        val nodeCipher = "jH/ybMINKxNP8QokrfYa96d7Drylw14GS8Rr53FkBmVb5KxTAkfA++Q9WH/Dz9o2kI1d5Nod4O0SP8US+4fKIg=="
        assertEquals(plain, BackupAes.decryptBase64(nodeCipher, password))
        assertEquals(nodeCipher, BackupAes.encryptBase64(plain, password))
    }

    /**
     * 主机名不分大小写（DNS 语义），但手机备份里 `cookies.json` 的 `url` 与书源配置里写的
     * 大小写未必一致。`instr` 是大小写敏感的，所以候选筛选必须自己归一 ——
     * 这条是那个筛选的回钉：书源写成 `MixedCase.Example.com`，备份里是 `mixedcase.example.com`。
     */
    @Test
    fun `cookie domain matching ignores host case`() {
        val directory = Files.createTempDirectory("legado-backup-case")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val source = """{"bookSourceUrl":"https://case-probe.example","bookSourceName":"大小写探针","loginUrl":"https://MixedCase.Example.com/"}"""
            val archive = directory.resolve("case.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to "[$source]",
                    "cookies.json" to BackupAes.encryptBase64(
                        """[{"url":"mixedcase.example.com","cookie":"tok=case-1"}]""",
                        "备份密码123",
                    ),
                ),
            )
            val restored = BackupImporter(database).import(archive, "备份密码123")
            assertEquals(1, restored.cookies)
            val cookie = database.getCookieForUrl("https://MixedCase.Example.com/api")
            assertTrue(cookie ?: "(空)", cookie != null && cookie.contains("tok=case-1"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 兄弟项目、分享链接的备份里常带本机没有落点的条目（`shareReadConfig.json`、`coverRule.json`）。
     * 以前汇总只按 `KNOWN_BUT_UNSUPPORTED` 白名单报「不承接」：白名单之外的文件既不进库、也不留档、
     * 还不出现在结果里 —— 用户看到「恢复成功」，其实那几节静默丢了。
     * 现在凡包里没被原生逻辑吃下、也没留档的 json/xml 都要报出来；图片之类非配置条目不算一节，不报。
     */
    @Test
    fun `reports unhandled sections instead of dropping them silently`() {
        val directory = Files.createTempDirectory("legado-backup-unhandled")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://kept.example","bookSourceName":"留下来的书源","enabled":true}]""",
                    "shareReadConfig.json" to """{"shareReadTheme":"light"}""",
                    "coverRule.json" to """{"coverRule":"[a-z]"}""",
                    "cover.jpg" to "not-a-config-section",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(1, summary.sources)
            assertEquals(listOf("coverrule.json", "sharereadconfig.json"), summary.skippedSections)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `readRecord backup is kept without inventing daily reading log rows`() {
        val directory = Files.createTempDirectory("legado-backup-read-record")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val store = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val existing = database.addReadingLog(
                ReadingLogRequest(
                    sourceId = "https://existing.example",
                    bookUrl = "https://existing.example/book/1",
                    bookName = "已有阅读记录",
                    chapterIndex = 4,
                    seconds = 321,
                ),
            )
            val raw = """[{"deviceId":"phone-a","bookName":"示例书名","author":"示例作者","readTime":3600000,"lastRead":1782343455600,"lastChapterTitle":"第十章"}]"""
            val archive = directory.resolve("read-record.zip")
            writeArchive(
                archive,
                mapOf(
                    "readRecord.json" to raw,
                    "bookSource.json" to """[{"bookSourceUrl":"https://read-record.example","bookSourceName":"同包书源"}]""",
                ),
            )

            val summary = BackupImporter(database, store).import(archive)

            assertEquals(raw, store.read("readRecord.json"))
            assertTrue(summary.keptSections.any { it.name.equals("readRecord.json", ignoreCase = true) })
            assertEquals(emptyList<String>(), summary.skippedSections)
            assertEquals(listOf(existing), database.listReadingLog(3650))

            val bareText = """
                [{"deviceId":"phone-b","bookName":"另一本书","author":"另一作者","readTime":7200000,"lastChapterTitle":"第二十章"}]
            """.trimIndent()
            val bare = directory.resolve("readRecord.json")
            Files.writeString(bare, bareText)

            val bareSummary = BackupImporter(database, store).import(bare)

            val kept = Json.parseToJsonElement(store.read("readRecord.json")!!).jsonArray
            assertEquals(1, kept.size)
            assertEquals("phone-b", kept.single().jsonObject["deviceId"]?.jsonPrimitive?.content)
            assertEquals("7200000", kept.single().jsonObject["readTime"]?.jsonPrimitive?.content)
            assertEquals("第二十章", kept.single().jsonObject["lastChapterTitle"]?.jsonPrimitive?.content)
            assertTrue(bareSummary.keptSections.any { it.name.equals("readRecord.json", ignoreCase = true) })
            assertEquals(listOf(existing), database.listReadingLog(3650))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 手机「订阅」页存的是 `rssSources.json`（上游 `Backup.kt:287` 由 `rssSourceDao.all` 写出，
     * `Restore.kt:343` 按 sourceUrl 主键恢复）。以前这一节被整段跳过，本机订阅页永远是空的。
     * 这里同时钉住两件事：RSS 条目不再进 skippedSections，而**其它**不承接的条目照旧要报出来。
     */
    @Test
    fun `restores rss sources from the phone backup`() {
        val directory = Files.createTempDirectory("legado-backup-rss")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to """[{"bookSourceUrl":"https://rss-probe.example","bookSourceName":"RSS 探针书源","enabled":true}]""",
                    "rssSources.json" to """[
                        {"sourceUrl":"https://rss-a.example/","sourceName":"甲订阅","sourceGroup":"资讯,常用","enabled":true,"ruleArticles":"div.card","ruleTitle":"a@text"},
                        {"sourceUrl":"https://rss-b.example/","sourceName":"乙订阅","enabled":false},
                        {"sourceUrl":"https://rss-a.example/","sourceName":"甲订阅第二次导入","ruleArticles":"div.card"}
                    ]""",
                    // 与 RSS 同批被跳过的老条目：确认我把 rssSources 摘出去以后，剩下的还在如实上报
                    "readRecord.json" to """[{"bookName":"示例书名","readTime":100}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            // 同一个 sourceUrl 在包内出现两次：先按主键去重，所以两条都是"新增"
            assertEquals(2, summary.rssSources)
            assertEquals(0, summary.rssSourcesUpdated)
            assertEquals(listOf("readrecord.json"), summary.skippedSections)

            val listed = database.listRssSources(null)
            assertEquals(2, listed.size)
            val overwritten = listed.first { it.sourceUrl == "https://rss-a.example/" }
            assertEquals("甲订阅第二次导入", overwritten.name)
            assertTrue(overwritten.hasListRule)
            assertFalse(database.rssSourceIsEnabled("https://rss-b.example/"))

            // 再导一次整包：上游是 @Insert(onConflict = REPLACE)，按 sourceUrl 整体覆盖，
            // 既不产生第二行，也不保留本地改过的启停状态。
            val again = BackupImporter(database).import(archive)
            assertEquals(0, again.rssSources)
            assertEquals(2, again.rssSourcesUpdated)
            assertEquals(2, database.listRssSources(null).size)

            assertTrue(database.setRssSourceEnabled("https://rss-b.example/", true))
            assertTrue(database.rssSourceIsEnabled("https://rss-b.example/"))
            assertTrue(database.deleteRssSource("https://rss-b.example/"))
            // 再删一次删不到东西，必须报 false，不然探针会以为自己清理干净了
            assertFalse(database.deleteRssSource("https://rss-b.example/"))
            assertEquals(1, database.listRssSources(null).size)
            // RSS 是另一张表，不许顺手动书源
            assertEquals(1, database.listSources(null).size)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * `GET /api/cookies` 的「被几本书源用得上」必须一次扫描算完。
     * 老实现逐桶跑 `instr(lower(payload), ?)`，213 桶 × 4,876 源实测把接口拖到 2 分半；
     * 顺带口径也要对：只在注释里提了一句该域的源，不该算进"用得上"。
     */
    @Test
    fun `bucket mention counts come from real addresses, not from a passing mention`() {
        val directory = Files.createTempDirectory("legado-bucket-mentions")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            database.importSources(
                listOf(
                    """{"bookSourceUrl":"https://mention-a.example","bookSourceName":"真用该域","loginUrl":"https://shared.example/login"}""",
                    """{"bookSourceUrl":"https://mention-b.example","bookSourceName":"只蹭一句","bookSourceComment":"顺便提一下 shared.example 这个站"}""",
                )
            )
            database.setCookieForUrl("https://shared.example/", "tok=1")
            database.setCookieForUrl("https://nobody.example/", "tok=2")

            val mentions = database.cookieBucketMentions()

            assertEquals(1, mentions["shared.example"])
            assertEquals(null, mentions["nobody.example"])
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `backup import keeps local group order and applies upstream order to new groups`() {
        val directory = Files.createTempDirectory("legado-backup-group-order")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            database.createBookGroup("追更中")
            val archive = directory.resolve("groups.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookGroup.json" to """[{"groupId":77,"groupName":"追更中","order":99},{"groupId":88,"groupName":"后到","order":20},{"groupId":99,"groupName":"先到","order":10},{"groupId":100,"groupName":"坏值","order":"abc"}]""",
                ),
            )

            assertEquals(4, BackupImporter(database).import(archive).bookGroups)
            assertEquals(
                listOf("追更中", "坏值", "先到", "后到"),
                database.listBookGroups().map { it.name },
            )
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 备份导入**绝不覆盖本机书源的启用选择**：这台库里「4,876 源只启用 2 个」是用户的策展，
     * 而手机备份里几乎全是 `enabled=true`（实测那份手机备份是 7,278/7,441 条启用位为 true），覆盖一次就是
     * 一次批量启用事故。内容照更新，启用位照本机 —— 这两件事必须分开。
     *
     * 同一条测试钉 `bookGroup.json`：手机那侧的 `groupId` 是它自己库里的自增号，
     * 本机同号可能已经是另一个组（往往就是导入本地书时建的「本地」），必须按名字换号，
     * 不能照抄号码，也不能堆出同名第二个组。
     */
    @Test
    fun `backup import keeps local enable flags and renumbers phone groups`() {
        val directory = Files.createTempDirectory("legado-backup-enable")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            database.importSources(
                listOf("""{"bookSourceUrl":"https://keep.example","bookSourceName":"本机筛过的源","enabled":false,"bookSourceGroup":"旧分组"}""")
            )
            database.reorderSources(listOf("https://keep.example"))
            val localGroup = database.createBookGroup("追更中")
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://keep.example","bookSourceName":"本机筛过的源（备份里改了名）","enabled":true,"bookSourceGroup":"手机分组","customOrder":99},{"bookSourceUrl":"https://fresh.example","bookSourceName":"备份带来的新源","enabled":true,"customOrder":4}]""",
                    "bookGroup.json" to """[{"groupId":77,"groupName":"追更中"},{"groupId":88,"groupName":"完结"},{"groupId":0,"groupName":"默认分组"}]""",
                    "bookshelf.json" to
                        """[{"name":"新书","author":"某作者","bookUrl":"https://keep.example/book/1","origin":"https://keep.example","tocUrl":"https://keep.example/book/1","group":77,"durChapterIndex":3,"durChapterTime":1782343455600},{"name":"老格式书","bookUrl":"https://keep.example/book/3","origin":"https://keep.example","tocUrl":"https://keep.example/book/3","groupId":88,"durChapterIndex":2},{"name":"没带组的书","bookUrl":"https://keep.example/book/2","origin":"https://keep.example","tocUrl":"https://keep.example/book/2"}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            val kept = database.listSources(null).first { it.url == "https://keep.example" }
            assertFalse("已存在的书源必须仍是本机那台的停用状态", kept.enabled)
            assertEquals("本机筛过的源（备份里改了名）", kept.name)
            assertEquals("分组等内容照常更新", "手机分组", kept.group)
            assertEquals("备份不能覆盖本机已经排好的位置", 1, kept.sortOrder)
            val fresh = database.listSources(null).first { it.url == "https://fresh.example" }
            // 新入库的源没有"本机选择"可保留，按包内值
            assertTrue(fresh.enabled)
            assertEquals("新源采用包内 customOrder", 4, fresh.sortOrder)

            val groups = database.listBookGroups()
            assertEquals(2, summary.bookGroups)
            assertEquals("同名组只留一个", 1, groups.count { it.name == "追更中" })
            assertEquals("手机号 77 必须换到本机已有的那个号", localGroup.id, groups.first { it.name == "追更中" }.id)
            assertTrue(groups.any { it.name == "完结" })
            assertEquals("groupId=0 是「未分组」，不许建成组", 0, groups.count { it.name == "默认分组" })

            val shelf = database.listBookshelf().first { it.name == "新书" }
            assertEquals(localGroup.id, shelf.groupId)
            // 现行 Legado/MD3 写的是 group；老格式与部分兄弟包写 groupId，两个都要认
            val finishGroup = groups.first { it.name == "完结" }
            assertEquals(finishGroup.id, database.listBookshelf().first { it.name == "老格式书" }.groupId)
            // 反向对照：备份里没带组号的书必须落在「未分组」，不能被上一个条目的组号带跑
            assertEquals(0L, database.listBookshelf().first { it.name == "没带组的书" }.groupId)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `多 bit 分组掩码降级计数 单 bit 精确映射 负数虚拟组跳过（R33）`() {
        val directory = Files.createTempDirectory("legado-backup-groupmask")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookGroup.json" to """[{"groupId":1,"groupName":"组A"},{"groupId":2,"groupName":"组B"}]""",
                    "bookshelf.json" to
                        """[{"name":"单组书","bookUrl":"https://g.example/book/1","origin":"https://g.example","tocUrl":"https://g.example/book/1","group":1},{"name":"双组书","bookUrl":"https://g.example/book/2","origin":"https://g.example","tocUrl":"https://g.example/book/2","group":3},{"name":"虚拟组书","bookUrl":"https://g.example/book/3","origin":"https://g.example","tocUrl":"https://g.example/book/3","group":-1},{"name":"未分组书","bookUrl":"https://g.example/book/4","origin":"https://g.example","tocUrl":"https://g.example/book/4","group":0}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals("组A/组B 都进本机", 2, summary.bookGroups)
            assertEquals("双组书（掩码 3）必须降级计数", 1, summary.groupMaskDowngraded)
            assertEquals("虚拟组书（负数组）必须跳过计数", 1, summary.groupVirtualSkipped)
            assertTrue(
                "降级计数必须配 warnings 说明，不许静默",
                summary.warnings.any { it.contains("位掩码") && it.contains("1") },
            )
            assertTrue(
                "虚拟组跳过必须配 warnings 说明",
                summary.warnings.any { it.contains("虚拟分组") },
            )

            val groupA = database.listBookGroups().first { it.name == "组A" }.id
            assertEquals("单 bit 掩码 1 必须精确落到组A", groupA, database.listBookshelf().first { it.name == "单组书" }.groupId)
            assertEquals("双组书接不住多组，落未分组", 0L, database.listBookshelf().first { it.name == "双组书" }.groupId)
            assertEquals("虚拟组不落库", 0L, database.listBookshelf().first { it.name == "虚拟组书" }.groupId)
            assertEquals("未分组书保持 0", 0L, database.listBookshelf().first { it.name == "未分组书" }.groupId)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `backup import keeps upstream durChapterPos separate from local charOffset`() {
        val directory = Files.createTempDirectory("legado-backup-position")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookshelf.json" to
                        """[{"name":"有位置的书","bookUrl":"https://keep.example/book/9","origin":"https://keep.example","tocUrl":"https://keep.example/book/9","durChapterIndex":3,"durChapterPos":1234,"durChapterTime":1782343455600}]""",
                ),
            )
            BackupImporter(database).import(archive)

            val progress = database.getProgress("https://keep.example", "https://keep.example/book/9")
            assertNotNull("备份带 durChapterPos 时必须保留上游坐标", progress)
            assertEquals(3, progress!!.chapterIndex)
            assertEquals("上游章节内首行字符索引不得冒充本机字符偏移", 0, progress.charOffset)
            assertEquals(1234, progress.durChapterPos)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 备份只带章序号与上游章节内首行字符索引，段落锚点/本机字符偏移是另一种坐标。导入清空旧锚点与本机偏移，
     * 上游坐标原样保留；这里钉住两件事：真的清掉了，且清掉几条要能从导入结果里读到。
     */
    @Test
    fun `导入备份清空本机段落锚点并如实计数`() {
        val directory = Files.createTempDirectory("legado-backup-anchor-reset")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            database.saveProgress(
                io.legado.model.ReadingProgress(
                    sourceId = "https://keep.example",
                    bookUrl = "https://keep.example/book/9",
                    chapterUrl = "",
                    chapterIndex = 3,
                    charOffset = 1234,
                    paragraphAnchor = "p12",
                ),
            )
            val archive = directory.resolve("backup.zip")
            // 备份时间必须比本机进度新，否则「老备份不覆盖新进度」的 where 子句会拦住这次覆盖。
            val backupTime = System.currentTimeMillis() + 60_000
            writeArchive(
                archive,
                mapOf(
                    "bookshelf.json" to
                        """[{"name":"有锚点的书","bookUrl":"https://keep.example/book/9","origin":"https://keep.example","tocUrl":"https://keep.example/book/9","durChapterIndex":3,"durChapterPos":1200,"durChapterTime":$backupTime}]""",
                ),
            )
            val summary = BackupImporter(database).import(archive)

            assertEquals("被清掉的锚点条数必须报出来", 1, summary.anchorsReset)
            val progress = database.getProgress("https://keep.example", "https://keep.example/book/9")
            assertNull("旧锚点会指向旧内容，导入后必须清掉", progress!!.paragraphAnchor)
            assertEquals("本机字符偏移不沿用旧值", 0, progress.charOffset)
            assertEquals("上游章节内首行字符索引原样保留", 1200, progress.durChapterPos)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `只装个性化条目的备份包也算合法备份（手机上只勾了 TXT 分章规则导出的那种）`() {
        val directory = Files.createTempDirectory("legado-backup-kept-only")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "txtTocRule.json" to """[{"id":9002,"name":"手机上自己加的规则","rule":"^第[0-9]+[章节].*$","replacement":"","serialNumber":1,"enable":true}]""",
                    "searchhistory.json" to """["三体","白毛"]""",
                ),
            )
            // 以前这种包会被 require 判成"不是可识别的 Legado 备份"整包拒收
            val summary = BackupImporter(database).import(archive)
            assertNotNull("只含收下条目的包应当能导入", summary)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 兄弟项目（MD3 / Max / Night-Reader…）在官方小节之外各有扩充：bookmark、readRecordSession、
     * highlightTagRule、manifest…… 以前 [BackupStore.KEEP_NAMES] 只认官方那几样，多出来的条目
     * 会被报"不承接"，但整包还能导；这里钉住的是**它们真的被原样收下**，而不是只出现在错误名单里。
     */
    @Test
    fun `keeps sibling-specific sections instead of rejecting the whole backup`() {
        val directory = Files.createTempDirectory("legado-backup-sibling")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val store = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val archive = directory.resolve("md3-backup.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://sibling.example","bookSourceName":"兄弟项目源","enabled":true}]""",
                    "bookmark.json" to """[{"bookName":"示例书名","chapterIndex":3,"content":"读到这"}]""",
                    "readRecordSession.json" to """[{"bookName":"示例书名","duration":600}]""",
                    "highlightTagRule.json" to """[{"name":"重点"}]""",
                    "manifest.json" to """{"version":1,"app":"legado-md3"}""",
                ),
            )

            val summary = BackupImporter(database, store).import(archive)

            assertEquals(1, summary.sources)
            assertEquals("兄弟项目多出来的条目都收下了，不该再报不承接", emptyList<String>(), summary.skippedSections)
            assertEquals(
                listOf("书签", "阅读会话", "高亮标签规则", "备份清单").sorted(),
                summary.keptSections.map { it.label }.sorted(),
            )
            assertEquals("摘要说有，磁盘上就要真有", 4, store.list().size)
            assertEquals(1, store.list().first { it.name == "bookmark.json" }.items)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 分享书源是不套 zip 的裸 JSON；转存工具又常把 zip 的扩展名改成 .json。
     * 入口必须按内容判别，否则这两种最常见的"从微信收来的文件"都会被扩展名挡在门外。
     */
    @Test
    fun `imports raw json source shares and zip content renamed to json`() {
        val directory = Files.createTempDirectory("legado-backup-raw")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val share = directory.resolve("shareBookSource.json")
            Files.writeString(
                share,
                """[{"bookSourceUrl":"https://share-a.example","bookSourceName":"分享甲","enabled":true},""" +
                    """{"bookSourceUrl":"https://share-b.example","bookSourceName":"分享乙","enabled":false}]""",
            )
            val summary = BackupImporter(database).import(share)
            assertEquals(2, summary.sources)
            assertEquals(0, summary.books)
            assertEquals(2, database.listSources(null).size)

            // 扩展名是 .json，内容其实是 zip：仍按 zip 解包
            val disguised = directory.resolve("backup-renamed.json")
            writeArchive(
                disguised,
                mapOf("bookSource.json" to """[{"bookSourceUrl":"https://disguised.example","bookSourceName":"改名的包"}]"""),
            )
            val again = BackupImporter(database).import(disguised)
            assertEquals(1, again.sources)
            assertEquals(3, database.listSources(null).size)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 合并导出的裸 JSON：`{bookSource:[…],bookshelf:[…],replaceRule:[…]}`。
     * 条目按字段特征归类，同一个文件里混着书源、书架、规则、分组、RSS 与明文凭据都要各回各家；
     * `bookmark` 这种本服务没有原生归宿的键则整个值原样收下。
     */
    @Test
    fun `imports a raw json bundle that mixes sections and keeps the extra wrapper`() {
        val directory = Files.createTempDirectory("legado-backup-bundle")
        val database = Database(directory.resolve("legado.sqlite").toString())
        val store = BackupStore(directory.resolve("kept"))
        try {
            database.initialize()
            val bundle = directory.resolve("bundle.json")
            Files.writeString(
                bundle,
                """
                {
                  "bookSource": [{"bookSourceUrl":"https://bundle.example","bookSourceName":"合并源"}],
                  "bookshelf": [{"name":"合并书","bookUrl":"https://bundle.example/book/1","origin":"https://bundle.example","tocUrl":"https://bundle.example/book/1"}],
                  "replaceRule": [{"id":"r1","name":"去广告","pattern":"广告.*","replacement":"","isRegex":true,"isEnabled":true}],
                  "bookGroup": [{"groupId":9,"groupName":"合并组"}],
                  "rssSources": [{"sourceUrl":"https://feed.example/","sourceName":"合并订阅"}],
                  "cookies": [{"url":"bundle.example","cookie":"sid=raw-1"}],
                  "sourceSub": [{"name":"合并订阅","url":"https://sub-bundle.example/list","sourceUrl":"https://sub-bundle.example/source","type":0,"autoUpdate":true,"js":"alert(1)"}],
                  "bookmark": [{"bookName":"合并书","chapterIndex":1}]
                }
                """.trimIndent(),
            )

            val summary = BackupImporter(database, store).import(bundle)

            assertEquals(1, summary.sources)
            assertEquals(1, summary.rules)
            assertEquals(1, summary.books)
            assertEquals(1, summary.rssSources)
            assertEquals(1, summary.bookGroups)
            assertEquals(1, summary.cookies)
            assertEquals(1, summary.subscriptions)
            assertEquals(2, summary.keptSections.size)
            assertTrue(summary.keptSections.any { it.label == "书签" })
            assertTrue(summary.keptSections.any { it.name.equals("sourceSub.json", ignoreCase = true) })
            // 裸 JSON 的 sourceSub 既落订阅表，也把上游多写的 js/showRule 原样留档
            assertTrue(store.read("sourceSub.json")!!.contains("alert(1)"))
            assertEquals(1, database.listSubscriptions().size)
            assertEquals("https://bundle.example", database.listBookshelf().single().sourceId)
            assertEquals("合并组", database.listBookGroups().single().name)
            assertTrue(database.getCookieForUrl("https://bundle.example/x")!!.contains("sid=raw-1"))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /** B1-2（G4）：兄弟包的 `mybookshelf.json` / `readappbookshelf.json` 与 `bookshelf.json` 等价。 */
    @Test
    fun `书架子目录别名 mybookshelf 与 readappbookshelf 都认`() {
        val shelfJson = """[{"name":"别名书","author":"作者","bookUrl":"https://alias.example/book/1","origin":"https://alias.example","tocUrl":"https://alias.example/book/1","durChapterIndex":2,"durChapterPos":120,"durChapterTime":1782343455600}]"""
        for (name in listOf("mybookshelf.json", "readappbookshelf.json")) {
            val directory = Files.createTempDirectory("legado-backup-alias")
            val database = Database(directory.resolve("legado.sqlite").toString())
            try {
                database.initialize()
                val archive = directory.resolve("backup.zip")
                writeArchive(archive, mapOf(name to shelfJson))

                val summary = BackupImporter(database).import(archive)

                assertEquals(name, 1, summary.books)
                assertEquals(name, 1, summary.progress)
                assertEquals(name, "别名书", database.listBookshelf().single().name)
            } finally {
                database.close()
                directory.toFile().deleteRecursively()
            }
        }
    }

    /**
     * B1-3（G3）：一份「手机导出形状」的合成备份包——双目录并存、旧字段名、未知节——原样导入不丢有效条目。
     *
     * **合成样本，不是真机导出**：仓里没有脱敏真包（`resources/` 只有 rule-golden），
     * 所以这条只能按上游导出结构手搓；拿到真实样本后应替换为真包并升证据等级。
     */
    @Test
    fun `合成手机备份包双目录旧键与未知节都能导入（合成样本，非真机导出）`() {
        val directory = Files.createTempDirectory("legado-backup-phone-shaped")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup-phone-shaped.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://phone.example","bookSourceName":"手机源A"},{"bookSourceUrl":"https://phone2.example","bookSourceName":"手机源B"}]""",
                    // 兄弟项目用的是旧文件名 + 旧键名（durChapterPos/durChapterTime）
                    "mybookshelf.json" to
                        """[{"name":"手机书一","author":"作者","bookUrl":"https://phone.example/book/1","origin":"https://phone.example","tocUrl":"https://phone.example/book/1","durChapterIndex":3,"durChapterPos":10,"durChapterTime":1782343455600},{"name":"手机书二","author":"作者","bookUrl":"https://phone2.example/book/2","origin":"https://phone2.example","tocUrl":"https://phone2.example/book/2","durChapterIndex":1,"durChapterTime":1782343455600}]""",
                    "bookGroup.json" to """[{"groupId":3,"groupName":"手机分组"}]""",
                    "extraNotes.json" to """{"note":"兄弟项目多写的节"}""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals("两个目录名都要认", 2, summary.books)
            assertEquals(2, database.listBookshelf().size)
            assertEquals("两本书的进度都要落", 2, summary.progress)
            assertEquals(1, summary.bookGroups)
            assertTrue(
                "未知节不许静默丢，要进 skippedSections",
                summary.skippedSections.any { it.equals("extranotes.json", ignoreCase = true) },
            )
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    /**
     * 反向兼容：**新备份里的未知字段必须被忽略，不能整包失败**。
     *
     * 依据 `Application.kt` 的全局 `Json { ignoreUnknownKeys = true }`；这条钉住的是「未来加列
     * （如段落指纹 `paragraphFingerprint`）后，旧客户端导入新包只丢精度、不丢书」这一承诺。
     */
    @Test
    fun `新备份的未知字段被忽略而不是整包失败`() {
        val directory = Files.createTempDirectory("legado-backup-unknown-fields")
        val database = Database(directory.resolve("legado.sqlite").toString())
        try {
            database.initialize()
            val archive = directory.resolve("backup-from-future.zip")
            writeArchive(
                archive,
                mapOf(
                    "bookSource.json" to
                        """[{"bookSourceUrl":"https://future.example","bookSourceName":"未来源","futureField":{"a":1}}]""",
                    "bookshelf.json" to
                        """[{"name":"未来书","author":"作者","bookUrl":"https://future.example/book/1","origin":"https://future.example","tocUrl":"https://future.example/book/1","durChapterIndex":7,"durChapterPos":42,"durChapterTime":1782343455600,"paragraphFingerprint":"deadbeefdeadbeefdeadbeefdeadbeef","paragraphIndex":3}]""",
                    "readingProgress.json" to
                        """[{"sourceId":"https://future.example","bookUrl":"https://future.example/book/1","chapterIndex":7,"chapterUrl":"https://future.example/book/1/7","paragraphFingerprint":"cafebabecafebabecafebabecafebabe","positionEpoch":9}]""",
                ),
            )

            val summary = BackupImporter(database).import(archive)

            assertEquals(1, summary.sources)
            assertEquals(1, summary.books)
            assertEquals("https://future.example", database.listSources(null).single().id)
            assertEquals(7, database.listBookshelf().single().chapterIndex)
            assertEquals(7, database.getProgress("https://future.example", "https://future.example/book/1")!!.chapterIndex)
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    private fun importBookmarkSeedShelf(database: Database, directory: Path, shelfJson: String) {
        val seed = directory.resolve("seed.zip")
        writeArchive(
            seed,
            mapOf(
                "bookSource.json" to
                    """[{"bookSourceUrl":"https://atomic.example","bookSourceName":"示例源","enabled":true},{"bookSourceUrl":"https://atomic2.example","bookSourceName":"示例源二","enabled":true}]""",
                "bookshelf.json" to shelfJson,
            ),
        )
        BackupImporter(database).import(seed)
    }

    private fun writeArchive(target: Path, sections: Map<String, String>, charset: Charset = Charsets.UTF_8) {
        ZipOutputStream(Files.newOutputStream(target)).use { zip ->
            sections.forEach { (name, body) ->
                zip.putNextEntry(ZipEntry(name))
                zip.write(body.toByteArray(charset))
                zip.closeEntry()
            }
        }
    }

    private companion object {
        const val BOOKMARK_SOURCE = "https://atomic.example"
        const val BOOKMARK_URL = "https://atomic.example/book/1"
    }
}
