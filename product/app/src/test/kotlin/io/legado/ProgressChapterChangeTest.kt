package io.legado

import io.legado.data.*
import io.legado.model.ReadingProgress
import java.nio.file.Files
import org.junit.Assert.*
import org.junit.Test

/** 不带逻辑位置的存档：同章保留旧 position，换章必须清掉（否则旧章偏移被当成新章位置恢复）。 */
class ProgressChapterChangeTest {
    private fun fixture(run: (Database) -> Unit) {
        val dir = Files.createTempDirectory("progress-chapter")
        val db = Database(dir.resolve("test.sqlite").toString())
        try { db.initialize(); run(db) } finally { db.close(); dir.toFile().deleteRecursively() }
    }

    private fun base(db: Database) = db.saveProgress(ReadingProgress(
        sourceId = "s", bookUrl = "b", chapterUrl = "c3", chapterIndex = 3, scrollPosition = 0.4,
        charOffset = 120, paragraphAnchor = "p5", positionChecksum = "abcdef12",
    ))

    @Test fun `同章无位置存档保留旧逻辑位置`() = fixture { db ->
        base(db)
        db.saveProgress(ReadingProgress("s", "b", "c3", 3, scrollPosition = 0.5))
        val got = db.getProgress("s", "b")!!
        assertEquals(120, got.charOffset)
        assertEquals("abcdef12", got.positionChecksum)
        assertEquals(0.5, got.scrollPosition, 0.0)
    }

    @Test fun `换章无位置存档清掉旧逻辑位置`() = fixture { db ->
        base(db)
        db.saveProgress(ReadingProgress("s", "b", "c4", 4, scrollPosition = 0.1))
        val got = db.getProgress("s", "b")!!
        assertEquals(4, got.chapterIndex)
        assertEquals(0, got.charOffset ?: 0)
        assertNull(got.positionChecksum)
        assertNull(got.paragraphAnchor)
    }
}
