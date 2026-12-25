package io.legado.data

import io.legado.model.Chapter
import io.legado.model.ReadingProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * R2026-12-23-12 的永久回归：目录重排后，迟到或 409 重试的旧章序提交不能在当前目录里
 * 指到别的章。服务端只按当前目录的唯一 `chapterUrl` 落点；缺失/重复拒绝写入且不猜章序。
 */
class ProgressTocStaleWriteTest {
    private val sourceId = "src"
    private val bookUrl = "https://src.test/book"

    private fun temporaryDatabase(): String =
        Files.createTempFile("legado-progress-toc-test", ".sqlite").toString()

    private fun chapters(vararg urls: String): List<Chapter> =
        urls.mapIndexed { index, url -> Chapter(index, "章$index", url) }

    private fun ReadingProgress.at(
        chapterUrl: String,
        chapterIndex: Int,
        scrollPosition: Double,
        charOffset: Int? = null,
    ): ReadingProgress = copy(
        chapterUrl = chapterUrl,
        chapterIndex = chapterIndex,
        scrollPosition = scrollPosition,
        charOffset = charOffset,
    )

    private fun withDatabase(block: (Database) -> Unit) {
        val path = temporaryDatabase()
        val database = Database(path).also { it.initialize() }
        try {
            block(database)
        } finally {
            database.close()
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `stale chapter index is normalized by unique url and epoch conflict still wins in on mode`() {
        withDatabase { database ->
            database.saveTocCache(sourceId, bookUrl, chapters("a", "b"))
            val base = ReadingProgress(
                sourceId = sourceId,
                bookUrl = bookUrl,
                chapterUrl = "b",
                chapterIndex = 1,
                scrollPosition = 0.2,
                charOffset = 25,
            )
            val first = (database.saveProgressChecked(base, null, "on") as ProgressSaveResult.Saved).progress
            assertEquals(1, first.positionEpoch)

            // 目录前插楔子：B 的唯一 URL 当前在第 2 个位置，进度由缓存重映射且 epoch+1。
            assertTrue(
                database.replaceTocCacheAndBookshelfUrl(
                    sourceId, bookUrl, bookUrl, chapters("x", "a", "b"),
                ),
            )
            val afterRefresh = database.getProgress(sourceId, bookUrl)!!
            assertEquals("b", afterRefresh.chapterUrl)
            assertEquals(2, afterRefresh.chapterIndex)
            assertEquals(2, afterRefresh.positionEpoch)

            // 默认/观察期：迟到旧 payload（章序仍是 1、If-Match 仍是旧 epoch）归一化到当前第 2 章。
            val late = base.at("b", 1, 0.8, charOffset = 99).copy(positionEpoch = 1)
            val dryRun = database.saveProgressChecked(late, expectedEpoch = 1, mode = "dry-run")
            assertTrue("旧章序在观察期也应校正到当前目录下标，实际=$dryRun", dryRun is ProgressSaveResult.Saved)
            val savedDry = (dryRun as ProgressSaveResult.Saved).progress
            assertEquals(2, savedDry.chapterIndex)
            assertEquals(0.8, savedDry.scrollPosition, 0.0)
            assertEquals(99, savedDry.charOffset)
            assertEquals(3, savedDry.positionEpoch)
            assertEquals(2, database.getProgress(sourceId, bookUrl)!!.chapterIndex)
            assertEquals("b", database.getProgress(sourceId, bookUrl)!!.chapterUrl)

            // on 模式且 If-Match 落后：先按版本冲突拒绝，不能借归一化绕过 optimistic lock。
            val staleEpoch = late.copy(scrollPosition = 0.3)
            val conflict = database.saveProgressChecked(staleEpoch, expectedEpoch = 1, mode = "on")
            assertTrue(conflict is ProgressSaveResult.Conflict)
            assertEquals(2, (conflict as ProgressSaveResult.Conflict).current.chapterIndex)
            val still = database.getProgress(sourceId, bookUrl)!!
            assertEquals(3, still.positionEpoch)
            assertEquals(0.8, still.scrollPosition, 0.0)

            // 客户端按最新 epoch 重试旧章序 payload：写入前按当前目录唯一 URL 校正为 2。
            val retried = database.saveProgressChecked(
                base.at("b", 1, 0.9, charOffset = 10).copy(positionEpoch = 3),
                expectedEpoch = 3,
                mode = "on",
            )
            assertTrue(retried is ProgressSaveResult.Saved)
            val savedRetry = (retried as ProgressSaveResult.Saved).progress
            assertEquals(2, savedRetry.chapterIndex)
            assertEquals("b", savedRetry.chapterUrl)
            assertEquals(4, savedRetry.positionEpoch)
            assertEquals(2, database.getProgress(sourceId, bookUrl)!!.chapterIndex)
        }
    }

    @Test
    fun `missing or blank chapter url is rejected without touching the stored row`() {
        withDatabase { database ->
            database.saveTocCache(sourceId, bookUrl, chapters("a", "b"))
            val base = ReadingProgress(sourceId, bookUrl, "b", 1, 0.2, charOffset = 25)
            assertTrue(database.saveProgressChecked(base, null, "on") is ProgressSaveResult.Saved)
            assertTrue(database.replaceTocCacheAndBookshelfUrl(sourceId, bookUrl, bookUrl, chapters("x", "a")))
            val before = database.getProgress(sourceId, bookUrl)!!

            for (badUrl in listOf("gone", " ", "")) {
                val rejected = database.saveProgressChecked(
                    before.at(badUrl, 0, 0.95, charOffset = 5),
                    expectedEpoch = before.positionEpoch,
                    mode = "on",
                )
                assertTrue("$badUrl 应被拒绝，实际=$rejected", rejected is ProgressSaveResult.ChapterReferenceRejected)
                rejected as ProgressSaveResult.ChapterReferenceRejected
                assertEquals("progress_chapter_missing", rejected.code)
                assertEquals(before, rejected.current)
                assertTrue(rejected.message!!.isNotBlank())
                assertEquals(before, database.getProgress(sourceId, bookUrl))
            }
        }
    }

    @Test
    fun `duplicate chapter urls are rejected as ambiguous without guessing or writing`() {
        withDatabase { database ->
            database.saveTocCache(sourceId, bookUrl, chapters("a", "b"))
            val base = ReadingProgress(sourceId, bookUrl, "b", 1, 0.2)
            assertTrue(database.saveProgressChecked(base, null, "on") is ProgressSaveResult.Saved)
            assertTrue(
                database.replaceTocCacheAndBookshelfUrl(
                    sourceId, bookUrl, bookUrl, chapters("x", "b", "b"),
                ),
            )
            val before = database.getProgress(sourceId, bookUrl)!!

            val rejected = database.saveProgressChecked(
                before.at("b", 1, 0.9, charOffset = 7),
                expectedEpoch = before.positionEpoch,
                mode = "on",
            )
            assertTrue(rejected is ProgressSaveResult.ChapterReferenceRejected)
            rejected as ProgressSaveResult.ChapterReferenceRejected
            assertEquals("progress_chapter_ambiguous", rejected.code)
            assertEquals(before, rejected.current)
            assertEquals(before, database.getProgress(sourceId, bookUrl))
        }
    }

    @Test
    fun `book without cached toc keeps legacy client index behavior`() {
        withDatabase { database ->
            val noToc = ReadingProgress(sourceId, bookUrl, "c", 5, 0.4, charOffset = 12)
            val saved = database.saveProgressChecked(noToc, null, "off")
            assertTrue(saved is ProgressSaveResult.Saved)
            val row = database.getProgress(sourceId, bookUrl)!!
            assertEquals(5, row.chapterIndex)
            assertEquals(1, row.positionEpoch)
        }
    }

    @Test
    fun `legacy saveProgress wrapper never hides a chapter reference rejection behind a cast`() {
        withDatabase { database ->
            database.saveTocCache(sourceId, bookUrl, chapters("a", "b"))
            val first = runCatching {
                database.saveProgress(ReadingProgress(sourceId, bookUrl, "b", 0, 0.2))
            }
            // 旧包装不做 epoch 校验，但目录章引用守卫仍在；被拒绝时不能伪装成写入成功。
            assertTrue("合法章地址应写入成功，实际=${first.exceptionOrNull()}", first.exceptionOrNull() == null)
            val before = database.getProgress(sourceId, bookUrl)!!

            val outcome = runCatching {
                database.saveProgress(before.at("gone", 0, 0.9, charOffset = 5))
            }
            val rejected = outcome.getOrNull()
            assertTrue("旧包装应返回拒绝结果而不是抛异常（实际=${outcome.exceptionOrNull()}）", rejected is ProgressSaveResult.ChapterReferenceRejected)
            assertEquals("progress_chapter_missing", (rejected as ProgressSaveResult.ChapterReferenceRejected).code)
            assertEquals(before, rejected.current)
            assertEquals(before, database.getProgress(sourceId, bookUrl))
        }
    }
}
