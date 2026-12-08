package io.legado.content

import java.util.regex.PatternSyntaxException
import io.legado.model.ReplaceRule
import io.legado.port.logParsing
import io.legado.port.logRuleExecution
import io.legado.rules.JsSandbox

object ContentProcessor {

    /**
     * 图片占位行 `![图片](地址)` 不参与净化规则。
     *
     * 占位行是产品自己的契约：本地 EPUB 的插图、在线正文的配图、漫画的每一页都写成这一行，
     * 前端按**整行**还原成 `<img>`。上游 Legado 里图片根本不在正文文字里（ImageGetter 单独渲染），
     * 替换规则只作用于文字；我们把图塞进同一个字符串之后，任何一条面向文字写的规则都可能顺手
     * 把占位行改坏 —— 实测用户自己那批全局规则（`![` → `——`、半角括号 → 全角括号）会把整行打成
     * `——（地址）`，图就此消失，而且从正文里看不出是哪条规则干的。
     *
     * 所以规则执行前把占位行换成哨兵、执行完原样还原。哨兵用私用区码位（`\uE000` 包头 +
     * `\uE001..\uE00A` 当十进制位），不含数字、括号、`!`、`[` 这些规则最爱碰的字符；
     * 还原时若占位被规则并进了句子（去掉换行那类规则），补回换行让它重新独占一行。
     */
    private val IMAGE_PLACEHOLDER = Regex("!\\[[^\\]]*]\\(([^)]*)\\)")
    private const val SENTINEL_EDGE = '\uE000'
    private const val SENTINEL_ZERO = '\uE001'
    private val SENTINEL = Regex("\uE000([\uE001-\uE00A]+)\uE000")

    private fun encodeIndex(index: Int): String = buildString {
        append(SENTINEL_EDGE)
        index.toString().forEach { append((SENTINEL_ZERO.code + (it - '0')).toChar()) }
        append(SENTINEL_EDGE)
    }

    private fun decodeIndex(token: String): Int? =
        token.map { it.code - SENTINEL_ZERO.code }.joinToString("").toIntOrNull()

    /** 把占位行换成哨兵，原文按出现顺序存进 [saved]。 */
    private fun shieldPlaceholders(text: String, saved: MutableList<String>): String =
        IMAGE_PLACEHOLDER.replace(text) { match ->
            saved += match.value
            encodeIndex(saved.lastIndex)
        }

    /**
     * 哨兵还原成占位行。索引越界（规则把哨兵改坏了）就丢掉这一格，绝不让哨兵漏进正文。
     * 占位行必须独占一行：前面不是换行就补一个，后面紧跟文字也补一个。
     */
    private fun restorePlaceholders(text: String, saved: List<String>): String {
        if (saved.isEmpty() || !text.contains(SENTINEL_EDGE)) return text
        val out = StringBuilder(text.length + saved.size * 16)
        var last = 0
        for (match in SENTINEL.findAll(text)) {
            out.append(text, last, match.range.first)
            val placeholder = decodeIndex(match.groupValues[1])?.let { saved.getOrNull(it) }
            if (placeholder != null) {
                if (out.isNotEmpty() && out.last() != '\n') out.append('\n')
                out.append(placeholder)
                val next = match.range.last + 1
                if (next < text.length && text[next] != '\n') out.append('\n')
            }
            last = match.range.last + 1
        }
        out.append(text, last, text.length)
        return out.toString()
    }

    /**
     * 判断单条替换规则是否匹配当前书籍和书源作用域。
     */
    fun matchesScope(
        rule: ReplaceRule,
        bookName: String?,
        sourceUrl: String?,
        sourceName: String? = null,
    ): Boolean {
        if (!rule.isEnabled) return false

        // 检查排除范围 (excludeScope)
        val exclude = rule.excludeScope?.trim()
        if (!exclude.isNullOrBlank()) {
            val excludeTokens = splitTokens(exclude)
            if (excludeTokens.any { matchToken(it, bookName, sourceUrl, sourceName) }) {
                return false
            }
        }

        // 检查包含范围 (scope)
        val scope = rule.scope?.trim()
        if (scope.isNullOrBlank()) {
            return true // 空则全局生效
        }

        val tokens = splitTokens(scope)
        return tokens.any { matchToken(it, bookName, sourceUrl, sourceName) }
    }

    private fun splitTokens(scopeStr: String): List<String> =
        scopeStr.split(Regex("[\r\n,;+]+")).map { it.trim() }.filter { it.isNotBlank() }

    private fun matchToken(
        token: String,
        bookName: String?,
        sourceUrl: String?,
        sourceName: String?,
    ): Boolean {
        if (bookName != null && (bookName.equals(token, ignoreCase = true) || bookName.contains(token))) return true
        if (sourceUrl != null && (sourceUrl.equals(token, ignoreCase = true) || sourceUrl.contains(token))) return true
        if (sourceName != null && (sourceName.equals(token, ignoreCase = true) || sourceName.contains(token))) return true
        // 尝试作为正则匹配
        return runCatching {
            val regex = Regex(token, RegexOption.IGNORE_CASE)
            (bookName != null && regex.containsMatchIn(bookName)) ||
                (sourceUrl != null && regex.containsMatchIn(sourceUrl)) ||
                (sourceName != null && regex.containsMatchIn(sourceName))
        }.getOrDefault(false)
    }

    /**
     * 对正文执行净化规则链
     */
    fun processContent(
        content: String,
        rules: List<ReplaceRule>,
        jsSandbox: JsSandbox? = null,
        bookName: String? = null,
        chapterTitle: String? = null,
    ): String {
        if (content.isBlank() || rules.isEmpty()) return content
        var text = content

        val activeRules = rules
            .filter { it.isEnabled && it.scopeContent && it.pattern.isNotEmpty() }
            .sortedWith(compareBy({ it.order }, { it.createdAt }))

        for (rule in activeRules) {
            text = applyRule(text, rule, jsSandbox, bookName, chapterTitle)
        }
        return text
    }

    /**
     * 对章节标题执行净化规则
     */
    fun processTitle(
        title: String,
        rules: List<ReplaceRule>,
        jsSandbox: JsSandbox? = null,
        bookName: String? = null,
    ): String {
        if (title.isBlank() || rules.isEmpty()) return title
        var text = title

        val activeRules = rules
            .filter { it.isEnabled && it.scopeTitle && it.pattern.isNotEmpty() }
            .sortedWith(compareBy({ it.order }, { it.createdAt }))

        for (rule in activeRules) {
            text = applyRule(text, rule, jsSandbox, bookName, null)
        }
        return text
    }

    /**
     * 单条规则执行引擎（支持纯文本、正则捕获组、@js: 脚本）。
     *
     * 图片占位行在这一层就被遮蔽/还原（见 [IMAGE_PLACEHOLDER]），所以读正文、规则预览、
     * 标题净化三条链路一次覆盖，不用各自记得保护。
     */
    fun applyRule(
        text: String,
        rule: ReplaceRule,
        jsSandbox: JsSandbox? = null,
        bookName: String? = null,
        chapterTitle: String? = null,
    ): String {
        if (rule.pattern.isEmpty() || text.isEmpty()) return text
        val saved = mutableListOf<String>()
        val shielded = shieldPlaceholders(text, saved)
        val applied = applyRuleToText(shielded, rule, jsSandbox, bookName, chapterTitle)
        return restorePlaceholders(applied, saved)
    }

    private fun applyRuleToText(
        text: String,
        rule: ReplaceRule,
        jsSandbox: JsSandbox?,
        bookName: String?,
        chapterTitle: String?,
    ): String {
        if (rule.pattern.isEmpty() || text.isEmpty()) return text

        if (!rule.isRegex) {
            return text.replace(rule.pattern, rule.replacement)
        }

        // 正则模式
        return try {
            val regex = Regex(rule.pattern)
            val isJs = rule.replacement.startsWith("@js:") || (rule.replacement.contains("<js>") && rule.replacement.contains("</js>"))

            if (isJs && jsSandbox != null) {
                val jsCode = if (rule.replacement.contains("<js>")) {
                    rule.replacement.substringAfter("<js>").substringBefore("</js>")
                } else {
                    rule.replacement.removePrefix("@js:")
                }

                // 针对正则匹配到的每一个片段分别求值或全量求值
                val matches = regex.findAll(text).toList()
                if (matches.isEmpty()) return text

                val sb = StringBuilder()
                var lastIdx = 0
                for (m in matches) {
                    sb.append(text, lastIdx, m.range.first)
                    val jsResult = runCatching {
                        jsSandbox.eval(
                            jsCode,
                            mapOf(
                                "result" to m.value,
                                "bookName" to (bookName ?: ""),
                                "title" to (chapterTitle ?: ""),
                            )
                        )
                    }.onFailure { 
                        logRuleExecution("净化规则 JS 执行失败", mapOf(
                            "ruleId" to rule.id.toString(),
                            "pattern" to rule.pattern.take(80),
                            "errorMessage" to (it.message ?: "")
                        ), it)
                    }.getOrNull() ?: m.value
                    sb.append(jsResult)
                    lastIdx = m.range.last + 1
                }
                sb.append(text, lastIdx, text.length)
                sb.toString()
            } else {
                // 普通正则替换（原生支持 $1, $2 捕获组）
                regex.replace(text, rule.replacement)
            }
        } catch (e: PatternSyntaxException) {
            logParsing("净化规则正则编译失败", mapOf(
                "ruleId" to rule.id.toString(),
                "pattern" to rule.pattern.take(120),
                "errorMessage" to (e.message ?: "")
            ), e)
            text // 正则无效时保留原文，不中断阅读
        } catch (e: Throwable) {
            logRuleExecution("净化规则执行失败", mapOf(
                "ruleId" to rule.id.toString(),
                "pattern" to rule.pattern.take(120),
                "errorMessage" to (e.message ?: "")
            ), e)
            text // 任何意外都保留原文，不中断阅读
        }
    }
}
