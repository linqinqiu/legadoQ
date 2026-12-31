package io.legado.data

/**
 * 章节序号的边界口径，集中成纯函数。
 *
 * 为什么要单独抽：这些判断原先散在 `Bookshelf.clampBookshelfProgress`（夹回末章）、
 * `BookContentCache.evictBookContentCache`（窗口外才算淘汰候选）等处，写法各不相同却又互相依赖 ——
 * 夹取的边界一旦与淘汰窗口的边界不一致，就会出现「进度夹到第 900 章、缓存却认为第 899 章在窗口外」
 * 这类没人单测得到的错位。抽成纯函数后，边界本身可以被逐条钉住。
 *
 * 口径与上游/archive 分支的 `ReadBookChapterIndexPolicy` 对齐（见 R1-06 F13）：
 * 章数未知（≤0）时只拒负数，让非负序号继续走正常的「该章不存在」错误路径，
 * 不把「目录还没拉回来」当成「序号非法」。
 */
internal object ChapterIndexPolicy {

    /** 章数未知时是否允许尝试加载该序号；[knownChapterCount] ≤ 0 表示目录尚未知。 */
    fun canLoad(index: Int, knownChapterCount: Int): Boolean =
        index >= 0 && (knownChapterCount <= 0 || index < knownChapterCount)

    /** 已知章数时是否指向真实存在的一章。 */
    fun canSelect(index: Int, chapterCount: Int): Boolean =
        chapterCount > 0 && index >= 0 && index < chapterCount

    /** 把越界序号夹回 [0, chapterCount-1]；章数为 0 时夹成 0（读者随后会拿到「没有章节」的正常错误）。 */
    fun clamp(index: Int, chapterCount: Int): Int =
        if (chapterCount <= 0) 0 else index.coerceIn(0, chapterCount - 1)

    /**
     * 正文缓存的保留窗口：以 [keepIndex] 为中心、左右各 [window] 章，闭区间。
     * 不夹到 0 —— `chapter_index` 落库时已保证非负，负数端只是「下面没有章」。夹取会掩盖
     * 与 SQL 条件的差异，让单测失去意义。
     */
    fun keepWindow(keepIndex: Int, window: Int): IntRange =
        (keepIndex - window)..(keepIndex + window)

    /** 序号是否落在保留窗口之外（窗口用 [keepWindow] 算，与 SQL 的 `< low or > high` 逐字对应）。 */
    fun isOutsideKeepWindow(index: Int, keepIndex: Int, window: Int): Boolean =
        index < keepIndex - window || index > keepIndex + window
}
