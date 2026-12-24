package io.legado.data

/**
 * 换源章节匹配（P0-1 §2.2）。
 *
 * 换源最容易丢的不是正文，而是「读到第几章、笔记在第几段」——旧实现直接删旧进度与旧笔记，
 * 用户看到的是「书还在，进度归零、笔记没了」。这里把「旧章 → 新章」的对应关系做成**纯函数**：
 * 不碰数据库、不发网络，输入两份目录，输出带置信度的映射，数据面只负责按映射搬数据。
 *
 * 五级判据（从严到松，先命中先返回）：
 *
 * 1. `EXACT`  —— 原标题（trim 后）在新目录里唯一；
 * 2. `HIGH`   —— 归一化标题（去空白/统一大小写，**保留**「第 N 章」前缀）相等；同名多条时按
 *    「旧目录里这是同名第几次」取新目录同序号那条，所以「番外 2」不会落到「番外 1」；
 * 3. `MEDIUM` —— 去掉「第 N 章」前缀后相等（源之间常见「第 3 章 交锋」vs「交锋」），或新标题
 *    包含旧标题的唯一候选；
 * 4. `LOW`    —— 全部失败，按章号夹取近似（界面必须标「按序号近似」）。
 *
 * 置信度只用来决定「要不要保留位置校验值」与「要不要标 stale」：`HIGH` 及以上认为位置可信，
 * `MEDIUM`/`LOW` 只搬偏移不保证落点，所以写库时必须让 `position_checksum` 置空、笔记标 `stale=1`。
 */
enum class ChapterMatchConfidence {
    EXACT,
    HIGH,
    MEDIUM,
    LOW,
}

/** 一次章节匹配的结果。[index] 是**新目录**里的章节下标。 */
data class ChapterMatch(
    val index: Int,
    val confidence: ChapterMatchConfidence,
    val reason: String,
) {
    /** 位置是否可信到可以保留 `position_checksum`。 */
    val trustworthy: Boolean get() = confidence == ChapterMatchConfidence.EXACT || confidence == ChapterMatchConfidence.HIGH
}

/** 匹配输入的最小形状：换源时旧目录来自 `book_toc_cache`，新目录来自请求提示或缓存。 */
data class TocEntry(val title: String, val url: String)

/** 整份目录的换源匹配：逐章映射 + 计数（对应接口返回的 `mapping` 块）。 */
data class TocMatch(
    val matches: List<ChapterMatch>,
    val exact: Int,
    val high: Int,
    val medium: Int,
    val low: Int,
    val unmatched: Int,
) {
    val total: Int get() = matches.size
}

object ChapterMatcher {

    /**
     * 全角转半角，逐字照上游 `utils/StringUtils.kt` 的 `fullToHalf()`：
     * 全角空格 12288 → 32，65281..65374 → 减 65248。
     *
     * 为什么要它：上游 `help/book/BookHelp.kt` 的 `getPureChapterName()` 第一步就转半角，
     * 所以「第３章 交锋」与「第3章 交锋」在上游算同一章。我们原先不转，这类标题一路走到
     * 最后一级「按章号近似」，用户看到的是换源后位置漂 —— 而全角数字在目录里很常见。
     */
    fun fullToHalf(raw: String): String = buildString(raw.length) {
        raw.forEach { ch ->
            when {
                ch.code == 12288 -> append(' ')
                ch.code in 65281..65374 -> append((ch.code - 65248).toChar())
                else -> append(ch)
            }
        }
    }

    /** 归一化：先全角转半角（照上游），再去所有空白、统一小写。 */
    fun normalizeTitle(raw: String): String =
        fullToHalf(raw).replace(WHITESPACE, "").lowercase()

    /**
     * 宽松归一化：在 [normalizeTitle] 之上再去掉「第 N 章 / 第 N 节 / 第 N 回 / 第 N 卷」前缀。
     * **只在比较时用**，不写回任何地方（写回会把用户看得见的标题改掉）。
     */
    fun normalizeLoose(raw: String): String = normalizeTitle(raw).replace(CHAPTER_PREFIX, "")

    /**
     * 把一个旧章节映射到新目录。
     *
     * @param oldChapters 旧目录（用于算「同名第几次」）
     * @param oldIndex 旧章节在旧目录里的下标
     * @param newChapters 新目录
     */
    fun matchOne(
        oldChapters: List<TocEntry>,
        oldIndex: Int,
        newChapters: List<TocEntry>,
    ): ChapterMatch {
        if (newChapters.isEmpty()) return ChapterMatch(0, ChapterMatchConfidence.LOW, "新目录为空")
        val old = oldChapters.getOrNull(oldIndex)
            ?: return ChapterMatch(clampIndex(oldIndex, newChapters.size), ChapterMatchConfidence.LOW, "旧目录缺该章")
        val raw = old.title.trim()
        if (raw.length < 2) return clampMatch(oldIndex, newChapters, "标题过短")

        // 1. 原标题唯一命中
        val rawHits = newChapters.indices.filter { newChapters[it].title.trim() == raw }
        if (rawHits.size == 1) return ChapterMatch(rawHits[0], ChapterMatchConfidence.EXACT, "原标题唯一")
        if (rawHits.isNotEmpty()) {
            return ChapterMatch(
                pickOccurrence(rawHits, occurrenceRank(oldChapters, oldIndex) { normalizeTitle(it.title) }),
                ChapterMatchConfidence.HIGH,
                "原标题同名第 ${occurrenceRank(oldChapters, oldIndex) { normalizeTitle(it.title) } + 1} 条",
            )
        }

        // 2. 归一化标题（保留「第 N 章」）相等
        val norm = normalizeTitle(raw)
        if (norm.length >= 2) {
            val normHits = newChapters.indices.filter { normalizeTitle(newChapters[it].title) == norm }
            if (normHits.isNotEmpty()) {
                val rank = occurrenceRank(oldChapters, oldIndex) { normalizeTitle(it.title) }
                return ChapterMatch(pickOccurrence(normHits, rank), ChapterMatchConfidence.HIGH, "归一化标题同名第 ${rank + 1} 条")
            }
        }

        // 3. 去掉「第 N 章」前缀后相等
        val loose = normalizeLoose(raw)
        if (loose.length >= 2) {
            val looseHits = newChapters.indices.filter { normalizeLoose(newChapters[it].title) == loose }
            if (looseHits.isNotEmpty()) {
                val rank = occurrenceRank(oldChapters, oldIndex) { normalizeLoose(it.title) }
                return ChapterMatch(pickOccurrence(looseHits, rank), ChapterMatchConfidence.MEDIUM, "去掉章号前缀后同名")
            }
        }

        // 4. 子串包含（只认唯一候选，避免「序」命中一切）
        if (norm.length >= 2) {
            val containsHits = newChapters.indices.filter { i ->
                val candidate = normalizeTitle(newChapters[i].title)
                candidate.length > norm.length && candidate.contains(norm)
            }
            if (containsHits.size == 1) return ChapterMatch(containsHits[0], ChapterMatchConfidence.MEDIUM, "新标题包含旧标题")
        }

        // 5. 按序号夹取
        return clampMatch(oldIndex, newChapters, "按章号近似")
    }

    /** 整份目录逐章映射 + 计数。`unmatched` = 完全没对上标题、只能按序号夹取的章数。 */
    fun compare(oldChapters: List<TocEntry>, newChapters: List<TocEntry>): TocMatch {
        if (newChapters.isEmpty()) {
            return TocMatch(
                matches = oldChapters.indices.map { ChapterMatch(0, ChapterMatchConfidence.LOW, "新目录为空") },
                exact = 0, high = 0, medium = 0, low = 0, unmatched = oldChapters.size,
            )
        }
        val matches = oldChapters.indices.map { matchOne(oldChapters, it, newChapters) }
        return TocMatch(
            matches = matches,
            exact = matches.count { it.confidence == ChapterMatchConfidence.EXACT },
            high = matches.count { it.confidence == ChapterMatchConfidence.HIGH },
            medium = matches.count { it.confidence == ChapterMatchConfidence.MEDIUM },
            low = matches.count { it.confidence == ChapterMatchConfidence.LOW },
            // `unmatched` = 没能对上一个标题、只能按章号夹取的章数（新目录缺失时也是全部）。
            unmatched = matches.count { it.confidence == ChapterMatchConfidence.LOW },
        )
    }

    private fun clampIndex(index: Int, size: Int): Int = index.coerceIn(0, (size - 1).coerceAtLeast(0))

    private fun clampMatch(oldIndex: Int, newChapters: List<TocEntry>, reason: String) =
        ChapterMatch(clampIndex(oldIndex, newChapters.size), ChapterMatchConfidence.LOW, reason)

    /** 「同名第几次」：旧目录里该章之前同 key 的条数（0 基）。 */
    private fun occurrenceRank(
        chapters: List<TocEntry>,
        index: Int,
        key: (TocEntry) -> String,
    ): Int {
        val target = chapters.getOrNull(index) ?: return 0
        val norm = key(target)
        return chapters.take(index).count { key(it) == norm }
    }

    /** 同名多条时取同序号那条；序号越界退到第一条（目录内容长度变了也不崩）。 */
    private fun pickOccurrence(hits: List<Int>, rank: Int): Int = hits.getOrElse(rank) { hits.first() }

    private val WHITESPACE = Regex("\\s+")
    /** 章节序号前缀，覆盖照上游 `help/book/BookHelp.kt` 的 `regexB`：中文大写数字、以及「1、」「1,」「1.」这类不带「第」的写法。 */
    private val CHAPTER_PREFIX = Regex("^(?:第[0-9零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+[章节回卷话集篇]|[0-9零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+[,:、]|[0-9]+\\.(?=[^0-9]))")
}
