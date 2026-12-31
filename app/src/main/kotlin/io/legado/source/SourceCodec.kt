package io.legado.source

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import io.legado.model.ValidateResponse

data class ParsedSource(
    val id: String,
    val name: String,
    val url: String,
    val group: String?,
    val enabled: Boolean,
    val isJs: Boolean,
    val hasLogin: Boolean = false,
    /**
     * 这条源有没有任何可执行的规则（搜索/发现/详情/目录/正文里至少一个非空字段）。
     *
     * 兄弟包的备份里真实存在"只剩元数据"的条目（本机库 5,600 条里 582 条）：
     * 导入不报错、列表里也看得见，但一步都跑不出来。存成列，列表才筛得出来。
     */
    val hasRules: Boolean = true,
    val customOrder: Int? = null,
    val json: String,
    val warnings: List<String> = emptyList(),
)

/** 判"有没有规则"时认的五个对象。 */
internal val SOURCE_RULE_KEYS = listOf("ruleSearch", "ruleExplore", "ruleBookInfo", "ruleToc", "ruleContent")

/** [SourceCodec.parseRss] 的结果：摊平出列表页要用的字段，规则原文整体留在 [json] 里交给引擎。 */
data class ParsedRssSource(
    val sourceUrl: String,
    val name: String,
    val group: String?,
    val icon: String?,
    val enabled: Boolean,
    val hasListRule: Boolean,
    val json: String,
)

object SourceCodec {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    fun validate(text: String): ValidateResponse = try {
        val parsed = parse(text)
        ValidateResponse(true, emptyList(), parsed.warnings)
    } catch (error: IllegalArgumentException) {
        ValidateResponse(false, listOf(error.message ?: "JSON 无效"), emptyList())
    }

    fun parse(text: String): ParsedSource {
        val cleanText = text.trim().removePrefix("\uFEFF")
        require(cleanText.toByteArray().size <= MAX_SOURCE_BYTES) { "书源不能超过 1 MiB" }
        val objectValue = try { json.parseToJsonElement(cleanText) as? JsonObject } catch (_: Exception) { null }
            ?: throw IllegalArgumentException(
                if (looksLikeJsSourcePayload(cleanText)) JS_SOURCE_UNSUPPORTED_MESSAGE else "书源必须是 JSON 对象"
            )
        val rawUrl = (objectValue.string("bookSourceUrl")
            ?: objectValue.string("sourceUrl")
            ?: objectValue.string("url"))?.trim()
            ?: throw IllegalArgumentException("缺少 bookSourceUrl")
        require(rawUrl.isNotBlank()) { "bookSourceUrl 不能为空" }
        val fixedUrl = when {
            rawUrl.startsWith("//") -> "https:$rawUrl"
            else -> rawUrl
        }
        // Legado source URLs may carry annotations such as `https://host/##@group` or `https://host/#module`.
        // The server only needs the reachable origin; annotations are metadata used by the Android client.
        val url = normalizeSourceUrl(fixedUrl)
        val name = (objectValue.string("bookSourceName")
            ?: objectValue.string("sourceName")
            ?: objectValue.string("name"))
            ?.takeIf { it.isNotBlank() } ?: url
        val group = objectValue.string("bookSourceGroup")
            ?: objectValue.string("sourceGroup")
            ?: objectValue.string("group")
        val enabled = objectValue.boolean("enabled")
            ?: objectValue.boolean("enable")
            ?: true
        val normalizedMap = objectValue.toMutableMap()
        normalizedMap["bookSourceUrl"] = JsonPrimitive(url)
        normalizedMap["bookSourceName"] = JsonPrimitive(name)
        val normalizedJson = json.encodeToString(
            JsonElement.serializer(),
            JsonObject(normalizedMap),
        )
        val hasLogin = !objectValue.string("loginUi").isNullOrBlank() ||
            !objectValue.string("loginUrl").isNullOrBlank() ||
            !objectValue.string("loginCheckJs").isNullOrBlank()
        return ParsedSource(
            id = url,
            name = name,
            url = url,
            group = group,
            enabled = enabled,
            isJs = !objectValue.string("mainJs").isNullOrBlank(),
            hasLogin = hasLogin,
            hasRules = hasRules(objectValue),
            customOrder = objectValue.int("customOrder"),
            json = normalizedJson,
            warnings = scanIncompatibilities(objectValue),
        )
    }

    /**
     * 这条源有没有任何可执行的规则。
     *
     * 判据是非空 `mainJs`，或五个规则对象里至少有一个非空字段；不看对象在不在：
     * 只剩元数据的条目通常连键都没有，也有的是 `{}` 或全空串。
     * 前端编辑器里那条提示、列表里的筛选、导入回填都用这一条 —— 不要另写一套。
     *
     * 解析不了（JSON 坏了）按"有规则"处理：那是另一种错误，由 JSON 报错条去说，
     * 别在这里把它也算成"缺规则"。
     */
    fun hasRules(text: String): Boolean = try {
        (json.parseToJsonElement(text) as? JsonObject)?.let(::hasRules) ?: true
    } catch (_: Exception) {
        true
    }

    fun hasRules(obj: JsonObject): Boolean =
        !obj.string("mainJs").isNullOrBlank() || SOURCE_RULE_KEYS.any { key ->
            (obj[key] as? JsonObject)?.let { rule ->
                rule.keys.any { field -> rule.string(field)?.isNotBlank() == true }
            } == true
        }

    /** 对外复用：把书源标识（可带 `#` / `##` 注解）归一化为服务端使用的 sourceId（备份导入时对齐书架 origin）。 */
    fun normalizeSourceId(raw: String): String = normalizeSourceUrl(raw)

    /**
     * RSS 订阅源（手机「订阅」页那些源，上游 `data/entities/RssSource.kt`）。字段名与书源不同：
     * 名称是 `sourceName`、主键是 `sourceUrl`，正文规则 `ruleContent` 是**规则字符串**而不是书源那样的规则对象。
     * `sourceUrl` 原样保留，不剥 `#` 注解 —— 上游就是拿它直接当 baseUrl 发请求的。
     */
    fun parseRss(text: String): ParsedRssSource {
        val cleanText = text.trim().removePrefix("\uFEFF")
        require(cleanText.toByteArray().size <= MAX_SOURCE_BYTES) { "RSS 源不能超过 1 MiB" }
        val source = try { json.parseToJsonElement(cleanText) as? JsonObject } catch (_: Exception) { null }
            ?: throw IllegalArgumentException("RSS 源必须是 JSON 对象")
        val url = source.string("sourceUrl") ?: throw IllegalArgumentException("缺少 sourceUrl")
        require(url.isNotBlank()) { "sourceUrl 不能为空" }
        return ParsedRssSource(
            sourceUrl = if (url.startsWith("//")) "https:$url" else url,
            name = source.string("sourceName")?.takeIf { it.isNotBlank() } ?: url,
            group = source.string("sourceGroup")?.takeIf { it.isNotBlank() },
            icon = source.string("sourceIcon")?.takeIf { it.isNotBlank() },
            enabled = source.boolean("enabled") ?: true,
            hasListRule = !source.string("ruleArticles").isNullOrBlank(),
            json = cleanText,
        )
    }

    private fun normalizeSourceUrl(rawUrl: String): String = rawUrl
        .substringBefore("##")
        .substringBefore("#")
        .trim()
        .ifBlank { rawUrl }

    private fun JsonObject.string(key: String): String? {
        val primitive = get(key) as? JsonPrimitive ?: return null
        return primitive.contentOrNull?.trim()
    }

    private fun JsonObject.boolean(key: String): Boolean? {
        val primitive = get(key) as? JsonPrimitive ?: return null
        primitive.booleanOrNull?.let { return it }
        val content = primitive.contentOrNull?.trim()?.lowercase() ?: return null
        return when (content) {
            "true", "1" -> true
            "false", "0" -> false
            else -> null
        }
    }

    private fun JsonObject.int(key: String): Int? =
        (get(key) as? JsonPrimitive)?.contentOrNull?.trim()?.toIntOrNull()

    /**
     * 静态扫「已知不兼容写法」，产出给人看的提示（不执行、不改校验的 valid 结论）。
     * 依据 `docs/product/compatibility.md` §4/§4.1/§6：这几类都是「存得下、导入不报错、但服务端跑不出」的写法，
     * 静默会让人以为跑不出是本服务的 bug，所以主动说出来。
     * 注：上游式分页占位 `<页1,页2,…>` 已对齐上游语义（S0/C-02，2026-11-12 收口），不再是兼容缺口，
     * 原来那条"本服务端不解析它"的告警已撤销——语义判据见 PagingSegmentTest / PagingDetectionTest。
     */
    private fun scanIncompatibilities(obj: JsonObject): List<String> {
        val warnings = mutableListOf<String>()

        val review = obj["ruleReview"] as? JsonObject
        val hasReviewRule = review != null && review.keys.any { key ->
            key != "enabled" && review.string(key)?.isNotBlank() == true
        }
        if (hasReviewRule) {
            warnings += "检测到段评规则（ruleReview）：详情列表服务端只读支持，阅读器也有段评浮层（选中正文 → 段评，或正文右键 → 段评）；需配 detailListRule 与 reviewDetailUrl 才有内容。统计徽章、子评论与发帖/点赞/删除等写操作服务端不执行。"
        }

        if (obj.string("mainJs").isNullOrBlank() &&
            obj.string("searchUrl").isNullOrBlank() &&
            obj.string("exploreUrl").isNullOrBlank()
        ) {
            warnings += "顶层既没有 searchUrl 也没有 exploreUrl：这个源没有可用入口，只能靠逐本书链接打开。"
        }

        /*
         * 一条规则都没有：兄弟包的备份里确实存在这种"只剩元数据"的条目
         * （本机库实测 5,600 条里 582 条）。它们导入不报错、列表里也看得见，
         * 但搜索 / 详情 / 目录 / 正文一步都跑不出来 —— 不说出来，用户只会以为
         * 是本服务端解析不了。判据与 [hasRules] 同一份。
         */
        if (!hasRules(obj)) {
            warnings += "这条书源没有任何规则字段（ruleSearch / ruleToc / ruleContent 都是空的）：搜不到书，也取不到目录与正文。" +
                "常见原因是导入的备份里这一条只剩了元数据，需要重新导入完整的那一份。"
        }

        if (obj.boolean("webView") == true) {
            warnings += "标记了 webView：服务端没有 Android WebView，需要真浏览器过 JS 挑战/风控的站点在这里跑不通（体检会记为 needs_webview，不算坏）。"
        }

        /*
         * 存得下、可编辑、导入不报错，但后端根本没有执行点的字段。
         * 本机库实测（2026-11-13）：preUpdateJs 非空 36 条、webJs 8 条、postUpdateJs 未统计。
         * （concurrentRate 42 条自 2026-12-01 起已由 `rules/SourceConcurrentRate.kt` 执行，不再算缺口。）
         * 静默会让用户以为「源坏了」或「服务端解析不了」，所以逐项说明。
         */
        val tocRule = obj["ruleToc"] as? JsonObject
        if (!tocRule?.string("preUpdateJs").isNullOrBlank()) {
            warnings += "配置了 ruleToc.preUpdateJs：本服务端不执行「更新目录前」的脚本。" +
                "依赖它刷新目录地址（java.refreshTocUrl / java.reGetBook）的源，目录可能取不到或停在旧地址。"
        }
        if (!tocRule?.string("postUpdateJs").isNullOrBlank()) {
            warnings += "配置了 ruleToc.postUpdateJs：本服务端不执行「更新目录后」的脚本。" +
                "依赖它清理目录（java.refreshTocUrl / 去重 / 排序）的源，刷新出的目录可能带广告标题或重复章。"
        }
        val contentRule = obj["ruleContent"] as? JsonObject
        if (!contentRule?.string("webJs").isNullOrBlank()) {
            warnings += "配置了 ruleContent.webJs：那是 Android WebView 取正文的入口，本服务端没有 WebView，该字段不执行。"
        }
        if (contentRule?.boolean("cacheContent") != null) {
            warnings += "配置了 ruleContent.cacheContent：上游用它控制批量读取时是否回存正文；" +
                "本服务端始终按自己的缓存策略回存（书架里的书按章缓存），该开关不单独生效。"
        }
        /*
         * 批量取正文（上游 2026-09-07 的 `BatchContentContext`，PR #1184）。
         *
         * 本服务端只把 `contentBatch` / `maxBatchSize` 原样透传进 JS（`JsSandbox.createRuleContentBridge`），
         * 没有执行点：既不会拿这批章节去调脚本，也没有上游那个 `java.cacheContent(chapter, content)`
         * 回存桥。不说清楚的话，源作者写了 `java.cacheContent(...)` 只会得到一个
         * 「undefined is not a function」，而界面上看不出是本服务端不执行还是源坏了。
         * 语料 7,441 源里这两个字段目前是 0 条（2026-09-22 快照），所以这是给新导出源准备的说明。
         */
        if (!contentRule?.string("contentBatch").isNullOrBlank()) {
            warnings += "配置了 ruleContent.contentBatch：那是上游「批量取正文」的入口（脚本里逐章调 java.cacheContent 回存）。" +
                "本服务端不执行批量取正文，也没有 java.cacheContent —— 依赖它的源会取不到正文，改用单章 content 规则即可。"
        } else if (contentRule?.get("maxBatchSize") != null) {
            warnings += "配置了 ruleContent.maxBatchSize：它只在批量取正文（contentBatch）里生效，" +
                "本服务端不执行批量取正文，这个上限不生效。"
        }

        /*
         * `bookUrlPattern` 已由 `POST /api/bookshelf/from-url` 执行；仍提示正则方言差异，
         * 因为 Android/Java 正则里少数写法与 Kotlin/JVM `Regex` 不完全同名。
         * 空值、`NONE` 与无法编译的正则在匹配时跳过，不影响书源导入。
         */
        val bookUrlPattern = obj.string("bookUrlPattern")
        if (!bookUrlPattern.isNullOrBlank() && !bookUrlPattern.equals("NONE", ignoreCase = true)) {
            val invalid = runCatching { Regex(bookUrlPattern) }.isFailure
            if (invalid) {
                warnings += "配置了 bookUrlPattern，但当前正则无法编译：/api/bookshelf/from-url 匹配时会跳过它。"
            }
        }
        val downloadUrls = obj["downloadUrls"]
        val hasDownloadUrls = when (downloadUrls) {
            is JsonArray -> downloadUrls.isNotEmpty()
            else -> !obj.string("downloadUrls").isNullOrBlank() && obj.string("downloadUrls") != "[]"
        }
        if (hasDownloadUrls) {
            warnings += "配置了 downloadUrls（上游「下载全本」规则）：本服务端没有整书下载队列，" +
                "按章缓存是另一套语义，该字段不执行。"
        }
        if (obj.boolean("canReName") != null) {
            warnings += "配置了 canReName（上游允许客户端重命名书名）：本服务端不限制重命名，该开关不生效。"
        }

        return warnings
    }

    /**
     * 上游 Android 还有一种「单文件 JS 书源」：载荷整份是 `.js`（`var config = {bookSourceUrl…}` 加
     * `function search/getBookInfo/getChapters/getContent`），不是 JSON 对象。本服务端只执行 JSON 源里的
     * `mainJs` 片段，这种 `.js` 载荷整份导不进来；认出来以后要直说格式不支持，而不是回一句
     * 「书源必须是 JSON 对象」让用户去猜哪段 JSON 坏了。
     *
     * 先排除 `{` / `[` 开头：那要么已经解析成 JSON、要么就是坏 JSON，不该被误判成 JS 源。
     */
    internal fun looksLikeJsSourcePayload(text: String): Boolean {
        val trimmed = text.trimStart()
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) return false
        return JS_SOURCE_FUNCTION.containsMatchIn(trimmed) || JS_SOURCE_CONFIG.containsMatchIn(trimmed)
    }

    private val JS_SOURCE_FUNCTION = Regex("""function\s+(?:search|getBookInfo|getChapters|getContent)\s*\(""")
    private val JS_SOURCE_CONFIG = Regex("""(?:var|let|const)\s+config\s*=""")

    private const val JS_SOURCE_UNSUPPORTED_MESSAGE =
        "这是上游「单文件 JS 书源」（.js），本服务端暂不支持该格式；请改用 JSON 书源，或在手机端导出 JSON 后再导入"

    private const val MAX_SOURCE_BYTES = 1024 * 1024
}
