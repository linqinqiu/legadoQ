package io.legado.rules

import io.legado.model.ChapterContent

/**
 * 一次正文取回的结果，比阅读器看到的 [ChapterContent] 多两样「落库原料」：
 *
 * - [raw]：净化规则**之前**的正文。缓存只在规则改动后需要重算，有原文就能在本地重算，不必再联网，
 *   用户也不用点「刷新正文」。媒体章节（正文本身就是一条音频/视频地址）没有可重算的文本，为 null。
 * - [version]：本次生效的净化管线版本（[io.legado.content.ContentVersion.of]）。写缓存时一起存，
 *   读的时候比对，就知道缓存里的正文是不是按当前规则净化的。
 */
data class ContentFetch(
    val content: ChapterContent,
    val raw: String? = null,
    val version: String? = null,
)
