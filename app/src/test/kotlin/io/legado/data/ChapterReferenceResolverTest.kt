package io.legado.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * R34：章重定位共用纯 resolver 的特征矩阵（URL 唯一/重复/空、标题四档置信度、
 * 旧下标越界、全角/章号前缀、旧 URL 不在旧目录、各调用点策略差异）。
 */
class ChapterReferenceResolverTest {

    private fun chapters(vararg entries: Pair<String, String>): List<TocEntry> =
        entries.map { (title, url) -> TocEntry(title, url) }

    @Test
    fun `unique URL index rejects blank and duplicate urls`() {
        val index = ChapterReferenceResolver.uniqueIndexByUrl(
            chapters(
                "甲" to "u1",
                "乙" to "u1",
                "丙" to "u2",
                "丁" to "",
                "戊" to " ",
            ),
        )
        assertEquals(mapOf("u2" to 2), index)
    }

    @Test
    fun `progress policy prefers unique url even when title points elsewhere`() {
        val old = chapters("旧名" to "old-u")
        val new = chapters("旧名" to "new-0", "别名" to "old-u")

        val resolved = ChapterReferenceResolver.resolve(
            previousUrl = "old-u",
            previousIndex = 0,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!

        assertTrue(resolved.byUrl)
        assertEquals(1, resolved.index)
        assertEquals("old-u", resolved.url)
        assertNull("URL 命中不产生标题置信度", resolved.confidence)
    }

    @Test
    fun `duplicate new url is not a unique hit and progress falls back only on unique old url`() {
        val old = chapters("第一章" to "old")
        val new = chapters("第一章" to "dup", "重复章" to "dup")

        assertNull(
            ChapterReferenceResolver.resolve(
                previousUrl = "dup",
                previousIndex = 0,
                oldChapters = old,
                newChapters = new,
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )
    }

    @Test
    fun `blank urls never match by url and progress rejects blank target`() {
        val old = chapters("第一章" to "old")
        val new = chapters("第一章" to "")

        assertNull(
            ChapterReferenceResolver.resolve(
                previousUrl = "old",
                previousIndex = 0,
                oldChapters = old,
                newChapters = new,
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )
        // 旧进度本身是空 URL，但旧下标对应章也是空 URL → 仍可标题兜底到非空新章址。
        val blankOld = chapters("第一章" to "")
        val blankResolved = ChapterReferenceResolver.resolve(
            previousUrl = "",
            previousIndex = 0,
            oldChapters = blankOld,
            newChapters = chapters("第一章" to "new-u"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals(0, blankResolved.index)
        assertEquals("new-u", blankResolved.url)
        assertEquals(ChapterMatchConfidence.EXACT, blankResolved.confidence)
    }

    @Test
    fun `trustworthy only accepts exact and high but rejects medium and low`() {
        val exact = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第一章 开端" to "o"),
            newChapters = chapters("第一章 开端" to "n"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals(ChapterMatchConfidence.EXACT, exact.confidence)
        assertTrue(exact.trustworthy)

        val high = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第1章 开端" to "o"),
            newChapters = chapters("第1章  开端" to "n"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals(ChapterMatchConfidence.HIGH, high.confidence)

        val fullwidth = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第３章　交锋" to "o"),
            newChapters = chapters("第3章 交锋" to "n"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals(ChapterMatchConfidence.HIGH, fullwidth.confidence)

        val medium = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第3章 交锋" to "o"),
            newChapters = chapters("交锋" to "n"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )
        assertNull("progress 策略不接受 MEDIUM 前缀匹配", medium)

        val allMedium = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第3章 交锋" to "o"),
            newChapters = chapters("交锋" to "n"),
            policy = ChapterReferencePolicies.SWITCH_PROGRESS,
        )!!
        assertEquals(ChapterMatchConfidence.MEDIUM, allMedium.confidence)
        assertEquals(0, allMedium.index)
        assertEquals("n", allMedium.url)

        val low = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第4章 夜行" to "o"),
            newChapters = chapters("长夜" to "n"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )
        assertNull("progress 策略不接受 LOW 近似", low)

        val allLow = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = chapters("第4章 夜行" to "o"),
            newChapters = chapters("长夜" to "n"),
            policy = ChapterReferencePolicies.SWITCH_PROGRESS,
        )!!
        assertEquals(ChapterMatchConfidence.LOW, allLow.confidence)
        assertEquals(0, allLow.index)
    }

    @Test
    fun `title none policies only accept unique url and never title fallback`() {
        val old = chapters("第一章" to "o")
        val new = chapters("第一章" to "n")

        for (policy in listOf(
            ChapterReferencePolicies.TOC_NOTE_REMAP,
            ChapterReferencePolicies.TOC_READING_LOG_REMAP,
            ChapterReferencePolicies.TOC_CONTENT_INDEX_REMAP,
        )) {
            assertNull(
                "标题完全一致也不兜底",
                ChapterReferenceResolver.resolve("o", 0, old, new, policy),
            )
            val byUrl = ChapterReferenceResolver.resolve("n", 0, old, new, policy)!!
            assertEquals(0, byUrl.index)
            assertTrue(byUrl.byUrl)
            assertEquals("n", byUrl.url)
        }
    }

    @Test
    fun `old url missing from old directory hits url priority if unique in new`() {
        val resolved = ChapterReferenceResolver.resolve(
            previousUrl = "new-only",
            previousIndex = 3,
            oldChapters = emptyList(),
            newChapters = chapters("第一章" to "new-only"),
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertTrue(resolved.byUrl)
        assertEquals(0, resolved.index)

        assertNull(
            "旧 URL 既不在旧目录也不在新目录时 progress 保留原值",
            ChapterReferenceResolver.resolve(
                previousUrl = "gone",
                previousIndex = 0,
                oldChapters = chapters("第一章" to "o"),
                newChapters = chapters("第一章" to "n"),
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )
    }

    @Test
    fun `old index out of bounds follows each policy`() {
        val old = chapters("第一章" to "o0")
        val new = chapters("第一章" to "n0", "第二章" to "n1")

        assertNull(
            "progress：旧下标越界且旧 URL 不在目录 → miss",
            ChapterReferenceResolver.resolve(
                previousUrl = "missing",
                previousIndex = 9,
                oldChapters = old,
                newChapters = new,
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )

        val uniqueOldUrl = ChapterReferenceResolver.resolve(
            previousUrl = "o0",
            previousIndex = 9,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals("旧下标越界但旧 URL 在旧目录唯一 → 仍可标题定位", 0, uniqueOldUrl.index)
        assertEquals(ChapterMatchConfidence.EXACT, uniqueOldUrl.confidence)

        val switchProgress = ChapterReferenceResolver.resolve(
            previousUrl = "o0",
            previousIndex = 9,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.SWITCH_PROGRESS,
        )!!
        assertEquals(1, switchProgress.index)
        assertEquals("n1", switchProgress.url)
        assertEquals(ChapterMatchConfidence.LOW, switchProgress.confidence)
        assertFalse(switchProgress.trustworthy)

        val switchNote = ChapterReferenceResolver.resolve(
            previousUrl = "missing",
            previousIndex = 9,
            oldChapters = chapters("第一章" to "o0", "第二章" to "o1"),
            newChapters = chapters("第一章" to "n0", "第二章" to "n1"),
            policy = ChapterReferencePolicies.SWITCH_NOTE,
        )!!
        assertEquals("换源笔记先把旧下标夹到旧目录范围再标题匹配", 1, switchNote.index)
        assertEquals(ChapterMatchConfidence.EXACT, switchNote.confidence)
    }

    @Test
    fun `duplicate old url uses unique check for progress but last wins for switch notes`() {
        val old = chapters("第一章" to "dup", "第二章" to "dup")
        val new = chapters("第一章" to "n0", "第二章" to "n1")

        assertNull(
            "progress 旧目录 URL 重复不猜（旧下标找不到对应 URL）",
            ChapterReferenceResolver.resolve(
                previousUrl = "dup",
                previousIndex = 5,
                oldChapters = old,
                newChapters = new,
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )
        val progressByIndex = ChapterReferenceResolver.resolve(
            previousUrl = "dup",
            previousIndex = 0,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertEquals("progress 旧下标对应 URL 相同则直接用旧下标", 0, progressByIndex.index)

        val switchNote = ChapterReferenceResolver.resolve(
            previousUrl = "dup",
            previousIndex = 0,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.SWITCH_NOTE,
        )!!
        assertEquals("换源笔记旧目录 URL 后写覆盖，取最后一条", 1, switchNote.index)
        assertEquals(ChapterMatchConfidence.EXACT, switchNote.confidence)

        val switchBlankOld = ChapterReferenceResolver.resolve(
            previousUrl = "",
            previousIndex = 0,
            oldChapters = chapters("第一章" to "", "第二章" to ""),
            newChapters = chapters("第一章" to "n0", "第二章" to "n1"),
            policy = ChapterReferencePolicies.SWITCH_NOTE,
        )!!
        assertEquals("换源笔记旧 URL 映射包含空 URL 且后写覆盖", 1, switchBlankOld.index)
    }

    @Test
    fun `switch progress ignores url priority and accepts url-changed titles all confidences`() {
        val old = chapters("旧标题" to "same-url")
        val new = chapters("新标题" to "same-url")

        val progressRemap = ChapterReferenceResolver.resolve(
            previousUrl = "same-url",
            previousIndex = 0,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
        )!!
        assertTrue(progressRemap.byUrl)

        val switch = ChapterReferenceResolver.resolve(
            previousUrl = "same-url",
            previousIndex = 0,
            oldChapters = old,
            newChapters = new,
            policy = ChapterReferencePolicies.SWITCH_PROGRESS,
        )!!
        assertFalse(switch.byUrl)
        assertEquals(ChapterMatchConfidence.LOW, switch.confidence)
        assertEquals(0, switch.index)
    }

    @Test
    fun `new chapters empty clamps for switch but keeps for toc policies`() {
        val old = chapters("第一章" to "o")

        assertNull(
            ChapterReferenceResolver.resolve(
                previousUrl = "o",
                previousIndex = 0,
                oldChapters = old,
                newChapters = emptyList(),
                policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
            ),
        )
        val switch = ChapterReferenceResolver.resolve(
            previousUrl = "o",
            previousIndex = 0,
            oldChapters = old,
            newChapters = emptyList(),
            policy = ChapterReferencePolicies.SWITCH_PROGRESS,
        )!!
        assertEquals(0, switch.index)
        assertEquals("", switch.url)
        assertEquals(ChapterMatchConfidence.LOW, switch.confidence)
    }

    @Test
    fun `custom policy expresses miss clamp and blank target rejection`() {
        val old = chapters("第一章" to "o")
        val new = chapters("第一章" to "", "第二章" to "n1")
        val clampPolicy = ChapterReferencePolicy(
            urlPriority = false,
            titleAcceptance = ChapterTitleAcceptance.NONE,
            onMiss = ChapterMissPolicy.CLAMP,
            oldIndexLookup = OldIndexLookup.PREVIOUS_INDEX,
            rejectBlankTargetUrl = false,
        )
        val clamped = ChapterReferenceResolver.resolve("missing", 9, old, new, clampPolicy)!!
        assertEquals(1, clamped.index)
        assertEquals("n1", clamped.url)
        assertEquals(ChapterMatchConfidence.LOW, clamped.confidence)

        val rejectBlank = clampPolicy.copy(rejectBlankTargetUrl = true)
        assertNull(ChapterReferenceResolver.resolve("missing", 0, old, new, rejectBlank))
    }
}
