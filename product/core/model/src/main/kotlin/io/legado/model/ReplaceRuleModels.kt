package io.legado.model

import kotlinx.serialization.Serializable

@Serializable
data class ReplaceRule(
    val id: String = "",
    val name: String = "",
    val group: String? = null,
    val pattern: String = "",
    val replacement: String = "",
    val isRegex: Boolean = true,
    val scope: String? = null,
    val excludeScope: String? = null,
    val scopeTitle: Boolean = false,
    val scopeContent: Boolean = true,
    val isEnabled: Boolean = true,
    val order: Int = 0,
    val timeoutMillisecond: Long = 3000L,
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
)

@Serializable
data class ReplaceRuleToggleRequest(
    val ids: List<String>,
    val enabled: Boolean,
)

@Serializable
data class ReplaceRuleImportRequest(
    val rules: List<ReplaceRule>? = null,
    val url: String? = null,
)

@Serializable
data class ReplaceRuleImportResponse(
    val imported: Int,
    val updated: Int,
    val skipped: Int,
    val total: Int,
)

@Serializable
data class ReplaceRulePreviewRequest(
    val text: String,
    val rule: ReplaceRule? = null,
    val bookName: String? = null,
    val sourceUrl: String? = null,
)

@Serializable
data class ReplaceRulePreviewResponse(
    val originalText: String,
    val cleanedText: String,
    val changed: Boolean,
    val appliedRules: List<String> = emptyList(),
)

@Serializable
data class BatchSourceRequest(
    val action: String, // "enable", "disable", "delete", "set_group"
    val ids: List<String>,
    val group: String? = null,
)

@Serializable
data class BatchSourceResponse(
    val ok: Boolean,
    val affected: Int,
    val action: String,
    val message: String? = null,
)

@Serializable
data class SourceHealthCheckRequest(
    val ids: List<String>? = null,
    val timeoutMs: Long = 5000L,
    /** 体检用的搜索关键词；书源自带 checkKeyWord 时优先用源自己的。 */
    val keyword: String? = null,
    /**
     * 深度体检：搜索真的搜到书以后，再用**第一条结果**依次跑详情 → 目录 → 首章正文。
     *
     * 默认关闭：每个源会从 1 次请求变成 4 次，整库体检的成本与站点压力都翻几倍。
     * 打开后结论写在 [SourceHealthCheckItem.deepCheck] 里（[SourceHealthCheckItem.statusCategory]
     * 会变成 `partial`：能搜到书，但至少有一环取不到）。
     */
    val deep: Boolean = false,
)

/** 深度体检的结论：停在第一个失败的环节（成功时 `stage = "content"` 表示三环都过了）。 */
@Serializable
data class SourceDeepCheck(
    /** `details` · `toc` · `content` */
    val stage: String,
    val ok: Boolean,
    val latencyMs: Long = 0,
    val error: String? = null,
)

@Serializable
data class SourceHealthCheckItem(
    val id: String,
    val name: String,
    val ok: Boolean,
    val latencyMs: Long,
    val statusCode: Int = 0,
    /**
     * valid · slow · empty · blocked · needs_login · needs_webview · unreachable · tls · broken · invalid ·
     * explore_only · no_search · uncheckable · partial（能搜到书，但深度体检有一环取不到）·
     * rate_limited（429 或本地 concurrentRate 等待超预算：是节奏问题，不是源死了）
     */
    val statusCategory: String,
    val error: String? = null,
    /** 只有请求里 `deep = true` 且搜索真的搜到书时才非空。 */
    val deepCheck: SourceDeepCheck? = null,
)

@Serializable
data class SourceHealthCheckResponse(
    val total: Int,
    val successCount: Int,
    val slowCount: Int,
    val failedCount: Int,
    val durationMs: Long,
    val results: List<SourceHealthCheckItem>,
)
