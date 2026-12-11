package io.legado

import io.legado.data.Database
import io.legado.data.ProgressSaveResult
import io.legado.data.getProgress
import io.legado.data.saveProgress
import io.legado.data.saveProgressChecked
import io.legado.model.ReadingProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * G1-03 写入版本号：每次成功写入 `position_epoch + 1`；
 * `If-Match`（[saveProgressChecked] 的 `expectedEpoch`）落后时，on 模式拒绝写、dry-run 只记仍写。
 */
class ReadingProgressEpochTest {

    private fun progress(
        chapterIndex: Int = 1,
        charOffset: Int? = 10,
        scroll: Double = 0.2,
    ) = ReadingProgress(
        sourceId = "src",
        bookUrl = "book",
        chapterUrl = "ch-$chapterIndex",
        chapterIndex = chapterIndex,
        scrollPosition = scroll,
        charOffset = charOffset,
        positionChecksum = "fnv1a-32:abc",
    )

    @Test
    fun `epoch increments on every write`() {
        val path = Files.createTempFile("legado-epoch-test", ".sqlite").toString()
        Database(path).use { db ->
            db.initialize()
            db.saveProgress(progress())
            assertEquals(1, db.getProgress("src", "book")!!.positionEpoch)

            db.saveProgress(progress(chapterIndex = 2))
            assertEquals(2, db.getProgress("src", "book")!!.positionEpoch)
        }
        Files.deleteIfExists(java.nio.file.Path.of(path))
    }

    @Test
    fun `on mode rejects stale epoch without writing`() {
        val path = Files.createTempFile("legado-epoch-conflict", ".sqlite").toString()
        Database(path).use { db ->
            db.initialize()
            db.saveProgressChecked(progress(chapterIndex = 5), null, "off")
            db.saveProgressChecked(progress(chapterIndex = 6), 1, "on")

            val stale = db.saveProgressChecked(progress(chapterIndex = 9), 1, "on")
            assertTrue("stale epoch must conflict", stale is ProgressSaveResult.Conflict)
            assertEquals(6, (stale as ProgressSaveResult.Conflict).current.chapterIndex)

            // 未写：库里仍是第 6 章。
            val row = db.getProgress("src", "book")!!
            assertEquals(6, row.chapterIndex)
            assertEquals(2, row.positionEpoch)
        }
        Files.deleteIfExists(java.nio.file.Path.of(path))
    }

    @Test
    fun `dry-run mode records but still writes`() {
        val path = Files.createTempFile("legado-epoch-dry", ".sqlite").toString()
        Database(path).use { db ->
            db.initialize()
            db.saveProgressChecked(progress(chapterIndex = 5), null, "off")

            val result = db.saveProgressChecked(progress(chapterIndex = 7), 1, "dry-run")
            assertTrue(result is ProgressSaveResult.Saved)
            val row = db.getProgress("src", "book")!!
            assertEquals(7, row.chapterIndex)
            assertEquals(2, row.positionEpoch)
        }
        Files.deleteIfExists(java.nio.file.Path.of(path))
    }

    @Test
    fun `legacy write bumps epoch and keeps position on same chapter`() {
        val path = Files.createTempFile("legado-epoch-legacy", ".sqlite").toString()
        Database(path).use { db ->
            db.initialize()
            db.saveProgressChecked(progress(chapterIndex = 3, charOffset = 42), null, "off")
            db.saveProgressChecked(progress(chapterIndex = 3, charOffset = null), null, "off")

            val row = db.getProgress("src", "book")!!
            assertEquals(42, row.charOffset)
            assertEquals(2, row.positionEpoch)
        }
        Files.deleteIfExists(java.nio.file.Path.of(path))
    }
}
