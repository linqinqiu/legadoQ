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
 * `Database` 的目录缓存、本地书入库、正文缓存与缓存任务状态面（0.8.2 结构重排从 `Database.kt` 逐字拆出）。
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

/** 章号从目录里查（正文缓存表按 URL 存正文，章号的权威在目录）。查不到返回 0。 */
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

private data class ChapterReference(val url: String, val index: Int)

private fun readCurrentToc(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    version: TocCacheVersion,
): List<Chapter> = listOfNotNull(
    version.bookshelfTocUrl,
    bookUrl,
    bookUrl.removeSuffix("/toc") + "/toc",
)
    .distinct()
    .firstNotNullOfOrNull { tocUrl -> readTocCache(db, sourceId, tocUrl) }
    .orEmpty()

private fun uniqueIndexByUrl(chapters: List<Chapter>): Map<String, Int> =
    chapters.mapIndexedNotNull { index, chapter ->
        chapter.url.takeIf { it.isNotBlank() }?.let { url -> url to index }
    }.groupBy(
        keySelector = { it.first },
        valueTransform = { it.second },
    ).mapNotNull { (url, indexes) ->
        indexes.singleOrNull()?.let { index -> url to index }
    }.toMap()

private fun remapChapterReference(
    previousChapters: List<Chapter>,
    previousIndex: Int,
    previousUrl: String,
    currentChapters: List<Chapter>,
    currentIndexByUrl: Map<String, Int>,
): ChapterReference? {
    currentIndexByUrl[previousUrl]?.let { index ->
        return currentChapters[index].let { chapter -> ChapterReference(chapter.url, index) }
    }
    val oldIndex = when {
        previousChapters.getOrNull(previousIndex)?.url == previousUrl -> previousIndex
        else -> previousChapters.indices.singleOrNull { index -> previousChapters[index].url == previousUrl }
    } ?: return null
    val currentIndex = ChapterMatcher.matchOne(
        previousChapters.map { chapter -> TocEntry(chapter.title, chapter.url) },
        oldIndex,
        currentChapters.map { chapter -> TocEntry(chapter.title, chapter.url) },
    ).takeIf { match -> match.trustworthy }?.index ?: return null
    val chapter = currentChapters.getOrNull(currentIndex) ?: return null
    return chapter.url.takeIf { it.isNotBlank() }?.let { url -> ChapterReference(url, currentIndex) }
}

private fun remapChapterReferences(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    previousChapters: List<Chapter>,
    currentChapters: List<Chapter>,
) {
    if (currentChapters.isEmpty()) return
    val currentIndexByUrl = uniqueIndexByUrl(currentChapters)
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
                    previousChapters,
                    previousIndex,
                    previousUrl,
                    currentChapters,
                    currentIndexByUrl,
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
                    val targetIndex = currentIndexByUrl[chapterUrl]
                    if (targetIndex != null && targetIndex != rs.getInt(2)) add(chapterUrl to targetIndex)
                }
            }
        }
    }
    remapBookNoteReferences(db, sourceId, bookUrl, currentIndexByUrl)
    remapReadingLogReferences(db, sourceId, bookUrl, previousChapters, currentIndexByUrl)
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
 *   （低置信度不让阅读器「精确」跳到错段，与换源搬迁 `ShelfDao` / 备份回填 `ImportDao` 口径一致）。
 */
private fun remapBookNoteReferences(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    currentIndexByUrl: Map<String, Int>,
) {
    // 1) 唯一命中：重定位 chapter_index。stale 不动，避免掩盖既有标记。
    val remap = buildList {
        db.prepareStatement(
            "select chapter_url,chapter_index from book_note where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val url = rs.getString(1)
                    val target = currentIndexByUrl[url]
                    if (target != null && target != rs.getInt(2)) add(url to target)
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
    // 2) 章址已删/重复（不在唯一映射里）：不猜下标，标 stale 并清校验值。
    val stale = buildList {
        db.prepareStatement(
            "select chapter_url from book_note where source_id=? and book_url=?",
        ).use { select ->
            select.setString(1, sourceId)
            select.setString(2, bookUrl)
            select.executeQuery().use { rs ->
                while (rs.next()) {
                    val url = rs.getString(1)
                    if (currentIndexByUrl[url] == null) add(url)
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
    previousChapters: List<Chapter>,
    currentIndexByUrl: Map<String, Int>,
) {
    if (previousChapters.isEmpty()) return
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
                    val chapterUrl = previousChapters.getOrNull(oldIndex)?.url?.takeIf { it.isNotBlank() } ?: continue
                    val targetIndex = currentIndexByUrl[chapterUrl] ?: continue
                    if (targetIndex != oldIndex) add(day to targetIndex)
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

fun Database.importLocalBook(
    bookId: String,
    parsed: ParsedBook,
    coverKey: String?,
    groupId: Long = 0,
): BookshelfItem = write { db ->
    try {
        val sourceId = LocalBookParser.LOC_BOOK_SOURCE_ID
        val bookUrl = "local://$bookId"
        val tocUrl = "local://$bookId/toc"
        val now = System.currentTimeMillis()

        // 1. Insert/update book_shelf
        db.prepareStatement("""
            insert into book_shelf(source_id, book_url, name, author, toc_url, cover_url, cover_key, last_read_at, completed, alternate_sources, group_id, toc_rule)
            values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            on conflict(source_id, book_url) do update set
                name = excluded.name, author = excluded.author, toc_url = excluded.toc_url,
                cover_key = coalesce(excluded.cover_key, book_shelf.cover_key),
                last_read_at = excluded.last_read_at, group_id = excluded.group_id,
                toc_rule = coalesce(excluded.toc_rule, book_shelf.toc_rule)
        """.trimIndent()).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, bookUrl)
            stmt.setString(3, parsed.title)
            stmt.setString(4, parsed.author)
            stmt.setString(5, tocUrl)
            stmt.setString(6, null)
            stmt.setString(7, coverKey)
            stmt.setLong(8, now)
            stmt.setInt(9, 0)
            stmt.setString(10, "[]")
            stmt.setLong(11, groupId)
            // 存"这次实际生效的规则"，不是"用户当时选的那条"
            stmt.setString(12, parsed.tocRuleUsed)
            stmt.executeUpdate()
        }
        // 本地书走固定 sourceId + local:// url，同样登记统一身份；幂等，重导入不堆作品。
        ContentIdentityMigration.ensureIdentity(db, sourceId, bookUrl, parsed.title, parsed.author)

        // 2. Insert cover into cover_cache if present
        if (coverKey != null && parsed.coverContentType != null) {
            db.prepareStatement("insert into cover_cache(cache_key, content_type) values(?, ?) on conflict(cache_key) do update set content_type=excluded.content_type").use {
                it.setString(1, coverKey)
                it.setString(2, parsed.coverContentType)
                it.executeUpdate()
            }
        }

        // 3. Insert TOC cache
        val chapters = parsed.chapters.mapIndexed { idx, ch ->
            Chapter(
                index = idx,
                title = ch.title,
                url = "local://$bookId/chapter_${idx + 1}"
            )
        }
        db.prepareStatement("""
            insert into book_toc_cache(source_id, toc_url, chapters_json, updated_at)
            values(?, ?, ?, ?)
            on conflict(source_id, toc_url) do update set
                chapters_json = excluded.chapters_json, updated_at = excluded.updated_at
        """.trimIndent()).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, tocUrl)
            stmt.setString(3, Json.encodeToString(chapters))
            stmt.setLong(4, now)
            stmt.executeUpdate()
        }
        db.prepareStatement("""
            insert into book_toc_cache(source_id, toc_url, chapters_json, updated_at)
            values(?, ?, ?, ?)
            on conflict(source_id, toc_url) do update set
                chapters_json = excluded.chapters_json, updated_at = excluded.updated_at
        """.trimIndent()).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, bookUrl)
            stmt.setString(3, Json.encodeToString(chapters))
            stmt.setLong(4, now)
            stmt.executeUpdate()
        }

        // 4. Batch insert chapters into book_content_cache
        db.prepareStatement("delete from book_content_cache where source_id = ? and book_url = ?").use {
            it.setString(1, sourceId)
            it.setString(2, bookUrl)
            it.executeUpdate()
        }
        db.prepareStatement("""
            insert into book_content_cache(source_id, book_url, chapter_url, chapter_index, title, content, cached_at)
            values(?, ?, ?, ?, ?, ?, ?)
        """.trimIndent()).use { stmt ->
            chapters.forEachIndexed { idx, ch ->
                val contentText = parsed.chapters.getOrNull(idx)?.content ?: ""
                stmt.setString(1, sourceId)
                stmt.setString(2, bookUrl)
                stmt.setString(3, ch.url)
                stmt.setInt(4, ch.index)
                stmt.setString(5, ch.title)
                stmt.setString(6, contentText)
                stmt.setLong(7, now)
                stmt.addBatch()
            }
            stmt.executeBatch()
        }

        // 5. Update book_cache_status to ready
        db.prepareStatement("""
            insert into book_cache_status(source_id, book_url, total_chapters, cached_chapters, state, last_error, updated_at)
            values(?, ?, ?, ?, 'ready', null, ?)
            on conflict(source_id, book_url) do update set
                total_chapters = excluded.total_chapters, cached_chapters = excluded.cached_chapters,
                state = 'ready', last_error = null, updated_at = excluded.updated_at
        """.trimIndent()).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, bookUrl)
            stmt.setInt(3, chapters.size)
            stmt.setInt(4, chapters.size)
            stmt.setLong(5, now)
            stmt.executeUpdate()
        }

        getBookshelf(db, sourceId, bookUrl)!!
    } catch (e: Throwable) {
        throw e
    } finally {
    }
}

/**
 * 目录取不到时的兜底：把已经缓存过正文的章节当成目录返回，让离线阅读还能继续。
 *
 * 同一本书的缓存行 `book_url` 就是书架上的书页地址，所以优先按 `book_url` 精确命中。
 * `chapter_url like` 只服务历史行（书页地址被改写、或旧版本没有落 `book_url`），因此：
 * - LIKE 里的 `%`/`_` 必须转义，否则 `book_1` 里的 `_` 会被当成通配符；
 * - 命中后还要在 Kotlin 侧核对 URL 边界，否则 `.../book/1` 会把 `.../book/12` 的缓存串进来；
 * - 同一地址只保留第一条，避免历史行导致同一章在兜底目录里出现两次。
 */
fun Database.getCachedChaptersFallback(sourceId: String, bookUrl: String): List<Chapter> = connect { db ->
    db.prepareStatement("""
        select book_url, chapter_url, title from book_content_cache
        where source_id = ? and (book_url = ? or chapter_url like ? escape '\')
        order by rowid asc
    """.trimIndent()).use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.setString(3, "%${bookUrl.escapeLikePattern()}%")
        stmt.executeQuery().use { rs ->
            buildList {
                val seen = HashSet<String>()
                var index = 0
                while (rs.next()) {
                    val rowBookUrl = rs.getString(1)
                    val url = rs.getString(2) ?: continue
                    // 历史行靠 LIKE 命中，得再确认这个地址确实落在本书的 URL 边界内。
                    if (rowBookUrl != bookUrl && !urlBelongsTo(url, bookUrl)) continue
                    if (!seen.add(url)) continue
                    val title = rs.getString(3)?.ifBlank { null } ?: "第 ${index + 1} 章"
                    add(Chapter(index++, title, url))
                }
            }
        }
    }
}

/** 把字符串里的 LIKE 元字符转义，配合 SQL 里的 `escape '\'` 使用。 */
private fun String.escapeLikePattern(): String =
    replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

/** `chapterUrl` 是否落在 `bookUrl` 的 URL 边界上（`/book/1` 不能匹配 `/book/12`）。 */
internal fun urlBelongsTo(chapterUrl: String, bookUrl: String): Boolean =
    chapterUrl == bookUrl ||
        chapterUrl.startsWith("$bookUrl/") ||
        chapterUrl.startsWith("$bookUrl?") ||
        chapterUrl.startsWith("$bookUrl#")

/**
 * 已缓存、但不在当前目录里的章节（「书源改版后目录变短」留下的历史正文）。
 *
 * 判定只用本地数据（`book_content_cache` vs 目录缓存）：[toc] 为空/缺失时返回空列表 ——
 * 没有目录就无从判断，宁可不报，也不能把「这次没取到目录」当成「正文成了孤儿」。
 * 同址多章的源按 URL 判定：地址还在目录里就算在用，哪怕章序号不同。
 */
fun Database.orphanCachedChapters(sourceId: String, bookUrl: String, toc: List<Chapter>?): List<CachedChapterOrphan> {
    if (toc.isNullOrEmpty()) return emptyList()
    val live = toc.mapTo(HashSet(toc.size)) { it.url }
    return connect { db ->
        db.prepareStatement(
            "select chapter_url, title, chapter_index, length(content) from book_content_cache " +
                "where source_id = ? and book_url = ? order by rowid asc",
        ).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, bookUrl)
            stmt.executeQuery().use { rs ->
                buildList {
                    var fallbackIndex = 0
                    while (rs.next()) {
                        val url = rs.getString(1) ?: continue
                        if (url in live) continue
                        val title = rs.getString(2)?.ifBlank { null } ?: "第 ${fallbackIndex + 1} 章"
                        add(CachedChapterOrphan(url, title, rs.getInt(3), rs.getInt(4)))
                        fallbackIndex++
                    }
                }
            }
        }
    }
}

/**
 * 目录之外的缓存章正文，按写入顺序列出，最多 [limit] 条。
 *
 * 给「清理缓存前先导出」用：只读，不删缓存、不改目录。目录缺失/为空时返回空 —— 与
 * [orphanCachedChapters] 同一口径：不把「这次没拿到目录」当成死章。
 */
fun Database.orphanCachedChapterTexts(
    sourceId: String,
    bookUrl: String,
    toc: List<Chapter>?,
    limit: Int,
): Pair<List<CachedChapterText>, Boolean> {
    if (toc.isNullOrEmpty() || limit <= 0) return emptyList<CachedChapterText>() to false
    val live = toc.mapTo(HashSet(toc.size)) { it.url }
    var truncated = false
    val texts = connect { db ->
        db.prepareStatement(
            "select chapter_url, title, chapter_index, content from book_content_cache " +
                "where source_id = ? and book_url = ? order by rowid asc",
        ).use { stmt ->
            stmt.setString(1, sourceId)
            stmt.setString(2, bookUrl)
            stmt.executeQuery().use { rs ->
                buildList {
                    var fallbackIndex = 0
                    while (rs.next()) {
                        val url = rs.getString(1) ?: continue
                        if (url in live) continue
                        if (size >= limit) {
                            truncated = true
                            break
                        }
                        val title = rs.getString(2)?.ifBlank { null } ?: "第 ${fallbackIndex + 1} 章"
                        add(CachedChapterText(url, title, rs.getInt(3), rs.getString(4).orEmpty()))
                        fallbackIndex++
                    }
                }
            }
        }
    }
    return texts to truncated
}

fun Database.cachedContent(sourceId: String, bookUrl: String, chapterUrl: String): ChapterContent? = connect { db ->
    db.prepareStatement("select title,content from book_content_cache where source_id=? and book_url=? and chapter_url=?").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.setString(3, chapterUrl); it.executeQuery().use { rs -> if (rs.next()) ChapterContent(rs.getString(1), rs.getString(2)) else null }
    }
}

/**
 * 缓存行连同「重算原料」：`rawContent` 是净化**之前**的原文，`contentVersion` 是写入时的净化管线版本。
 *
 * 旧库（补列之前）两者都是 null：没有原文就无法本地重算，读取端按原样返回；
 * 下一次回源写入时自然带上，之后改规则只重算、不再联网。
 */
data class CachedChapterMeta(
    val title: String? = null,
    val content: String,
    val rawContent: String? = null,
    val contentVersion: String? = null,
) {
    /** 阅读器只认 title+content；原文与版本是服务端自己用的。 */
    fun toChapterContent(): ChapterContent = ChapterContent(title, content)
}

/** 同 [cachedContent]，额外带出原文与净化版本（见 [CachedChapterMeta]）。 */
fun Database.cachedChapterMeta(sourceId: String, bookUrl: String, chapterUrl: String): CachedChapterMeta? = connect { db ->
    db.prepareStatement("select title,content,raw_content,content_version from book_content_cache where source_id=? and book_url=? and chapter_url=?").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.setString(3, chapterUrl)
        it.executeQuery().use { rs ->
            if (rs.next()) CachedChapterMeta(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)) else null
        }
    }
}

/**
 * AI 闭环（阅读器 AI 闭环 feature）：读某一章某一种类的 AI 覆盖正文（净化/润色）。
 * 没有就回 null，调用方照常回原始缓存正文。
 */
fun Database.getContentProcess(sourceId: String, bookUrl: String, chapterUrl: String, kind: String): ContentProcess? = connect { db -> db.prepareStatement(
    "select source_id, book_url, chapter_url, kind, original, processed, updated_at from book_content_process where source_id=? and book_url=? and chapter_url=? and kind=?",
).use { st ->
    st.setString(1, sourceId); st.setString(2, bookUrl); st.setString(3, chapterUrl); st.setString(4, kind)
    st.executeQuery().use { rs -> if (rs.next()) ContentProcess(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getString(6), rs.getLong(7)) else null }
} }

/** 落一份 AI 覆盖正文（同一 source/book/chapter/kind 覆盖写）。 */
fun Database.saveContentProcess(req: ContentProcessRequest): ContentProcess = write { db ->
    val now = System.currentTimeMillis()
    db.prepareStatement(
        """insert into book_content_process(source_id, book_url, chapter_url, kind, original, processed, updated_at)
           values(?, ?, ?, ?, ?, ?, ?)
           on conflict(source_id, book_url, chapter_url, kind) do update set
             original = excluded.original, processed = excluded.processed, updated_at = excluded.updated_at""",
    ).use { st ->
        st.setString(1, req.sourceId); st.setString(2, req.bookUrl); st.setString(3, req.chapterUrl); st.setString(4, req.kind)
        st.setString(5, req.original); st.setString(6, req.processed); st.setLong(7, now)
        st.executeUpdate()
    }
    ContentProcess(req.sourceId, req.bookUrl, req.chapterUrl, req.kind, req.original, req.processed, now)
}

/** 撤掉某一章某一种类的 AI 覆盖（恢复原始正文）。 */
fun Database.deleteContentProcess(sourceId: String, bookUrl: String, chapterUrl: String, kind: String): Boolean = write { db ->
    db.prepareStatement("delete from book_content_process where source_id=? and book_url=? and chapter_url=? and kind=?").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.setString(3, chapterUrl); it.setString(4, kind)
        it.executeUpdate() > 0
    }
}

fun Database.cachedChapterUrls(sourceId: String, bookUrl: String): Set<String> = connect { db ->
    db.prepareStatement("select chapter_url from book_content_cache where source_id = ? and book_url = ?").use { statement ->
        statement.setString(1, sourceId)
        statement.setString(2, bookUrl)
        statement.executeQuery().use { rs ->
            buildSet {
                while (rs.next()) add(rs.getString(1))
            }
        }
    }
}

/**
 * 已缓存章节的「地址 → 字数」。字数用 `length(content)` 现算：
 * SQLite 对 TEXT 的 `length()` 返回**字符数**而非字节数，中文一章 2000 字就报 2000，
 * 与阅读器里看到的排版字数一致，不必另存一列去维护双写一致性。
 *
 * 只包含正文**已落库**的章节 —— 这正是用户要的「当获取到内容的时候」才显示字数：
 * 没取到内容就没有字数可说，界面上那一格留空（而不是显示 0 骗人）。
 */
fun Database.cachedChapterWordCounts(sourceId: String, bookUrl: String): List<Pair<String, Int>> = connect { db ->
    db.prepareStatement("select chapter_url, length(content) from book_content_cache where source_id = ? and book_url = ? order by rowid asc").use { statement ->
        statement.setString(1, sourceId)
        statement.setString(2, bookUrl)
        statement.executeQuery().use { rs ->
            buildList {
                while (rs.next()) add(rs.getString(1) to rs.getInt(2))
            }
        }
    }
}

fun Database.clearBookCacheContent(sourceId: String, bookUrl: String): Int = write { db ->
    val deleted = db.prepareStatement("delete from book_content_cache where source_id = ? and book_url = ?").use { statement ->
        statement.setString(1, sourceId)
        statement.setString(2, bookUrl)
        statement.executeUpdate()
    }
    db.prepareStatement("update book_cache_status set cached_chapters = 0, state = 'idle', last_error = null, updated_at = ? where source_id = ? and book_url = ?").use { statement ->
        statement.setLong(1, System.currentTimeMillis())
        statement.setString(2, sourceId)
        statement.setString(3, bookUrl)
        statement.executeUpdate()
    }
    deleted
}

fun Database.updateBookCacheProgress(sourceId: String, bookUrl: String, cachedCount: Int) = write { db ->
    db.prepareStatement("update book_cache_status set cached_chapters = ?, updated_at = ? where source_id = ? and book_url = ?").use { statement ->
        statement.setInt(1, cachedCount)
        statement.setLong(2, System.currentTimeMillis())
        statement.setString(3, sourceId)
        statement.setString(4, bookUrl)
        statement.executeUpdate()
    }
}

/**
 * 覆盖写一章的正文缓存，顺带落「重算原料」：[raw] 是净化前原文，[version] 是净化管线版本。
 *
 * 两者**覆盖写**（不是 coalesce 保留旧值）：原文必须与这次的 content 对应，旧原文留着会和新的
 * processed 正文错配，重算时反而把正文改错。媒体章节没有可重算的文本，调用方传 null。
 */
fun Database.cacheBookContent(
    sourceId: String,
    bookUrl: String,
    chapterUrl: String,
    content: ChapterContent,
    chapterIndex: Int? = null,
    raw: String? = null,
    version: String? = null,
): Unit = write { db ->
    // 章号缺省从目录里查：单章读正文这条路径手里只有 URL，目录是唯一的权威。
    val index = chapterIndex ?: tocChapterIndex(db, sourceId, bookUrl, chapterUrl)
    db.prepareStatement("""
        insert into book_content_cache(source_id, book_url, chapter_url, chapter_index, title, content, raw_content, content_version, cached_at)
        values(?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict(source_id, book_url, chapter_url) do update set
            chapter_index = excluded.chapter_index,
            title = excluded.title, content = excluded.content,
            raw_content = excluded.raw_content, content_version = excluded.content_version,
            cached_at = excluded.cached_at
    """.trimIndent()).use { statement ->
        statement.setString(1, sourceId)
        statement.setString(2, bookUrl)
        statement.setString(3, chapterUrl)
        statement.setInt(4, index)
        statement.setString(5, content.title)
        statement.setString(6, content.content)
        statement.setString(7, raw)
        statement.setString(8, version)
        statement.setLong(9, System.currentTimeMillis())
        statement.executeUpdate()
    }
}

/*
 * 已缓存章数按**这本书当前的目录**封顶。
 *
 * `book_content_cache` 里留的是历史上缓存过的所有章节地址：书源改版后目录变短、
 * 或者同一本书在旧目录下缓存过一轮，行数就会比 `total_chapters` 还多。
 * 实测出现过「916 / 458」这种读数 —— 进度条算到 200%，用户没法判断到底缓存完没有。
 * 目录只有 458 章、其中 458 章都已缓存，就该显示 458 / 458。
 */
private fun clampedCachedCount(cachedCount: Int, total: Int): Int =
    if (total > 0) minOf(cachedCount, total) else cachedCount

fun Database.beginBookCache(sourceId: String, bookUrl: String, total: Int) = write { db -> db.prepareStatement("insert into book_cache_status(source_id,book_url,total_chapters,cached_chapters,state,last_error,updated_at) values(?,?,?,?,?,?,?) on conflict(source_id,book_url) do update set total_chapters=excluded.total_chapters,cached_chapters=excluded.cached_chapters,state=excluded.state,last_error=null,updated_at=excluded.updated_at").use {
    val count = db.prepareStatement("select count(*) from book_content_cache where source_id=? and book_url=?").use { query -> query.setString(1, sourceId); query.setString(2, bookUrl); query.executeQuery().use { rs -> rs.next(); rs.getInt(1) } }
    it.setString(1, sourceId); it.setString(2, bookUrl); it.setInt(3, total); it.setInt(4, clampedCachedCount(count, total)); it.setString(5, "caching"); it.setString(6, null); it.setLong(7, System.currentTimeMillis()); it.executeUpdate()
} }

fun Database.finishBookCache(sourceId: String, bookUrl: String, error: String? = null) = write { db ->
    val state = if (error == null) "ready" else "failed"
    val cachedCount = db.prepareStatement("select count(*) from book_content_cache where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeQuery().use { rs -> rs.next(); rs.getInt(1) } }
    val existingTotal = db.prepareStatement("select total_chapters from book_cache_status where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 } }
    val total = if (existingTotal > 0) existingTotal else cachedCount
    db.prepareStatement("insert into book_cache_status(source_id,book_url,total_chapters,cached_chapters,state,last_error,updated_at) values(?,?,?,?,?,?,?) on conflict(source_id,book_url) do update set total_chapters=excluded.total_chapters,cached_chapters=excluded.cached_chapters,state=excluded.state,last_error=excluded.last_error,updated_at=excluded.updated_at").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.setInt(3, total); it.setInt(4, clampedCachedCount(cachedCount, total)); it.setString(5, state); it.setString(6, error?.take(500)); it.setLong(7, System.currentTimeMillis()); it.executeUpdate()
    }
}

fun Database.cacheRequests(): List<CachedBookRequest> = connect { db -> db.prepareStatement("select source_id,book_url,toc_url from book_shelf").use { query -> query.executeQuery().use { rs -> buildList { while (rs.next()) add(CachedBookRequest(rs.getString(1), rs.getString(2), rs.getString(3))) } } } }

/**
 * 一次淘汰扫描的结果：`candidates` 是按规则**本可以删**的条数，`deleted` 是实际删除的条数。
 *
 * dry-run 时两者不等（`deleted = 0`）——这正是「先看数字再决定」的依据。
 */
data class ContentCacheEviction(val candidates: Int, val deleted: Int)

/**
 * 正文缓存淘汰：把「离当前阅读位置最远」的旧章删到 [maxChapters] 以内。
 *
 * 为什么需要它：`book_content_cache` 只增不减，没有 TTL（见 R1-05 的结论）。
 * 一本 5000 章的书会留下 5000 行正文；书源换 URL 之后旧行还可能再也命中不到，
 * 只是占着库。`book_cache_status.cached_chapters` 是 UI 的进度来源，淘汰后必须同源更新，
 * 否则进度条会显示一个库里已不存在的数字。
 *
 * 保护规则（四条同时成立）：
 * 1. [keepChapterIndex] 前后各 [keepWindow] 章永不淘汰 —— 那是「正在读的附近」；
 * 1b. 有笔记/划线的章永不淘汰 —— 读者回到那章是要看自己写下的内容的；
 * 2. 只按 `cached_at` 从旧到新删，且最多删到 `count - maxChapters` 条；
 * 3. [dryRun] 为真时只统计、不落 DELETE，也不动 `cached_chapters`。
 *
 * @param maxChapters 这本书保留的正文行数上限；<= 0 表示不设上限，直接返回。
 */
fun Database.evictBookContentCache(
    sourceId: String,
    bookUrl: String,
    keepChapterIndex: Int,
    keepWindow: Int = 5,
    maxChapters: Int = 2000,
    dryRun: Boolean = true,
): ContentCacheEviction = write { db ->
    if (maxChapters <= 0) return@write ContentCacheEviction(0, 0)
    val total = countContentRows(db, sourceId, bookUrl)
    val excess = total - maxChapters
    if (excess <= 0) return@write ContentCacheEviction(0, 0)
    // 窗口边界与 `ChapterIndexPolicy` 同源：进度夹取与淘汰窗口各算一套时，
    // 会出现「进度在第 900 章、缓存却认为第 899 章在窗口外」的错位。
    val window = ChapterIndexPolicy.keepWindow(keepChapterIndex, keepWindow)
    val low = window.first
    val high = window.last
    // 候选 = 窗口外、按 cached_at 最旧的那一批，最多 excess 条。
    val candidateSql = """
        select count(*) from (
            select rowid from book_content_cache
            where source_id=? and book_url=? and (chapter_index < ? or chapter_index > ?)
              and chapter_index not in (
                select chapter_index from book_note where source_id=? and book_url=?
              )
            order by cached_at asc limit ?
        )
    """.trimIndent()
    fun countCandidates(): Int = db.prepareStatement(candidateSql).use { query ->
        query.setString(1, sourceId); query.setString(2, bookUrl)
        query.setInt(3, low); query.setInt(4, high)
        query.setString(5, sourceId); query.setString(6, bookUrl); query.setInt(7, excess)
        query.executeQuery().use { rs -> rs.next(); rs.getInt(1) }
    }
    val candidates = countCandidates()
    if (dryRun || candidates == 0) return@write ContentCacheEviction(candidates, 0)
    val deleted = db.prepareStatement(
        """
        delete from book_content_cache where rowid in (
            select rowid from book_content_cache
            where source_id=? and book_url=? and (chapter_index < ? or chapter_index > ?)
              and chapter_index not in (
                select chapter_index from book_note where source_id=? and book_url=?
              )
            order by cached_at asc limit ?
        )
        """.trimIndent(),
    ).use { statement ->
        statement.setString(1, sourceId); statement.setString(2, bookUrl)
        statement.setInt(3, low); statement.setInt(4, high)
        statement.setString(5, sourceId); statement.setString(6, bookUrl); statement.setInt(7, excess)
        statement.executeUpdate()
    }
    // 进度与库同源：删完重数，别让 UI 显示库里已不存在的数字。
    val remaining = countContentRows(db, sourceId, bookUrl)
    db.prepareStatement("update book_cache_status set cached_chapters=?, updated_at=? where source_id=? and book_url=?").use { statement ->
        statement.setInt(1, remaining)
        statement.setLong(2, System.currentTimeMillis())
        statement.setString(3, sourceId); statement.setString(4, bookUrl)
        statement.executeUpdate()
    }
    ContentCacheEviction(candidates, deleted)
}

private fun countContentRows(db: java.sql.Connection, sourceId: String, bookUrl: String): Int =
    db.prepareStatement("select count(*) from book_content_cache where source_id=? and book_url=?").use { query ->
        query.setString(1, sourceId); query.setString(2, bookUrl)
        query.executeQuery().use { rs -> rs.next(); rs.getInt(1) }
    }

/** 这本书当前真正缓存的正文行数（诊断/判据用；与 `cached_chapters` 应恒等）。 */
fun Database.cachedChapterCount(sourceId: String, bookUrl: String): Int =
    connect { db -> countContentRows(db, sourceId, bookUrl) }

/** `book_cache_status.cached_chapters` 的当前值；无行时返回 0。 */
fun Database.cachedChaptersStatus(sourceId: String, bookUrl: String): Int = connect { db ->
    db.prepareStatement("select cached_chapters from book_cache_status where source_id=? and book_url=?").use { query ->
        query.setString(1, sourceId); query.setString(2, bookUrl)
        query.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 }
    }
}
