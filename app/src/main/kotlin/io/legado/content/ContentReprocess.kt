package io.legado.content

import io.legado.model.ChapterContent
import io.legado.model.ReplaceRule
import io.legado.rules.JsSandbox
import java.security.MessageDigest

/**
 * 正文净化管线的版本号。
 *
 * `book_content_cache` 里存的是**净化之后**的正文；替换规则一改，旧正文就与当前规则不符。
 * 有了版本号，读缓存时比一个字符串就知道要不要重算 —— 不用重新联网，也不用等用户点「刷新」。
 *
 * 参与版本的是「这一章实际生效的规则集合」（调用方已按书/书源作用域筛过）：
 * 顺序、正文/标题作用域、正则标志、替换串、超时都会影响输出，全部计入。
 * 与输出无关的字段（name/group/时间戳）不计入 —— 改个名字不该让全库正文重算。
 */
object ContentVersion {
    /** 管线本身的行为版本：将来改 [ContentProcessor] 的净化逻辑（而不是规则内容）时递增。 */
    private const val PIPELINE = "content-pipeline-v1"

    fun of(rules: List<ReplaceRule>): String {
        val active = rules
            .filter { it.isEnabled && it.pattern.isNotEmpty() && (it.scopeContent || it.scopeTitle) }
            .sortedWith(compareBy({ it.order }, { it.createdAt }, { it.id }))
        val payload = buildString {
            append(PIPELINE)
            for (rule in active) {
                append('\u0000').append(rule.id)
                append('\u0001').append(rule.pattern)
                append('\u0001').append(rule.replacement)
                append('\u0001').append(rule.isRegex)
                append('\u0001').append(rule.scopeContent).append(rule.scopeTitle)
                append('\u0001').append(rule.timeoutMillisecond)
            }
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8))
        return "sha256-128:" + digest.joinToString("") { "%02x".format(it) }.take(32)
    }
}

/**
 * 用缓存的原文按当前规则重算正文（本地、不联网）。
 *
 * 与回源路径用的是同一个 [ContentProcessor]，所以对同一份原文，重算结果与 force 回源逐字节一致。
 * 标题只保留净化后的旧值（缓存没有原文标题），重算时在旧标题上再净化一次：
 * 替换规则通常幂等，最坏情况也只是标题多套一层作用域判断，不影响正文与阅读位置。
 */
object ContentReprocess {
    fun rebuild(
        raw: String,
        title: String?,
        rules: List<ReplaceRule>,
        jsSandbox: JsSandbox?,
        bookName: String?,
    ): ChapterContent {
        val text = ContentProcessor.processContent(raw, rules, jsSandbox, bookName, title)
        val cleanedTitle = title?.takeIf { it.isNotBlank() }?.let {
            ContentProcessor.processTitle(it, rules, jsSandbox, bookName)
        }
        return ChapterContent(cleanedTitle ?: title, text)
    }
}
