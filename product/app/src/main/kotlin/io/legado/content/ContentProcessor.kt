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
     * 前端按**整行**还原成 `<img>`（`contentImageUrl`）。上游 Legado 里图片根本不在正文文字里
     * （ImageGetter 单独渲染），替换规则只作用于文字；我们把图塞进同一个字符串之后，任何一条
     * 面向文字写的规则都可能顺手把占位行改坏 —— 实测用户自己那批全局规则（`![` → `——`、
     * 半角括号 → 全角括号、`(?<=\n)\W+$` 删掉整行非文字）会把整行打成 `——（地址）` 甚至整行删掉，
     * 图就此消失，而且从正文里看不出是哪条规则干的。
     *
     * 所以规则**根本看不到占位行**：按行切开，占位行原样留在原地，规则只作用在它们之间的文字块上。
     * 这比「换成哨兵、执行完再还原」稳 —— 哨兵本身也是一串非文字字符，`(?<=\n)\W+$` 那类规则照样
     * 把它当垃圾整行删掉，还原时只能丢弃（实测图就是这么丢的）。
     *
     * 判定与前端 `CONTENT_IMAGE_LINE` 逐字同契约（整行 + http(s) 或站内绝对路径）：前端不认的行
     * （行内出现的 `![图](url)`、相对路径、`data:`）在这里同样不保护 —— 保护了也不会被渲染成图，
     * 反倒让「规则能不能改它」变得不可预期。副作用是规则不能跨占位行生效（去换行那类规则会在占位行
     * 两侧断开），这正是要的：占位行必须独占一行。
     */
    private val IMAGE_PLACEHOLDER_LINE =
        Regex("!\\[[^\\]]*]\\((https?://[^)\\s]+|/(?!/)[^)\\s]+)\\)")

    private fun isImagePlaceholderLine(line: String): Boolean =
        IMAGE_PLACEHOLDER_LINE.matches(line.trim())

    /**
     * 规则只作用于占位行之间的文字块；占位行原样进出、位置不变。
     *
     * 文字块被规则整块删空时留一个空行（保住「这里原本有内容」的分段），与直接对全文执行时
     * 「整段变空」的观感一致；块内多行被删空则收成一行空行，不逐行补。
     */
    private fun applyProtectingImageLines(text: String, apply: (String) -> String): String {
        if (!text.contains("![")) return apply(text)
        val out = ArrayList<String>()
        var block = ArrayList<String>()
        fun flush() {
            if (block.isEmpty()) return
            val processed = apply(block.joinToString("\n"))
            if (processed.isEmpty()) out.add("") else out.addAll(processed.split('\n'))
            block = ArrayList()
        }
        for (line in text.split('\n')) {
            if (isImagePlaceholderLine(line)) {
                flush()
                out.add(line)
            } else {
                block.add(line)
            }
        }
        flush()
        return out.joinToString("\n")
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
     * 图片占位行在这一层就被摘出去（见 [applyProtectingImageLines]），所以读正文、规则预览、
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
        return applyProtectingImageLines(text) { applyRuleToText(it, rule, jsSandbox, bookName, chapterTitle) }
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
