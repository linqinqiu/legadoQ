package io.legado.data

import io.legado.localbook.LocalBookParser
import io.legado.localbook.ParsedBook
import io.legado.model.BookshelfItem
import io.legado.model.CachedBookRequest
import io.legado.model.CachedChapterOrphan
import io.legado.model.CachedChapterText
import io.legado.model.Chapter
import io.legado.model.ChapterContent
import io.legado.model.ContentProcess
import io.legado.model.ContentProcessRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * `Database` 的目录（TOC）缓存、同书刷新锁与版本校验，以及目录重排后的章引用重映射
 * （`reading_progress` / `book_note` / `book_content_cache` / `reading_log`）。由原 `data/CacheDao.kt`
 * 按职责拆分而来（无上游对等的正文缓存面留在 `BookContentCache.kt`；上游 `CacheDao` 是键值运行缓存，不是正文缓存）。
 * 写成同包扩展函数：调用点 `database.foo()` 与成员写法逐字一致；连接、`connect`/`write`（internal）、
 * 建表与迁移留在 `Database.kt`。跨包调用这些面需 `import io.legado.data.<方法>`（顶层扩展不是成员）。
 */
fun Database.getTocCache(sourceId: String, tocUrl: String): List<Chapter>? = connect { db ->
    readTocCache(db, sourceId, tocUrl)
}

/**
 * 这本书的目录章节（调用方不必知道 toc_url 是哪个）。给「章节窗口」这类只读目录的用法；
 * 没有目录缓存返回 null —— 别拿空列表冒充"这本书没有章节"。
 */
fun Database.tocChapters(sourceId: String, bookUrl: String): List<Chapter>? = connect { db ->
    readTocChapters(db, sourceId, bookUrl)
}

/** 单条目录缓存的读取（不自己开连接：给已在事务里的调用方用，也避免嵌套连接）。 */
internal fun readTocCache(db: java.sql.Connection, sourceId: String, tocUrl: String): List<Chapter>? =
    db.prepareStatement("select chapters_json from book_toc_cache where source_id = ? and toc_url = ?").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, tocUrl)
        stmt.executeQuery().use { rs ->
            if (rs.next()) {
                runCatching { Json.decodeFromString<List<Chapter>>(rs.getString(1)) }.getOrNull()
            } else null
        }
    }

/**
 * 这本书的目录章节（不自己开连接）。先按 `book_url` 当 toc_url 取，再退回书架记的 `toc_url` ——
 * 目录缓存两条都写（见 [cacheBook]），但老库/局部缓存可能只有其中一条。
 * 没有目录缓存时返回 null（调用方据此区分"位置未知"与"章号 0"）。
 */
internal fun readTocChapters(db: java.sql.Connection, sourceId: String, bookUrl: String): List<Chapter>? {
    readTocCache(db, sourceId, bookUrl)?.let { return it }
    val tocUrl = db.prepareStatement("select toc_url from book_shelf where source_id = ? and book_url = ?").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null }
    } ?: return null
    return readTocCache(db, sourceId, tocUrl)
}

/**
 * 章号从目录里查（正文缓存表按 URL 存正文，章号的权威在目录）。查不到返回 0。
 * 注意这里是 `firstOrNull`：重复 URL 取第一条；与 [ChapterReferenceResolver.uniqueIndexByUrl]
 * 的「重复 URL 拒绝歧义」语义不同，本轮不并入 resolver（零行为变更）。
 */
internal fun tocChapterIndex(db: java.sql.Connection, sourceId: String, bookUrl: String, chapterUrl: String): Int =
    readTocChapters(db, sourceId, bookUrl)?.firstOrNull { it.url == chapterUrl }?.index ?: 0

/**
 * 清掉一本书的目录缓存（「刷新目录」用）：按 `instr` 匹配而不按精确等号 ——
 * 目录地址可能轮换（`preUpdateJs` 的典型意图），旧缓存的 `toc_url` 不再等于当前地址，
 * 但仍是当前 `bookUrl` 的派生态。用 `instr` 才能把它们一并清掉；`like '%x%'` 会把
 * bookUrl 里的 `%`/`_` 当通配符误删别的书，所以这里沿用移出书架那处的写法。
 */
fun Database.clearTocCache(sourceId: String, bookUrl: String): Int = write { db ->
    db.prepareStatement("delete from book_toc_cache where source_id=? and (toc_url=? or instr(toc_url, ?) > 0)").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.setString(3, bookUrl)
        stmt.executeUpdate()
    }
}

fun Database.saveTocCache(sourceId: String, tocUrl: String, chapters: List<Chapter>) = write { db ->
    db.prepareStatement("""
        insert into book_toc_cache(source_id, toc_url, chapters_json, updated_at)
        values(?, ?, ?, ?)
        on conflict(source_id, toc_url) do update set
            chapters_json = excluded.chapters_json, updated_at = excluded.updated_at
    """.trimIndent()).use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, tocUrl)
        stmt.setString(3, Json.encodeToString(chapters))
        stmt.setLong(4, System.currentTimeMillis())
        stmt.executeUpdate()
    }
}

internal data class TocCacheVersion(val bookshelfTocUrl: String?, val aliasUpdatedAt: Long?)

internal object TocRefreshLocks {
    private const val STRIPE_COUNT = 64
    private val stripes = Array(STRIPE_COUNT) { Mutex() }

    suspend fun <T> withLock(sourceId: String, bookUrl: String, block: suspend () -> T): T {
        val key = "$sourceId\u0000$bookUrl"
        return stripes[Math.floorMod(key.hashCode(), STRIPE_COUNT)].withLock { block() }
    }
}

internal fun Database.tocCacheVersion(sourceId: String, bookUrl: String): TocCacheVersion = connect { db ->
    readTocCacheVersion(db, sourceId, bookUrl)
}

private fun readTocCacheVersion(db: java.sql.Connection, sourceId: String, bookUrl: String): TocCacheVersion {
    val bookshelfTocUrl = db.prepareStatement("select toc_url from book_shelf where source_id=? and book_url=?").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null }
    }
    val aliasUpdatedAt = db.prepareStatement("select updated_at from book_toc_cache where source_id=? and toc_url=?").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.executeQuery().use { rs -> if (rs.next()) rs.getLong(1) else null }
    }
    return TocCacheVersion(bookshelfTocUrl, aliasUpdatedAt)
}

internal fun Database.saveTocCacheIfUnchanged(
    sourceId: String,
    bookUrl: String,
    tocUrls: List<String>,
    chapters: List<Chapter>,
    expected: TocCacheVersion,
): Boolean = transaction { db ->
    if (readTocCacheVersion(db, sourceId, bookUrl) != expected) return@transaction false
    val previousChapters = readCurrentToc(db, sourceId, bookUrl, expected)
    val now = System.currentTimeMillis()
    db.prepareStatement("""
        insert into book_toc_cache(source_id, toc_url, chapters_json, updated_at)
        values(?, ?, ?, ?)
        on conflict(source_id, toc_url) do update set
            chapters_json = excluded.chapters_json, updated_at = excluded.updated_at
    """.trimIndent()).use { stmt ->
        tocUrls.distinct().forEach { key ->
            stmt.setString(1, sourceId)
            stmt.setString(2, key)
            stmt.setString(3, Json.encodeToString(chapters))
            stmt.setLong(4, now)
            stmt.addBatch()
        }
        stmt.executeBatch()
    }
    remapChapterReferences(db, sourceId, bookUrl, previousChapters, chapters)
    true
}

fun Database.replaceTocCacheAndBookshelfUrl(
    sourceId: String,
    bookUrl: String,
    tocUrl: String,
    chapters: List<Chapter>,
): Boolean = transaction { db ->
    replaceTocCacheAndBookshelfUrl(db, sourceId, bookUrl, tocUrl, chapters, expected = null)
}

internal fun Database.replaceTocCacheAndBookshelfUrlIfUnchanged(
    sourceId: String,
    bookUrl: String,
    tocUrl: String,
    chapters: List<Chapter>,
    expected: TocCacheVersion,
): Boolean = transaction { db ->
    replaceTocCacheAndBookshelfUrl(db, sourceId, bookUrl, tocUrl, chapters, expected)
}

private fun replaceTocCacheAndBookshelfUrl(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    tocUrl: String,
    chapters: List<Chapter>,
    expected: TocCacheVersion?,
): Boolean {
    val previousVersion = readTocCacheVersion(db, sourceId, bookUrl)
    if (expected != null && previousVersion != expected) return false
    val previousTocUrl = previousVersion.bookshelfTocUrl
    val previousChapters = readCurrentToc(db, sourceId, bookUrl, previousVersion)
    db.prepareStatement("delete from book_toc_cache where source_id=? and toc_url=?").use { stmt ->
        listOf(bookUrl, bookUrl.removeSuffix("/toc") + "/toc", previousTocUrl)
            .filterNotNull()
            .distinct()
            .forEach { key ->
                stmt.setString(1, sourceId)
                stmt.setString(2, key)
                stmt.executeUpdate()
            }
    }
    val now = maxOf(System.currentTimeMillis(), (previousVersion.aliasUpdatedAt ?: 0L) + 1)
    db.prepareStatement("""
        insert into book_toc_cache(source_id, toc_url, chapters_json, updated_at)
        values(?, ?, ?, ?)
        on conflict(source_id, toc_url) do update set
            chapters_json = excluded.chapters_json, updated_at = excluded.updated_at
    """.trimIndent()).use { stmt ->
        listOf(tocUrl, bookUrl).distinct().forEach { key ->
            stmt.setString(1, sourceId)
            stmt.setString(2, key)
            stmt.setString(3, Json.encodeToString(chapters))
            stmt.setLong(4, now)
            stmt.addBatch()
        }
        stmt.executeBatch()
    }
    db.prepareStatement("update book_shelf set toc_url=? where source_id=? and book_url=?").use { stmt ->
        stmt.setString(1, tocUrl)
        stmt.setString(2, sourceId)
        stmt.setString(3, bookUrl)
        stmt.executeUpdate()
    }
    remapChapterReferences(db, sourceId, bookUrl, previousChapters, chapters)
    return true
}

private fun readCurrentToc(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    version: TocCacheVersion,
): List<Chapter> = listOfNotNull(
    // 普通目录保存只写 bookUrl / 新 tocUrl 行，不更新 book_shelf.toc_url；
    // 和 readTocChapters 一样先认 bookUrl 别名，否则下一次重映射会拿旧 shelf 目录当基准。
    bookUrl,
    version.bookshelfTocUrl,
    bookUrl.removeSuffix("/toc") + "/toc",
)
    .distinct()
    .firstNotNullOfOrNull { tocUrl -> readTocCache(db, sourceId, tocUrl) }
    .orEmpty()

private fun remapChapterReference(
    previousEntries: List<TocEntry>,
    previousIndex: Int,
    previousUrl: String,
    currentEntries: List<TocEntry>,
): ChapterReferenceResolution? = ChapterReferenceResolver.resolve(
    previousUrl = previousUrl,
    previousIndex = previousIndex,
    oldChapters = previousEntries,
    newChapters = currentEntries,
    policy = ChapterReferencePolicies.TOC_PROGRESS_REMAP,
)

private fun remapChapterReferences(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    previousChapters: List<Chapter>,
    currentChapters: List<Chapter>,
) {
    if (currentChapters.isEmpty()) return
    val previousEntries = previousChapters.map { chapter -> TocEntry(chapter.title, chapter.url) }
    val currentEntries = currentChapters.map { chapter -> TocEntry(chapter.title, chapter.url) }
    db.prepareStatement(
        "select chapter_url,chapter_index from reading_progress where source_id=? and book_url=?",
    ).use { select ->
        select.setString(1, sourceId)
        select.setString(2, bookUrl)
        select.executeQuery().use { rs ->
            if (rs.next()) {
                val previousUrl = rs.getString(1)
                val previousIndex = rs.getInt(2)
                val target = remapChapterReference(
                    previousEntries,
                    previousIndex,
                    previousUrl,
                    currentEntries,
                )
                if (target != null && (target.url != previousUrl || target.index != previousIndex)) {
                    db.prepareStatement(
                        """update reading_progress
                           set chapter_url=?,chapter_index=?,position_epoch=position_epoch+1
                           where source_id=? and book_url=?""",
                    ).use { update ->
                        update.setString(1, target.url)
                        update.setInt(2, target.index)
                        update.setString(3, sourceId)
                        update.setString(4, bookUrl)
                        update.executeUpdate()
                    }
                }
            }
        }
    }
    val cached = buildList {
        db.prepareStatement(
            "select chapter_url,chapter_index from book_content_cache where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val chapterUrl = rs.getString(1)
                    val oldIndex = rs.getInt(2)
                    val target = ChapterReferenceResolver.resolve(
                        previousUrl = chapterUrl,
                        previousIndex = oldIndex,
                        oldChapters = previousEntries,
                        newChapters = currentEntries,
                        policy = ChapterReferencePolicies.TOC_CONTENT_INDEX_REMAP,
                    )
                    if (target != null && target.index != oldIndex) add(chapterUrl to target.index)
                }
            }
        }
    }
    remapBookNoteReferences(db, sourceId, bookUrl, previousEntries, currentEntries)
    remapReadingLogReferences(db, sourceId, bookUrl, previousEntries, currentEntries)
    if (cached.isEmpty()) return
    db.prepareStatement(
        "update book_content_cache set chapter_index=? where source_id=? and book_url=? and chapter_url=?",
    ).use { update ->
        for ((chapterUrl, targetIndex) in cached) {
            update.setInt(1, targetIndex)
            update.setString(2, sourceId)
            update.setString(3, bookUrl)
            update.setString(4, chapterUrl)
            update.addBatch()
        }
        update.executeBatch()
    }
}

/**
 * 目录重排后把 `book_note`（划线/书签）的章序跟着重定位，与进度、正文缓存同源：
 * - 章址仍在当前目录且唯一命中 → 只更新 `chapter_index`（不动 `stale`，避免掩盖既有标记）。
 * - 章址已被删或在目录里重复（进不了唯一映射）→ 不猜下标，`stale=1` 并清 `position_checksum`
 *   （低置信度不让阅读器「精确」跳到错段，与换源搬迁 `Bookshelf` / 备份回填 `BackupImport` 口径一致）。
 */
private fun remapBookNoteReferences(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    previousEntries: List<TocEntry>,
    currentEntries: List<TocEntry>,
) {
    // 1) URL 唯一命中：重定位 chapter_index（不标题兜底）。stale 不动，避免掩盖既有标记。
    val remap = buildList {
        db.prepareStatement(
            "select chapter_url,chapter_index from book_note where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val url = rs.getString(1)
                    val oldIndex = rs.getInt(2)
                    val target = ChapterReferenceResolver.resolve(
                        previousUrl = url,
                        previousIndex = oldIndex,
                        oldChapters = previousEntries,
                        newChapters = currentEntries,
                        policy = ChapterReferencePolicies.TOC_NOTE_REMAP,
                    )
                    if (target != null && target.index != oldIndex) add(url to target.index)
                }
            }
        }
    }
    if (remap.isNotEmpty()) {
        db.prepareStatement(
            "update book_note set chapter_index=? where source_id=? and book_url=? and chapter_url=?",
        ).use { update ->
            for ((url, target) in remap) {
                update.setInt(1, target)
                update.setString(2, sourceId)
                update.setString(3, bookUrl)
                update.setString(4, url)
                update.addBatch()
            }
            update.executeBatch()
        }
    }
    // 2) 章址已删/重复（resolver 未命中）：不猜下标，标 stale 并清校验值。
    val stale = buildList {
        db.prepareStatement(
            "select chapter_url,chapter_index from book_note where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val url = rs.getString(1)
                    val target = ChapterReferenceResolver.resolve(
                        previousUrl = url,
                        previousIndex = rs.getInt(2),
                        oldChapters = previousEntries,
                        newChapters = currentEntries,
                        policy = ChapterReferencePolicies.TOC_NOTE_REMAP,
                    )
                    if (target == null) add(url)
                }
            }
        }
    }
    if (stale.isNotEmpty()) {
        db.prepareStatement(
            "update book_note set stale=1,position_checksum=null where source_id=? and book_url=? and chapter_url=?",
        ).use { update ->
            for (url in stale) {
                update.setString(1, sourceId)
                update.setString(2, bookUrl)
                update.setString(3, url)
                update.addBatch()
            }
            update.executeBatch()
        }
    }
}

/**
 * 目录重排后把 `reading_log`（阅读统计，一天一本书一行）的章序跟着重定位：
 * - 该行章序在旧目录里能定位到章址，且章址在新目录唯一命中 → 更新 `chapter_index`。
 * - 旧目录缺失、旧下标越界、章址已删或在新目录重复 → 不猜下标，保留原值
 *   （该表没有 stale 列；它只用于统计展示「读到第 N 章」，不参与跳转或精确位置恢复）。
 */
private fun remapReadingLogReferences(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    previousEntries: List<TocEntry>,
    currentEntries: List<TocEntry>,
) {
    if (previousEntries.isEmpty()) return
    val remap = buildList {
        db.prepareStatement(
            "select day,chapter_index from reading_log where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val day = rs.getString(1)
                    val oldIndex = rs.getInt(2)
                    val chapterUrl = previousEntries.getOrNull(oldIndex)?.url?.takeIf { it.isNotBlank() } ?: continue
                    val target = ChapterReferenceResolver.resolve(
                        previousUrl = chapterUrl,
                        previousIndex = oldIndex,
                        oldChapters = previousEntries,
                        newChapters = currentEntries,
                        policy = ChapterReferencePolicies.TOC_READING_LOG_REMAP,
                    ) ?: continue
                    if (target.index != oldIndex) add(day to target.index)
                }
            }
        }
    }
    if (remap.isEmpty()) return
    db.prepareStatement(
        "update reading_log set chapter_index=? where day=? and source_id=? and book_url=?",
    ).use { update ->
        for ((day, targetIndex) in remap) {
            update.setInt(1, targetIndex)
            update.setString(2, day)
            update.setString(3, sourceId)
            update.setString(4, bookUrl)
            update.addBatch()
        }
        update.executeBatch()
    }
}
