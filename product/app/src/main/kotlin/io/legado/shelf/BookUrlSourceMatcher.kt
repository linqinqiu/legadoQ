package io.legado.shelf

import io.legado.content.LooseJson
import io.legado.model.SourceRecord
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.net.URL
import java.util.Locale

data class BookUrlSourceCandidate(
    val id: String,
    val sourceUrl: String?,
    val bookUrlPattern: String?,
    val json: String,
)

sealed interface BookUrlMatchOutcome {
    data object InvalidUrl : BookUrlMatchOutcome
    data object NoMatch : BookUrlMatchOutcome
    data class Matched(val candidates: List<BookUrlSourceCandidate>) : BookUrlMatchOutcome
}

/**
 * 上游 legado `AddToBookshelfDialog` 的链接匹配规则，服务端化后保持同样的首成功顺序：
 * 显式指定的书源作为手动覆盖直接采用；否则先看 URL 尾巴上的 `origin`，该候选必须通过
 * `bookUrlPattern` 校验，再匹配同站点书源，最后匹配声明了 `bookUrlPattern` 的启用书源。
 *
 * 这里只做纯匹配，不抓网络；未配置、`NONE` 或非法正则的 `bookUrlPattern` 一律不命中，
 * 但不能拖垮整批候选。
 */
object BookUrlSourceMatcher {
    private const val MAX_REGEX_CHAR_READS_PER_PATTERN = 25_000
    private const val MAX_REGEX_CHAR_READS_PER_MATCH = 100_000

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    fun fromRecord(record: SourceRecord): BookUrlSourceCandidate? {
        val id = record.id.trim().takeIf { it.isNotEmpty() } ?: return null
        val obj = runCatching {
            json.parseToJsonElement(record.json) as? JsonObject
        }.getOrNull() ?: return null
        return BookUrlSourceCandidate(
            id = id,
            sourceUrl = obj.string("bookSourceUrl"),
            bookUrlPattern = obj.string("bookUrlPattern"),
            json = record.json,
        )
    }

    fun match(
        rawBookUrl: String,
        sources: List<BookUrlSourceCandidate>,
        requestedSourceId: String? = null,
    ): BookUrlMatchOutcome {
        val bookUrl = parseBookUrl(rawBookUrl) ?: return BookUrlMatchOutcome.InvalidUrl
        val requested = requestedSourceId?.trim()?.takeIf { it.isNotEmpty() }
        if (requested != null) {
            val chosen = sources.filter { it.id == requested }.distinctBy { it.id }
            return if (chosen.isEmpty()) BookUrlMatchOutcome.NoMatch else BookUrlMatchOutcome.Matched(chosen)
        }

        val result = mutableListOf<BookUrlSourceCandidate>()
        val seen = mutableSetOf<String>()
        val regexBudget = RegexWorkBudget(MAX_REGEX_CHAR_READS_PER_MATCH)
        val patternResults = mutableMapOf<String, Boolean>()
        fun add(candidate: BookUrlSourceCandidate) {
            if (seen.add(candidate.id)) result += candidate
        }
        fun matchesPattern(candidate: BookUrlSourceCandidate): Boolean =
            patternResults.getOrPut(candidate.id) {
                matchesBookUrlPattern(candidate, bookUrl.raw, regexBudget)
            }

        val embeddedOrigin = bookUrl.optionsOrigin
        if (embeddedOrigin != null) {
            sources
                .filter { it.id == embeddedOrigin && matchesPattern(it) }
                .forEach(::add)
        }

        sources
            .filter { candidate ->
                val sourceOrigin = candidate.sourceUrl?.let { parseHttpUrl(it)?.origin }
                sourceOrigin == bookUrl.origin
            }
            .forEach(::add)

        sources.filter(::matchesPattern).forEach(::add)

        return if (result.isEmpty()) {
            BookUrlMatchOutcome.NoMatch
        } else {
            BookUrlMatchOutcome.Matched(result)
        }
    }

    private fun matchesBookUrlPattern(
        candidate: BookUrlSourceCandidate,
        rawBookUrl: String,
        regexBudget: RegexWorkBudget,
    ): Boolean {
        val pattern = candidate.bookUrlPattern?.trim()
            ?.takeUnless { it.isEmpty() || it.equals("NONE", ignoreCase = true) }
            ?: return false
        if (!regexBudget.hasRemaining) return false
        return runCatching {
            Regex(pattern).matches(BudgetedCharSequence(rawBookUrl, regexBudget.newReader()))
        }.getOrDefault(false)
    }

    private class RegexWorkBudget(private var remaining: Int) {
        val hasRemaining: Boolean
            get() = remaining > 0

        fun newReader(): RegexReader = RegexReader(this, MAX_REGEX_CHAR_READS_PER_PATTERN)

        fun charge(): Boolean {
            if (remaining <= 0) return false
            remaining -= 1
            return true
        }
    }

    private class RegexReader(
        private val budget: RegexWorkBudget,
        private var remaining: Int,
    ) {
        fun read(source: CharSequence, index: Int): Char {
            if (remaining <= 0 || !budget.charge()) throw RegexBudgetExhaustedException()
            remaining -= 1
            return source[index]
        }
    }

    private class BudgetedCharSequence(
        private val source: CharSequence,
        private val reader: RegexReader,
    ) : CharSequence {
        override val length: Int = source.length

        override fun get(index: Int): Char = reader.read(source, index)

        override fun subSequence(startIndex: Int, endIndex: Int): CharSequence =
            BudgetedCharSequence(source.subSequence(startIndex, endIndex), reader)

        override fun toString(): String = source.toString()
    }

    private class RegexBudgetExhaustedException :
        RuntimeException(null, null, false, false)

    private data class HttpUrl(val origin: String)

    private data class ParsedBookUrl(
        val raw: String,
        val origin: String,
        val optionsOrigin: String?,
    )

    private fun parseBookUrl(raw: String): ParsedBookUrl? {
        val value = raw.trim()
        if (value.isEmpty()) return null
        val (baseUrl, tail) = LooseJson.extractTail(value)
        val parsed = parseHttpUrl(baseUrl) ?: return null
        return ParsedBookUrl(
            raw = value,
            origin = parsed.origin,
            optionsOrigin = tail?.let(::originFromOptions),
        )
    }

    private fun originFromOptions(tail: String): String? {
        val strict = runCatching { json.parseToJsonElement(tail) as? JsonObject }.getOrNull()
            ?: LooseJson.toStrict(tail)?.let { normalized ->
                runCatching { json.parseToJsonElement(normalized) as? JsonObject }.getOrNull()
            }
            ?: return null
        return strict.string("origin")
    }

    private fun parseHttpUrl(raw: String): HttpUrl? {
        val value = raw.trim()
        if (value.isEmpty()) return null
        val url = runCatching { URL(value) }.getOrNull() ?: return null
        val scheme = url.protocol.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return null
        val host = url.host?.trim()?.trimEnd('.')?.lowercase(Locale.ROOT)
        if (host.isNullOrEmpty()) return null
        val defaultPort = if (scheme == "https") 443 else 80
        val port = if (url.port >= 0 && url.port != defaultPort) ":${url.port}" else ""
        return HttpUrl(origin = "$scheme://$host$port")
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
}
