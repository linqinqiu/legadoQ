package io.legado.data

import io.legado.cache.CachedCover
import io.legado.model.BackupShelfEntry
import io.legado.model.BookGroup
import io.legado.model.BookIdentifier
import io.legado.model.BookshelfInfoUpdateRequest
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import io.legado.model.SearchResult
import io.legado.model.SourceSwitchArchiveRef
import io.legado.model.SourceSwitchMapping
import io.legado.model.SourceSwitchNotes
import io.legado.model.SwitchImpact
import io.legado.model.SwitchTocHint
import java.sql.Connection
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * `Database` 的书架读写、分组归属、排序、换源、批量与封面元数据面（0.8.2 结构重排从 `Database.kt` 逐字拆出）。
 * 写成同包扩展函数：调用点 `database.foo()` 与成员写法逐字一致；连接、`connect`/`write`（internal）、
 * 建表与迁移留在 `Database.kt`。跨包调用这些面需 `import io.legado.data.<方法>`（顶层扩展不是成员）。
 */
/** 书架列表与单本查询共用同一份 SELECT：两处各写一遍迟早会漂移成不同字段。 */
internal const val BOOKSHELF_SELECT = "select s.source_id,s.book_url,s.name,s.author,s.toc_url,s.cover_key,p.chapter_index,p.scroll_position,s.last_read_at,coalesce(c.cached_chapters,0),coalesce(c.total_chapters,0),coalesce(c.state,'idle'),c.last_error,s.completed,s.alternate_sources,s.group_id,(select max(t.updated_at) from book_toc_cache t where t.source_id=s.source_id and (t.toc_url=s.toc_url or t.toc_url=s.book_url)),s.toc_rule,coalesce(json_extract(src.payload,'\$.bookSourceType'),0),(select ci.work_id from source_entry se join content_item ci on ci.content_id=se.content_id where se.source_id=s.source_id and se.book_url=s.book_url) from book_shelf s left join reading_progress p on p.source_id=s.source_id and p.book_url=s.book_url left join book_cache_status c on c.source_id=s.source_id and c.book_url=s.book_url left join source src on src.id=s.source_id"

fun Database.saveBookshelf(request: BookshelfWriteRequest, cover: CachedCover?): BookshelfItem = write { db ->
    val now = System.currentTimeMillis()
    try {
        // v7 起 book_url 是全局身份；同一本书从另一个书源加进来时走既有换源链路，
        // 而不是靠复合主键插入第二行。换源会归档、迁移进度/笔记并清理旧源缓存。
        val existingSource = db.prepareStatement("select source_id from book_shelf where book_url=?").use {
            it.setString(1, request.bookUrl)
            it.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null }
        }
        if (existingSource != null && existingSource != request.sourceId) {
            return@write switchBookshelf(existingSource, request.bookUrl, request, cover).item
        }
        // 用户主动加回一本删过的书 = 比旧备份更新的意图：清墓碑，别让下一次导入继续跳过它。
        clearShelfTombstone(db, request.sourceId, request.bookUrl)
        cover?.let { value -> db.prepareStatement("insert into cover_cache(cache_key,content_type) values(?,?) on conflict(cache_key) do update set content_type=excluded.content_type").use { it.setString(1, value.key); it.setString(2, value.contentType); it.executeUpdate() } }
        val altJson = request.alternateSources?.let { Json.encodeToString(it) }
        db.prepareStatement("""insert into book_shelf(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at,alternate_sources) values(?,?,?,?,?,?,?,?,?)
            on conflict(book_url) do update set source_id=excluded.source_id,name=excluded.name,author=excluded.author,toc_url=excluded.toc_url,cover_url=excluded.cover_url,cover_key=coalesce(excluded.cover_key,book_shelf.cover_key),last_read_at=excluded.last_read_at,alternate_sources=coalesce(excluded.alternate_sources,book_shelf.alternate_sources)""").use {
            it.setString(1, request.sourceId); it.setString(2, request.bookUrl); it.setString(3, request.name); it.setString(4, request.author.orEmpty()); it.setString(5, request.tocUrl); it.setString(6, request.coverUrl); it.setString(7, cover?.key); it.setLong(8, now); it.setString(9, altJson); it.executeUpdate()
        }
        // 统一身份随手登记：新加/重加的书才有 work_id，身份表不再是只回填一次的死数据。
        // 幂等且在同一事务里，重复 upsert 不会堆出第二个作品。
        ContentIdentityMigration.ensureIdentity(db, request.sourceId, request.bookUrl, request.name, request.author)
        getBookshelf(db, request.sourceId, request.bookUrl)!!
    } catch (error: Throwable) { throw error } finally {  }
}

data class SaveBookshelfIfAbsentResult(
    val item: BookshelfItem,
    val inserted: Boolean,
)

/**
 * 只在复合主键不存在时插入；并发写入由 SQLite 唯一约束裁决，已有条目保持原样。
 * 供链接导入这类“抓到详情后再落库”的路径使用，不能替换普通加书接口的覆盖更新语义。
 */
fun Database.saveBookshelfIfAbsent(request: BookshelfWriteRequest, cover: CachedCover?): SaveBookshelfIfAbsentResult = transaction { db ->
    val now = System.currentTimeMillis()
    val altJson = request.alternateSources?.let { Json.encodeToString(it) }
    val existingSource = db.prepareStatement("select source_id from book_shelf where book_url=?").use {
        it.setString(1, request.bookUrl)
        it.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null }
    }
    if (existingSource != null) {
        return@transaction SaveBookshelfIfAbsentResult(getBookshelf(db, existingSource, request.bookUrl)!!, false)
    }
    val inserted = db.prepareStatement("""insert into book_shelf(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at,alternate_sources) values(?,?,?,?,?,?,?,?,?)
        on conflict(book_url) do nothing""").use {
        it.setString(1, request.sourceId); it.setString(2, request.bookUrl); it.setString(3, request.name); it.setString(4, request.author.orEmpty()); it.setString(5, request.tocUrl); it.setString(6, request.coverUrl); it.setString(7, cover?.key); it.setLong(8, now); it.setString(9, altJson); it.executeUpdate() == 1
    }
    if (!inserted) {
        return@transaction SaveBookshelfIfAbsentResult(getBookshelf(db, request.sourceId, request.bookUrl)!!, false)
    }

    clearShelfTombstone(db, request.sourceId, request.bookUrl)
    cover?.let { value ->
        db.prepareStatement("insert into cover_cache(cache_key,content_type) values(?,?) on conflict(cache_key) do update set content_type=excluded.content_type").use {
            it.setString(1, value.key); it.setString(2, value.contentType); it.executeUpdate()
        }
    }
    ContentIdentityMigration.ensureIdentity(db, request.sourceId, request.bookUrl, request.name, request.author)
    SaveBookshelfIfAbsentResult(getBookshelf(db, request.sourceId, request.bookUrl)!!, true)
}

fun Database.updateBookshelfCover(sourceId: String, bookUrl: String, coverKey: String, contentType: String = "image/*"): Boolean = write { db ->
    val exists = db.prepareStatement("select 1 from book_shelf where source_id=? and book_url=?").use { stmt ->
        stmt.setString(1, sourceId)
        stmt.setString(2, bookUrl)
        stmt.executeQuery().use { rs -> rs.next() }
    }
    if (!exists) return@write false

    db.prepareStatement("insert into cover_cache(cache_key,content_type) values(?,?) on conflict(cache_key) do update set content_type=excluded.content_type").use {
        it.setString(1, coverKey)
        it.setString(2, contentType)
        it.executeUpdate()
    }
    db.prepareStatement("update book_shelf set cover_key=? where source_id=? and book_url=?").use {
        it.setString(1, coverKey)
        it.setString(2, sourceId)
        it.setString(3, bookUrl)
        it.executeUpdate() > 0
    }
}

fun Database.listBookshelf(): List<BookshelfItem> = connect { db -> db.prepareStatement(BOOKSHELF_SELECT + " order by s.last_read_at desc").use { query -> query.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.toBookshelfItem()) } } } }

/**
 * 单本书的书架记录。规则求值每翻一章都要读一次上下文，
 * 不能拿 listBookshelf() 的全表 JOIN 顶替 —— 离线缓存一本 5,000 章的书就是 5,000 次全表扫。
 */
fun Database.getBookshelfItem(sourceId: String, bookUrl: String): BookshelfItem? = connect { db ->
    db.prepareStatement(BOOKSHELF_SELECT + " where s.source_id=? and s.book_url=? limit 1").use {
        it.setString(1, sourceId); it.setString(2, bookUrl)
        it.executeQuery().use { rs -> if (rs.next()) rs.toBookshelfItem() else null }
    }
}

/**
 * 换规则重切目录后，把阅读进度夹回新的章节数范围内。
 * 读到第 900 章的书被切成 12 章时，进度不能留在 900 —— 那既进不去也不该被悄悄清零。
 */
fun Database.clampBookshelfProgress(sourceId: String, bookUrl: String, chapterCount: Int): Int = write { db ->
    val last = ChapterIndexPolicy.clamp(chapterCount - 1, chapterCount)
    // R36 B2（Q6 口径①）：换规则重切后旧章序与字位都不可信 —— 章号夹回范围内，
    // 偏移/段落锚点/校验值一并归零（否则会停在新一章的旧字位，或被旧锚点校验判失效）。
    db.prepareStatement(
        "update reading_progress set chapter_index = min(chapter_index, ?), scroll_position = 0, char_offset = 0, " +
            "paragraph_anchor = null, position_version = 0, position_checksum = null where source_id = ? and book_url = ?",
    ).use {
        it.setInt(1, last)
        it.setString(2, sourceId)
        it.setString(3, bookUrl)
        it.executeUpdate()
    }
}

fun Database.setBookshelfCompleted(sourceId: String, bookUrl: String, completed: Boolean): BookshelfItem? = write { db ->        db.prepareStatement("update book_shelf set completed=? where source_id=? and book_url=?").use {
        it.setInt(1, if (completed) 1 else 0); it.setString(2, sourceId); it.setString(3, bookUrl); it.executeUpdate()
    }
    getBookshelf(db, sourceId, bookUrl)
}

/**
 * 逐条吐书架条目（含阅读进度与分组号）—— 备份导出用。
 *
 * 进度不在 `book_shelf` 里（在 `reading_progress`）、分组在 `book_shelf.group_id`，这里一次 left join 取齐。
 * 没有进度行时三个进度字段取 0（与导入侧的默认口径一致），`readAt` 退回书架自己的 `last_read_at`。
 *
 * 复用 [BackupShelfEntry] 而不是另造一个导出 DTO：导出与导入必须认同一个字段集，
 * 两个类型迟早会漂成两套（备份这种「写出去了还得能读回来」的东西尤其不能容忍）。
 */
fun Database.forEachBookshelfEntry(block: (BackupShelfEntry) -> Unit): Unit = connect { db ->
    db.createStatement().use { statement ->
        statement.executeQuery(
            """select s.source_id, s.book_url, s.name, s.author, s.toc_url, s.cover_url, s.completed,
               coalesce(p.chapter_index, 0), coalesce(p.dur_chapter_pos, p.char_offset, 0), coalesce(p.updated_at, s.last_read_at),
               s.group_id
               from book_shelf s
               left join reading_progress p on p.source_id = s.source_id and p.book_url = s.book_url
               order by s.name collate nocase, s.book_url""".trimIndent(),
        ).use { rs ->
            while (rs.next()) block(
                BackupShelfEntry(
                    sourceId = rs.getString(1),
                    bookUrl = rs.getString(2),
                    name = rs.getString(3),
                    author = rs.getString(4),
                    tocUrl = rs.getString(5) ?: rs.getString(2),
                    coverUrl = rs.getString(6),
                    completed = rs.getInt(7) != 0,
                    chapterIndex = rs.getInt(8),
                    chapterPos = rs.getInt(9),
                    readAt = rs.getLong(10),
                    phoneGroupId = rs.getLong(11),
                ),
            )
        }
    }
}

fun Database.assignBookGroup(sourceId: String, bookUrl: String, groupId: Long): BookshelfItem? = write { db ->
    if (groupId != 0L && !bookGroupExists(db, groupId)) return@write null
    db.prepareStatement("update book_shelf set group_id=? where source_id=? and book_url=?").use {
        it.setLong(1, groupId); it.setString(2, sourceId); it.setString(3, bookUrl); it.executeUpdate()
    }
    getBookshelf(db, sourceId, bookUrl)
}


fun Database.updateBookshelfInfo(request: BookshelfInfoUpdateRequest, cover: CachedCover?): BookshelfItem? = write { db ->
    try {
        var found = false
        var oldCover: String? = null
        db.prepareStatement("select cover_key from book_shelf where source_id=? and book_url=?").use {
            it.setString(1, request.sourceId); it.setString(2, request.bookUrl)
            it.executeQuery().use { rs ->
                if (rs.next()) {
                    found = true
                    oldCover = rs.getString(1)
                }
            }
        }
        if (!found) return@write null

        cover?.let { value ->
            db.prepareStatement("insert into cover_cache(cache_key,content_type) values(?,?) on conflict(cache_key) do update set content_type=excluded.content_type").use {
                it.setString(1, value.key); it.setString(2, value.contentType); it.executeUpdate()
            }
        }

        val coverUrl = request.coverUrl
        val newCoverKey = cover?.key ?: (if (coverUrl != null && coverUrl.isBlank()) null else oldCover)

        db.prepareStatement("update book_shelf set name=?, author=?, cover_url=?, cover_key=? where source_id=? and book_url=?").use {
            it.setString(1, request.name)
            it.setString(2, request.author)
            it.setString(3, request.coverUrl)
            it.setString(4, newCoverKey)
            it.setString(5, request.sourceId)
            it.setString(6, request.bookUrl)
            it.executeUpdate()
        }

        val orphan = oldCover.takeIf { value ->
            value != newCoverKey && db.prepareStatement("select 1 from book_shelf where cover_key=?").use {
                it.setString(1, value); !it.executeQuery().next()
            }
        }
        orphan?.let { value -> db.prepareStatement("delete from cover_cache where cache_key=?").use { it.setString(1, value); it.executeUpdate() } }
        getBookshelf(db, request.sourceId, request.bookUrl)
    } catch (error: Throwable) {
        throw error
    } finally {
    }
}

fun Database.removeBookshelf(sourceId: String, bookUrl: String): String? = write { db ->
    try {
        val key = db.prepareStatement("select cover_key from book_shelf where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null } }
        val removed = db.prepareStatement("delete from book_shelf where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate() }
        // 只有真的删掉了才立墓碑：删一本不在架上的书不该顺手记成"用户不要它"。
        if (removed > 0) recordShelfTombstone(db, sourceId, bookUrl)
        db.prepareStatement("delete from reading_progress where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_note where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_content_cache where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_cache_status where source_id=? and book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate() }
        // 用 instr 而不是 like '%x%'：bookUrl 里的 `%`/`_` 会被 LIKE 当通配符，删一本书会连带删掉别的书的目录缓存。
        db.prepareStatement("delete from book_toc_cache where source_id=? and (toc_url=? or instr(toc_url, ?) > 0)").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.setString(3, bookUrl); it.executeUpdate() }
        val orphan = key?.takeIf { value -> db.prepareStatement("select 1 from book_shelf where cover_key=?").use { it.setString(1, value); !it.executeQuery().next() } }
        orphan?.let { value -> db.prepareStatement("delete from cover_cache where cache_key=?").use { it.setString(1, value); it.executeUpdate() } }
        orphan
    } catch (error: Throwable) { throw error } finally {  }
}

/** 批量删除多本书籍（事务内执行，失败回滚） */
fun Database.batchRemoveBookshelf(books: List<BookIdentifier>): Int = write { db ->
    var deletedCount = 0
    try {
        for (book in books) {
            if (book.sourceId.isBlank() || book.bookUrl.isBlank()) continue
            val removed = db.prepareStatement("delete from book_shelf where source_id=? and book_url=?").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.executeUpdate() 
            }
            // 批量删除也是"用户删了它"，同样立墓碑，下次导入备份不许复活。
            if (removed > 0) recordShelfTombstone(db, book.sourceId, book.bookUrl)
            db.prepareStatement("delete from reading_progress where source_id=? and book_url=?").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.executeUpdate() 
            }
            db.prepareStatement("delete from book_note where source_id=? and book_url=?").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.executeUpdate() 
            }
            db.prepareStatement("delete from book_content_cache where source_id=? and book_url=?").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.executeUpdate() 
            }
            db.prepareStatement("delete from book_cache_status where source_id=? and book_url=?").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.executeUpdate() 
            }
            db.prepareStatement("delete from book_toc_cache where source_id=? and (toc_url=? or instr(toc_url, ?) > 0)").use { 
                it.setString(1, book.sourceId); it.setString(2, book.bookUrl); it.setString(3, book.bookUrl); it.executeUpdate() 
            }
            deletedCount++
        }
    } catch (error: Throwable) { 
        throw error 
    } finally { 
    }
    deletedCount
}

/** 批量更新书籍分组 */
fun Database.batchUpdateBookshelfGroup(books: List<BookIdentifier>, groupId: Long?): Int = write { db ->
    var updatedCount = 0
    try {
        for (book in books) {
            if (book.sourceId.isBlank() || book.bookUrl.isBlank()) continue
            db.prepareStatement("update book_shelf set group_id=? where source_id=? and book_url=?").use { 
                if (groupId == null) it.setNull(1, java.sql.Types.BIGINT) else it.setLong(1, groupId)
                it.setString(2, book.sourceId); it.setString(3, book.bookUrl)
                it.executeUpdate() 
            }
            updatedCount++
        }
    } catch (error: Throwable) { 
        throw error 
    } finally { 
    }
    updatedCount
}

/**
 * 换源影响面（只读）：[switchBookshelf] 会从旧书源删掉这只书的全部阅读数据，
 * 界面据此在用户点「切换」之前就如实披露要丢什么，而不是换完才发现笔记没了。
 * 统计口径与删除语句保持同一组表 / 同一个 `toc_url` 匹配条件。
 */
fun Database.switchImpact(sourceId: String, bookUrl: String): SwitchImpact = connect { db ->
    fun count(sql: String, vararg binds: String): Int = db.prepareStatement(sql).use { statement ->
        binds.forEachIndexed { index, value -> statement.setString(index + 1, value) }
        statement.executeQuery().use { rows -> if (rows.next()) rows.getInt(1) else 0 }
    }
    SwitchImpact(
        sourceId = sourceId,
        bookUrl = bookUrl,
        notes = count("select count(*) from book_note where source_id=? and book_url=? and bookmark=0", sourceId, bookUrl),
        bookmarks = count("select count(*) from book_note where source_id=? and book_url=? and bookmark=1", sourceId, bookUrl),
        hasProgress = count("select count(*) from reading_progress where source_id=? and book_url=?", sourceId, bookUrl) > 0,
        cachedChapters = count("select count(*) from book_content_cache where source_id=? and book_url=?", sourceId, bookUrl),
        tocCached = count(
            "select count(*) from book_toc_cache where source_id=? and (toc_url=? or instr(toc_url, ?) > 0)",
            sourceId, bookUrl, bookUrl,
        ) > 0,
    )
}

/** 换源迁移的结果：新书架行 + 待清理的孤儿封面 + 迁移统计（P0-1）。 */
data class ShelfSwitchMigration(
    val item: BookshelfItem,
    val orphanCoverKey: String?,
    val mapping: SourceSwitchMapping,
    val notes: SourceSwitchNotes,
    val archive: SourceSwitchArchiveRef?,
)

/**
 * 旧书有阅读进度，但目标书的目录尚未拿到时拒绝换源。
 *
 * 此时没有任何目标章节可供锚定，继续按章号夹取会把用户送进错误章节（空目录下甚至写成
 * chapterUrl=""、index=0 的伪进度）。换源是覆盖旧键的破坏性操作，宁可不执行也不能伪造落点。
 */
class ShelfSwitchTocEmptyException : IllegalStateException("目标目录为空，无法确认换源后的章节；已保留原书架与阅读进度，请刷新目标目录后重试")

/**
 * 换源（P0-1）。旧实现同事务把旧键的进度、笔记、正文缓存全删了：换完书还在，进度归零、笔记没了。
 * 现在按四步走，全程一个写事务（任何一步抛错整批回滚，旧数据不会半删半留）：
 *
 * 1. **先读尽**旧键的书架行 / 进度 / 笔记 / 目录缓存，再用 [ChapterMatcher] 算出「旧章 → 新章」映射；
 * 2. **删旧行之前**把旧书架行 + 进度快照写进 `book_shelf_archive`，换源不再是无痕操作（失败也能人工捞回）；
 * 3. **新键写回**进度与笔记；置信度低于 `HIGH` 的笔记标 `stale=1`、进度 `position_checksum` 置空——
 *    宁可让用户重新定位，也不能给一个看起来精确、其实落在别的段落上的落点；
 * 4. 正文缓存与目录缓存仍按旧行为清掉：它们属于旧源，跨源复活会串味（此时目录缓存已用于匹配，使命完成）。
 *
 * @param newChapterHints 新目录提示。换源弹窗已经为候选抓过目录，带上它就不必依赖旧目录缓存是否还在；
 *   缺省时回落到 `book_toc_cache`（先 `tocUrl` 再 `bookUrl`），都没有则按章号夹取。
 */
fun Database.switchBookshelf(
    oldSourceId: String,
    oldBookUrl: String,
    request: BookshelfWriteRequest,
    cover: CachedCover?,
    alternateSources: List<SearchResult>? = null,
    newChapterHints: List<SwitchTocHint>? = null,
): ShelfSwitchMigration = write { db ->
    val now = System.currentTimeMillis()
    try {
        val oldShelf = db.prepareStatement("select cover_key,alternate_sources,group_id,name,author,toc_url from book_shelf where source_id=? and book_url=?").use {
            it.setString(1, oldSourceId); it.setString(2, oldBookUrl)
            it.executeQuery().use { rs ->
                if (!rs.next()) null else OldShelfRow(
                    coverKey = rs.getString(1),
                    alternateSourcesJson = rs.getString(2),
                    groupId = (rs.getObject(3) as? Number)?.toInt(),
                    name = rs.getString(4),
                    author = rs.getString(5),
                    tocUrl = rs.getString(6),
                )
            }
        }
        val oldCover = oldShelf?.coverKey
        // 迁移素材必须在删除之前读完：后面删旧行，读不到的就没得搬。
        val oldProgress = readProgress(db, oldSourceId, oldBookUrl)
        val oldNotes = readNotes(db, oldSourceId, oldBookUrl)
        val oldToc = readTocChapters(db, oldSourceId, oldBookUrl)
            ?.sortedBy { chapter -> chapter.index }
            ?.map { chapter -> TocEntry(chapter.title, chapter.url) }
            ?: emptyList()
        // 空 URL 的条目不是可导航章节，不能作为进度落点；整组无效时继续尝试下一个目录来源。
        val newToc: List<TocEntry> = newChapterHints
            ?.map { hint -> TocEntry(hint.title, hint.url) }
            ?.filter { entry -> entry.url.isNotBlank() }
            ?.takeIf { entries -> entries.isNotEmpty() }
            ?: readTocCache(db, request.sourceId, request.tocUrl)
                ?.map { chapter -> TocEntry(chapter.title, chapter.url) }
                ?.filter { entry -> entry.url.isNotBlank() }
                ?.takeIf { entries -> entries.isNotEmpty() }
            ?: readTocCache(db, request.sourceId, request.bookUrl)
                ?.map { chapter -> TocEntry(chapter.title, chapter.url) }
                ?.filter { entry -> entry.url.isNotBlank() }
                ?.takeIf { entries -> entries.isNotEmpty() }
            ?: emptyList()
        // 进度只能锚定到真实目标章节。旧书读过而目标目录为空时，后面的 ChapterReferenceResolver
        // 只能按章号夹到 0（空目录即伪造空 chapterUrl）；在这之前拦住，旧键与进度都保持原样。
        if (oldProgress != null && newToc.isEmpty()) throw ShelfSwitchTocEmptyException()
        val tocMatch = ChapterMatcher.compare(oldToc, newToc)
        val existingAlts = db.prepareStatement("select alternate_sources from book_shelf where source_id=? and book_url=?").use {
            it.setString(1, oldSourceId); it.setString(2, oldBookUrl)
            it.executeQuery().use { rs ->
                if (rs.next()) rs.getString(1)?.let { raw -> runCatching { Json.decodeFromString<List<SearchResult>>(raw) }.getOrNull() } else null
            }
        } ?: emptyList()
        val oldSourceResult = SearchResult(sourceId = oldSourceId, name = request.name, author = request.author, bookUrl = oldBookUrl)
        val incomingAlts = alternateSources ?: request.alternateSources ?: emptyList()
        val combinedAlts = (listOf(oldSourceResult) + existingAlts + incomingAlts)
            .filter { it.sourceId != request.sourceId || it.bookUrl != request.bookUrl }
            .distinctBy { "${it.sourceId}\u0000${it.bookUrl}" }
        val altJson = Json.encodeToString(combinedAlts)

        // 删旧行之前先归档：原位留档（旧键 + 时间戳），后面无论用户后悔还是排查都有据可查。
        val archive = if (oldShelf != null || oldProgress != null || oldNotes.isNotEmpty()) {
            db.prepareStatement(
                "insert or replace into book_shelf_archive(source_id,book_url,name,author,toc_url,group_id,archived_at,reason,progress_json,note_count) values(?,?,?,?,?,?,?,?,?,?)",
            ).use {
                it.setString(1, oldSourceId); it.setString(2, oldBookUrl)
                it.setString(3, oldShelf?.name ?: request.name); it.setString(4, oldShelf?.author ?: request.author)
                it.setString(5, oldShelf?.tocUrl ?: request.tocUrl)
                if (oldShelf?.groupId != null) it.setInt(6, oldShelf.groupId) else it.setNull(6, java.sql.Types.INTEGER)
                it.setLong(7, now); it.setString(8, "switch")
                it.setString(9, oldProgress?.let { progress -> runCatching { Json.encodeToString(progress) }.getOrNull() })
                it.setInt(10, oldNotes.size)
                it.executeUpdate()
            }
            SourceSwitchArchiveRef(oldSourceId, oldBookUrl, now)
        } else {
            null
        }

        db.prepareStatement("delete from book_shelf where source_id=? and book_url=?").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.executeUpdate() }
        db.prepareStatement("delete from reading_progress where source_id=? and book_url=?").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_note where source_id=? and book_url=?").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_content_cache where source_id=? and book_url=?").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_cache_status where source_id=? and book_url=?").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.executeUpdate() }
        db.prepareStatement("delete from book_toc_cache where source_id=? and (toc_url=? or instr(toc_url, ?) > 0)").use { it.setString(1, oldSourceId); it.setString(2, oldBookUrl); it.setString(3, oldBookUrl); it.executeUpdate() }
        cover?.let { value -> db.prepareStatement("insert into cover_cache(cache_key,content_type) values(?,?) on conflict(cache_key) do update set content_type=excluded.content_type").use { it.setString(1, value.key); it.setString(2, value.contentType); it.executeUpdate() } }
        val newCoverKey = cover?.key ?: oldCover
        // 换源落到的这本是用户主动选择的（不是被备份塞回来的），同样清墓碑。
        clearShelfTombstone(db, request.sourceId, request.bookUrl)
        // 分组随书走（R33 边界兼容，Q6）：上游 `Book.migrateTo` 拷贝 group，旧实现这里漏了
        // group_id，换完源书就掉回「未分组」；旧行刚在上方删除，组号只读得出这一份。
        val newGroupId = oldShelf?.groupId ?: 0
        db.prepareStatement("""insert into book_shelf(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at,alternate_sources,group_id) values(?,?,?,?,?,?,?,?,?,?)
            on conflict(book_url) do update set source_id=excluded.source_id,name=excluded.name,author=excluded.author,toc_url=excluded.toc_url,cover_url=coalesce(excluded.cover_url,book_shelf.cover_url),cover_key=coalesce(excluded.cover_key,book_shelf.cover_key),last_read_at=excluded.last_read_at,alternate_sources=excluded.alternate_sources,group_id=excluded.group_id""").use {
            it.setString(1, request.sourceId); it.setString(2, request.bookUrl); it.setString(3, request.name); it.setString(4, request.author.orEmpty()); it.setString(5, request.tocUrl); it.setString(6, request.coverUrl); it.setString(7, newCoverKey); it.setLong(8, now); it.setString(9, altJson); it.setInt(10, newGroupId); it.executeUpdate()
        }
        // 进度搬迁：低置信度不保留 position_checksum（它一出现，锚点失效检测会直接「命中」错误段落）。
        var notesMigrated = 0
        var notesStale = 0
        if (oldProgress != null) {
            val progressMatch = ChapterReferenceResolver.resolve(
                previousUrl = oldProgress.chapterUrl,
                previousIndex = oldProgress.chapterIndex,
                oldChapters = oldToc,
                newChapters = newToc,
                policy = ChapterReferencePolicies.SWITCH_PROGRESS,
            )!!
            val newChapterUrl = progressMatch.url
            val currentEpoch = db.prepareStatement("select position_epoch from reading_progress where source_id=? and book_url=?").use {
                it.setString(1, request.sourceId); it.setString(2, request.bookUrl)
                it.executeQuery().use { rs -> if (rs.next()) rs.getInt(1) else 0 }
            }
            db.prepareStatement(
                """insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset,paragraph_anchor,position_version,position_checksum,position_epoch,updated_at,dur_chapter_pos) values(?,?,?,?,?,?,?,?,?,?,?,?)
                    on conflict(source_id,book_url) do update set chapter_url=excluded.chapter_url,chapter_index=excluded.chapter_index,scroll_position=excluded.scroll_position,char_offset=excluded.char_offset,paragraph_anchor=excluded.paragraph_anchor,position_version=excluded.position_version,position_checksum=excluded.position_checksum,position_epoch=excluded.position_epoch,updated_at=excluded.updated_at,dur_chapter_pos=excluded.dur_chapter_pos""",
            ).use {
                val charOffset = oldProgress.charOffset
                it.setString(1, request.sourceId); it.setString(2, request.bookUrl)
                it.setString(3, newChapterUrl); it.setInt(4, progressMatch.index)
                it.setDouble(5, oldProgress.scrollPosition)
                if (charOffset != null) it.setInt(6, charOffset) else it.setNull(6, java.sql.Types.INTEGER)
                it.setString(7, oldProgress.paragraphAnchor)
                it.setInt(8, oldProgress.positionVersion)
                it.setString(9, if (progressMatch.trustworthy) oldProgress.positionChecksum else null)
                it.setInt(10, currentEpoch + 1)
                it.setLong(11, now)
                it.setInt(12, oldProgress.durChapterPos)
                it.executeUpdate()
            }
        }
        if (oldNotes.isNotEmpty()) {
            // 去重键与规格一致：目标键上已有「同章 + 同偏移 + 同摘录」就不再插一条（来回换源不会翻倍）。
            db.prepareStatement("select 1 from book_note where source_id=? and book_url=? and chapter_url=? and start_offset=? and end_offset=? and excerpt=?").use { duplicate ->
                db.prepareStatement(
                    "insert into book_note(source_id,book_url,book_name,chapter_url,chapter_index,start_offset,end_offset,excerpt,note,bookmark,paragraph_anchor,position_version,position_checksum,created_at,updated_at,stale) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ).use { insert ->
                    for (note in oldNotes) {
                        val match = ChapterReferenceResolver.resolve(
                            previousUrl = note.chapterUrl,
                            previousIndex = note.chapterIndex,
                            oldChapters = oldToc,
                            newChapters = newToc,
                            policy = ChapterReferencePolicies.SWITCH_NOTE,
                        )!!
                        val newChapterUrl = match.url
                        val stale = !match.trustworthy
                        // 注意：这里不能再用 use{} 包 duplicate —— 它在循环外打开，包一次就被关掉，
                        // 第二次迭代 setString 会抛 "statement is not executing"。
                        duplicate.setString(1, request.sourceId); duplicate.setString(2, request.bookUrl)
                        duplicate.setString(3, newChapterUrl); duplicate.setInt(4, note.startOffset)
                        duplicate.setInt(5, note.endOffset); duplicate.setString(6, note.excerpt)
                        val isDuplicate = duplicate.executeQuery().use { rs -> rs.next() }
                        if (isDuplicate) continue
                        insert.setString(1, request.sourceId); insert.setString(2, request.bookUrl)
                        insert.setString(3, request.name); insert.setString(4, newChapterUrl)
                        insert.setInt(5, match.index); insert.setInt(6, note.startOffset)
                        insert.setInt(7, note.endOffset); insert.setString(8, note.excerpt)
                        insert.setString(9, note.note); insert.setInt(10, if (note.bookmark) 1 else 0)
                        insert.setString(11, note.paragraphAnchor); insert.setInt(12, note.positionVersion)
                        // 位置不可信时不搬 checksum：它会让阅读器「精确」跳到错误段落。
                        insert.setString(13, if (match.trustworthy) note.positionChecksum else null)
                        insert.setLong(14, note.createdAt); insert.setLong(15, now)
                        insert.setInt(16, if (stale) 1 else 0)
                        insert.executeUpdate()
                        notesMigrated++
                        if (stale) notesStale++
                    }
                }
            }
        }
        // 换源沿用同一个 work_id：身份桥从旧键迁到新键，读者看到的书还是"同一本"。
        // 旧键没映射（老库/迁移前）则退化给新键建独立作品。同一事务内完成。
        ContentIdentityMigration.remapIdentity(db, oldSourceId, oldBookUrl, request.sourceId, request.bookUrl, request.name, request.author)
        val orphan = oldCover?.takeIf { value -> value != newCoverKey && db.prepareStatement("select 1 from book_shelf where cover_key=?").use { it.setString(1, value); !it.executeQuery().next() } }
        orphan?.let { value -> db.prepareStatement("delete from cover_cache where cache_key=?").use { it.setString(1, value); it.executeUpdate() } }
        ShelfSwitchMigration(
            item = getBookshelf(db, request.sourceId, request.bookUrl)!!,
            orphanCoverKey = orphan,
            mapping = SourceSwitchMapping(
                total = tocMatch.total,
                exact = tocMatch.exact,
                high = tocMatch.high,
                medium = tocMatch.medium,
                low = tocMatch.low,
                unmatched = tocMatch.unmatched,
            ),
            notes = SourceSwitchNotes(migrated = notesMigrated, stale = notesStale),
            archive = archive,
        )
    } catch (error: Throwable) { throw error } finally {  }
}

/** 换源前抓下来的旧书架行（归档与封面继承都要）。 */
private data class OldShelfRow(
    val coverKey: String?,
    val alternateSourcesJson: String?,
    val groupId: Int?,
    val name: String?,
    val author: String?,
    val tocUrl: String?,
)

/** 记一条「用户主动删了这本书」的墓碑（备份导入据此别再把它复活）。 */
private fun recordShelfTombstone(db: java.sql.Connection, sourceId: String, bookUrl: String) {
    db.prepareStatement("insert into book_shelf_tombstone(source_id,book_url,deleted_at) values(?,?,?) " +
        "on conflict(source_id,book_url) do update set deleted_at=excluded.deleted_at").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.setLong(3, System.currentTimeMillis()); it.executeUpdate()
    }
}

/** 用户主动把书加回书架时清墓碑：手加 = 比旧备份更新的意图。 */
private fun clearShelfTombstone(db: java.sql.Connection, sourceId: String, bookUrl: String) {
    db.prepareStatement("delete from book_shelf_tombstone where source_id=? and book_url=?").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.executeUpdate()
    }
}

fun Database.coverContentType(key: String): String? = connect { db -> db.prepareStatement("select content_type from cover_cache where cache_key=?").use { it.setString(1, key); it.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null } } }

/**
 * 我们以前替没有封面的本地书生成的假封面（按书名哈希抽五种饱和渐变，一书架下去就是彩虹）。
 * 只认「书架引用着 + 登记为 SVG」这一批：EPUB 自带的真封面是 jpeg/png，不会进来。
 * 是不是我们画的那张由调用方按文件内容判定，这里只负责把候选捞出来。
 */
fun Database.generatedLocalCoverKeys(): List<String> = connect { db ->
    db.prepareStatement("""select cover_key from book_shelf
        where cover_key is not null
          and cover_key in (select cache_key from cover_cache where content_type = 'image/svg+xml')""").use { query ->
        query.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.getString(1)) } }
    }
}

/** 已登记的全部封面键（孤儿扫描用）。只读。 */
fun Database.coverCacheKeys(): List<String> = connect { db ->
    db.prepareStatement("select cache_key from cover_cache").use { query ->
        query.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.getString(1)) } }
    }
}

/**
 * 摘掉「登记了但文件已经不在」的封面行，返回删掉的条数。
 * 与 [forgetCover] 的区别：那条会同时清书架的 `cover_key`；这里书架上可能已经不引用它了，
 * 只清登记本身。只读-判定在调用方，本函数只负责删。
 */
fun Database.forgetDanglingCoverRows(keys: Collection<String>): Int = write { db ->
    var removed = 0
    db.prepareStatement("delete from cover_cache where cache_key = ?").use { stmt ->
        keys.forEach { key -> stmt.setString(1, key); removed += stmt.executeUpdate() }
    }
    removed
}

/** 摘掉一张封面：书架引用与缓存登记一起清，界面才会回落到主题化的文字占位。 */
fun Database.forgetCover(key: String) = write { db ->
    db.prepareStatement("update book_shelf set cover_key = null where cover_key = ?").use { it.setString(1, key); it.executeUpdate() }
    db.prepareStatement("delete from cover_cache where cache_key = ?").use { it.setString(1, key); it.executeUpdate() }
}

// `internal` 而不是 `private`：`BookshelfRepository` 复用同一套列映射，否则只能复制一遍
// `BOOKSHELF_SELECT` 的 20 个下标 —— 那正是这类映射最容易漂移的地方（加一列就两边对不上）。
// 新列一律追加在 SELECT 末尾（当前 work_id 为第 20 列），避免挪动既有下标。
internal fun java.sql.ResultSet.toBookshelfItem(): BookshelfItem {
    val altJson = getString(15)
    val altSources = if (!altJson.isNullOrBlank()) {
        runCatching { Json.decodeFromString<List<SearchResult>>(altJson) }.getOrDefault(emptyList())
    } else emptyList()
    return BookshelfItem(
        sourceId = getString(1),
        bookUrl = getString(2),
        name = getString(3),
        author = getString(4),
        tocUrl = getString(5),
        coverKey = getString(6),
        chapterIndex = getObject(7) as? Int,
        scrollPosition = getObject(8) as? Double,
        lastReadAt = getLong(9),
        // 第 17 列：book_toc_cache 的 MAX(updated_at)；无目录缓存行时 SQL 为 NULL，getLong 归 0（DTO 的“无数据”哨兵）。
        tocUpdatedAt = getLong(17),
        cachedChapters = getInt(10),
        totalChapters = getInt(11),
        cacheState = getString(12),
        cacheError = getString(13),
        completed = getInt(14) != 0,
        alternateSources = altSources,
        groupId = getLong(16),
        // 第 18 列：这本本地书实际是用哪条目录规则切的（`builtin` 或规则 id；在线书为 null）
        tocRule = getString(18),
        // 第 19 列：书源 `bookSourceType`（json_extract 自 source.payload；本地书无源行 → 0）
        sourceType = getInt(19),
        // 第 20 列：统一内容身份 work_id（相关子查询取；老库未回填/换源前的书 → null）
        workId = getString(20),
    )
}

internal fun Database.getBookshelf(db: Connection, sourceId: String, bookUrl: String): BookshelfItem? = db.prepareStatement(BOOKSHELF_SELECT + " where s.source_id=? and s.book_url=?").use { it.setString(1, sourceId); it.setString(2, bookUrl); it.executeQuery().use { rs -> if (rs.next()) rs.toBookshelfItem() else null } }
