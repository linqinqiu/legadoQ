package io.legado.data

/**
 * 章重定位共用纯 resolver（R34）：把散在目录重排 `BookChapterDao` 的「URL 唯一命中」判据
 * 与换源 [ChapterMatcher.matchOne] 的标题判据收进一个纯函数入口；不碰数据库、不发网络。
 *
 * 每个调用点用显式 [ChapterReferencePolicy] 固定自己的现有判据（本轮零行为变更）：
 * - 目录重排·进度：URL 唯一优先 → 旧目录唯一定位 → 标题仅 trustworthy；
 * - 目录重排·笔记：仅 URL 唯一，不标题兜底（未命中由写回层标 stale + 清 checksum）；
 * - 目录重排·阅读统计：仅 URL 唯一，未命中保留原值；
 * - 目录重排·正文缓存 index：仅 URL 唯一，未命中不改；
 * - 换源·进度/笔记：不先看 URL，标题接受全部置信度，未命中按章号夹取。
 *
 * 重复 URL 语义各点现状不一，本轮不统一（供后续裁决），在 policy 中显式区分：
 * - 新目录 URL 映射 [ChapterReferenceResolver.uniqueIndexByUrl]：空 URL 不计、重复 URL 整组丢弃（拒绝歧义）；
 * - 旧目录 URL 映射 [OldIndexLookup.UNIQUE_URL_FALLBACK_PREVIOUS_INDEX]：仅唯一命中，重复/空 URL 不猜；
 * - 旧目录 URL 映射 [OldIndexLookup.LAST_WINS_URL_FALLBACK_PREVIOUS_INDEX_CLAMPED]：后写覆盖
 *   （`switchBookshelf` 笔记的历史行为），未命中退回旧下标并夹到旧目录范围；
 * - `BookChapterDao.tocChapterIndex`（正文缓存写入回填）仍是 `firstOrNull` 取第一条，语义不同，本轮未并入。
 */
enum class ChapterTitleAcceptance {
    /** 不调用标题匹配（只认 URL 唯一命中）。 */
    NONE,

    /** 只接受 EXACT/HIGH（[ChapterMatch.trustworthy]）。 */
    TRUSTWORTHY_ONLY,

    /** 接受全部置信度（含 MEDIUM/LOW 的按章号近似）。 */
    ALL,
}

enum class ChapterMissPolicy {
    /** 未命中返回 null，由调用方保留原值 / 标 stale / 不改缓存。 */
    KEEP,

    /** 未命中按旧下标夹取到新目录（LOW）。 */
    CLAMP,
}

enum class OldIndexLookup {
    /** 直接用调用方给的旧下标（换源进度）。 */
    PREVIOUS_INDEX,

    /** 旧目录先看 previousIndex 对应 URL，再按 URL 全目录唯一命中；重复/空 URL 不猜，找不到返回 null（目录重排进度）。 */
    UNIQUE_URL_FALLBACK_PREVIOUS_INDEX,

    /** 旧目录 URL 后写覆盖映射，未命中退回 previousIndex，再夹到旧目录范围（换源笔记历史行为）。 */
    LAST_WINS_URL_FALLBACK_PREVIOUS_INDEX_CLAMPED,
}

/** 一次章重定位的策略；字段含义见各枚举与 [ChapterReferencePolicies]。 */
data class ChapterReferencePolicy(
    /** 是否先按 previousUrl 查新目录的唯一 URL 映射（空/重复 URL 不算唯一）。 */
    val urlPriority: Boolean,
    val titleAcceptance: ChapterTitleAcceptance,
    val onMiss: ChapterMissPolicy,
    val oldIndexLookup: OldIndexLookup,
    /** 标题兜底/夹取落到空 URL 目标章时是否按未命中处理（目录重排进度拒绝空 URL；换源沿用空串）。 */
    val rejectBlankTargetUrl: Boolean,
)

/** 各调用点的显式策略表（与 R32 A1/A2 现状逐项对应，改语义前先改这里并补真实样本验收）。 */
object ChapterReferencePolicies {
    /** 目录重排·进度：URL 唯一优先，标题仅 trustworthy，未命中保留原进度。 */
    val TOC_PROGRESS_REMAP = ChapterReferencePolicy(
        urlPriority = true,
        titleAcceptance = ChapterTitleAcceptance.TRUSTWORTHY_ONLY,
        onMiss = ChapterMissPolicy.KEEP,
        oldIndexLookup = OldIndexLookup.UNIQUE_URL_FALLBACK_PREVIOUS_INDEX,
        rejectBlankTargetUrl = true,
    )

    /** 目录重排·笔记：仅 URL 唯一，不标题兜底；未命中保持旧的 stale + 清 checksum 行为。 */
    val TOC_NOTE_REMAP = ChapterReferencePolicy(
        urlPriority = true,
        titleAcceptance = ChapterTitleAcceptance.NONE,
        onMiss = ChapterMissPolicy.KEEP,
        oldIndexLookup = OldIndexLookup.PREVIOUS_INDEX,
        rejectBlankTargetUrl = true,
    )

    /** 目录重排·阅读统计：仅 URL 唯一，未命中保留原值。 */
    val TOC_READING_LOG_REMAP = ChapterReferencePolicy(
        urlPriority = true,
        titleAcceptance = ChapterTitleAcceptance.NONE,
        onMiss = ChapterMissPolicy.KEEP,
        oldIndexLookup = OldIndexLookup.PREVIOUS_INDEX,
        rejectBlankTargetUrl = true,
    )

    /** 目录重排·正文缓存 index 校正：仅 URL 唯一，未命中不改。 */
    val TOC_CONTENT_INDEX_REMAP = ChapterReferencePolicy(
        urlPriority = true,
        titleAcceptance = ChapterTitleAcceptance.NONE,
        onMiss = ChapterMissPolicy.KEEP,
        oldIndexLookup = OldIndexLookup.PREVIOUS_INDEX,
        rejectBlankTargetUrl = true,
    )

    /** 换源·进度：URL 不优先，标题接受全部置信度，未命中 clamp（现行为）。 */
    val SWITCH_PROGRESS = ChapterReferencePolicy(
        urlPriority = false,
        titleAcceptance = ChapterTitleAcceptance.ALL,
        onMiss = ChapterMissPolicy.CLAMP,
        oldIndexLookup = OldIndexLookup.PREVIOUS_INDEX,
        rejectBlankTargetUrl = false,
    )

    /** 换源·笔记：URL 不优先，旧目录 URL 后写覆盖辅助定旧下标，标题接受全部置信度，未命中 clamp（现行为）。 */
    val SWITCH_NOTE = ChapterReferencePolicy(
        urlPriority = false,
        titleAcceptance = ChapterTitleAcceptance.ALL,
        onMiss = ChapterMissPolicy.CLAMP,
        oldIndexLookup = OldIndexLookup.LAST_WINS_URL_FALLBACK_PREVIOUS_INDEX_CLAMPED,
        rejectBlankTargetUrl = false,
    )
}

/** 一次章重定位的结果；[url] 是新目录里目标章的 URL（可能为空串，取决于策略），[confidence] 为 null 表示 URL 唯一命中。 */
data class ChapterReferenceResolution(
    val index: Int,
    val url: String,
    val confidence: ChapterMatchConfidence?,
    val reason: String,
    val byUrl: Boolean,
) {
    val trustworthy: Boolean
        get() = confidence == ChapterMatchConfidence.EXACT || confidence == ChapterMatchConfidence.HIGH
}

object ChapterReferenceResolver {

    /** 新目录 URL → 下标：空 URL 不计，重复 URL 整组丢弃（拒绝歧义）。 */
    fun uniqueIndexByUrl(chapters: List<TocEntry>): Map<String, Int> =
        chapters.mapIndexedNotNull { index, chapter ->
            chapter.url.takeIf { it.isNotBlank() }?.let { url -> url to index }
        }.groupBy(
            keySelector = { it.first },
            valueTransform = { it.second },
        ).mapNotNull { (url, indexes) ->
            indexes.singleOrNull()?.let { index -> url to index }
        }.toMap()

    /** 旧目录 URL → 下标：后写覆盖前写（换源笔记历史语义）。 */
    private fun lastWinsIndexByUrl(chapters: List<TocEntry>): Map<String, Int> {
        val result = HashMap<String, Int>(chapters.size)
        chapters.forEachIndexed { index, entry -> result[entry.url] = index }
        return result
    }

    /**
     * 把旧章定位到新目录。先按策略决定是否走 URL 唯一命中，再决定是否标题兜底；
     * 未命中按 [ChapterReferencePolicy.onMiss] 返回 null（KEEP）或夹取结果（CLAMP）。
     */
    fun resolve(
        previousUrl: String,
        previousIndex: Int,
        oldChapters: List<TocEntry>,
        newChapters: List<TocEntry>,
        policy: ChapterReferencePolicy,
    ): ChapterReferenceResolution? {
        if (policy.urlPriority && previousUrl.isNotBlank()) {
            val index = uniqueIndexByUrl(newChapters)[previousUrl]
            if (index != null) {
                return ChapterReferenceResolution(
                    index = index,
                    url = newChapters[index].url,
                    confidence = null,
                    reason = "URL 唯一命中",
                    byUrl = true,
                )
            }
        }

        if (policy.titleAcceptance != ChapterTitleAcceptance.NONE) {
            val oldIndex = resolveOldIndex(previousUrl, previousIndex, oldChapters, policy.oldIndexLookup)
            if (oldIndex != null) {
                val match = ChapterMatcher.matchOne(oldChapters, oldIndex, newChapters)
                val accepted = when (policy.titleAcceptance) {
                    ChapterTitleAcceptance.ALL -> true
                    ChapterTitleAcceptance.TRUSTWORTHY_ONLY -> match.trustworthy
                    ChapterTitleAcceptance.NONE -> false
                }
                if (accepted) {
                    val url = newChapters.getOrNull(match.index)?.url ?: ""
                    if (!policy.rejectBlankTargetUrl || url.isNotBlank()) {
                        return ChapterReferenceResolution(
                            index = match.index,
                            url = url,
                            confidence = match.confidence,
                            reason = match.reason,
                            byUrl = false,
                        )
                    }
                }
            }
        }

        return when (policy.onMiss) {
            ChapterMissPolicy.KEEP -> null
            ChapterMissPolicy.CLAMP -> {
                val index = previousIndex.coerceIn(0, (newChapters.size - 1).coerceAtLeast(0))
                val url = newChapters.getOrNull(index)?.url ?: ""
                if (policy.rejectBlankTargetUrl && url.isBlank()) {
                    null
                } else {
                    ChapterReferenceResolution(
                        index = index,
                        url = url,
                        confidence = ChapterMatchConfidence.LOW,
                        reason = "按章号近似",
                        byUrl = false,
                    )
                }
            }
        }
    }

    private fun resolveOldIndex(
        previousUrl: String,
        previousIndex: Int,
        oldChapters: List<TocEntry>,
        lookup: OldIndexLookup,
    ): Int? = when (lookup) {
        OldIndexLookup.PREVIOUS_INDEX -> previousIndex
        OldIndexLookup.UNIQUE_URL_FALLBACK_PREVIOUS_INDEX ->
            if (oldChapters.getOrNull(previousIndex)?.url == previousUrl) {
                previousIndex
            } else {
                oldChapters.indices.singleOrNull { index -> oldChapters[index].url == previousUrl }
            }
        OldIndexLookup.LAST_WINS_URL_FALLBACK_PREVIOUS_INDEX_CLAMPED -> {
            val raw = lastWinsIndexByUrl(oldChapters)[previousUrl] ?: previousIndex
            raw.coerceIn(0, (oldChapters.size - 1).coerceAtLeast(0))
        }
    }
}
