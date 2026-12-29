package io.legado.data

import io.legado.model.BookNote
import io.legado.model.BookNoteWrite
import io.legado.model.BookSearchHit
import io.legado.model.ReadingLogEntry
import io.legado.model.ReadingLogRequest
import io.legado.model.ReadingProgress

/**
 * `Database` 的阅读进度、阅读记录与笔记划线面（0.8.2 结构重排从 `Database.kt` 逐字拆出）。
 * 写成同包扩展函数：调用点 `database.foo()` 与成员写法逐字一致；连接、`connect`/`write`（internal）、
 * 建表与迁移留在 `Database.kt`。跨包调用这些面需 `import io.legado.data.<方法>`（顶层扩展不是成员）。
 */
/**
 * 进度写入结果：`Saved` 带新 epoch；`Conflict` 只在 on 模式且 `If-Match` 落后时出现；
 * `ChapterReferenceRejected` 表示提交的章地址无法在当前目录唯一落点，未写库且不猜测章序。
 */
sealed interface ProgressSaveResult {
    data class Saved(val progress: ReadingProgress) : ProgressSaveResult
    data class Conflict(val current: ReadingProgress) : ProgressSaveResult
    data class ChapterReferenceRejected(
        val current: ReadingProgress?,
        val code: String,
        val message: String,
    ) : ProgressSaveResult
}

/**
 * 兼容旧调用点：不做 epoch 并发校验（`expectedEpoch == null`、`mode == "off"`）。
 * 目录已缓存且非空时仍受当前目录的章引用守卫约束，可能返回
 * [ProgressSaveResult.ChapterReferenceRejected] 且不写库；调用方应按返回值判断是否写入成功。
 * 新调用点用 [saveProgressChecked]。
 */
fun Database.saveProgress(progress: ReadingProgress): ProgressSaveResult =
    saveProgressChecked(progress, null, "off")

/**
 * 写入阅读进度并推进 `position_epoch`（G1-03）。
 *
 * - `expectedEpoch == null`：旧客户端/旧标签页，无条件写（行为与改造前一致）。
 * - `mode == "on"` 且 epoch 不匹配：不写，返回 [ProgressSaveResult.Conflict]。
 * - `mode == "dry-run"` 且不匹配：记一行 would-conflict，仍写（观察期）。
 * - 目录已缓存且非空时，在同一写锁/写连接内按 `chapterUrl` 唯一匹配当前目录下标写回；
 *   缺失或重复匹配不猜测，返回 [ProgressSaveResult.ChapterReferenceRejected] 且不写任何行。
 *   目录尚未缓存（或为空）时维持旧行为，避免把“目录还没拉回来”当成引用失效。
 */
fun Database.saveProgressChecked(
    progress: ReadingProgress,
    expectedEpoch: Int?,
    mode: String,
): ProgressSaveResult = write { db ->
    val current = readProgress(db, progress.sourceId, progress.bookUrl)
    val conflict = expectedEpoch != null && current != null && expectedEpoch != current.positionEpoch
    if (conflict && mode == "on") return@write ProgressSaveResult.Conflict(current!!)

    // 目录重排/前插楔子后，客户端仍可能带着旧章序提交同一 chapterUrl。章序由服务端按当前目录
    // 唯一 URL 定位，不能信任客户端传来的数字（否则 B 会指到新目录的第 1 章 A）。
    var normalized = progress
    val toc = readTocChapters(db, progress.sourceId, progress.bookUrl)
    if (!toc.isNullOrEmpty()) {
        if (progress.chapterUrl.isBlank()) {
            return@write ProgressSaveResult.ChapterReferenceRejected(
                current, "progress_chapter_missing", "当前目录中没有该章节地址，阅读进度未写入",
            )
        }
        val matches = toc.withIndex().filter { it.value.url == progress.chapterUrl }
        if (matches.isEmpty()) {
            return@write ProgressSaveResult.ChapterReferenceRejected(
                current, "progress_chapter_missing", "章节已不在当前目录，阅读进度未写入",
            )
        }
        if (matches.size > 1) {
            return@write ProgressSaveResult.ChapterReferenceRejected(
                current, "progress_chapter_ambiguous", "当前目录存在重复的章节地址，未猜测章节序号，阅读进度未写入",
            )
        }
        val canonicalIndex = matches.single().index
        if (canonicalIndex != progress.chapterIndex) {
            System.err.println(
                "progress-chapter-reference normalized source=${progress.sourceId} book=${progress.bookUrl} " +
                    "url=${progress.chapterUrl} incoming=${progress.chapterIndex} current=$canonicalIndex",
            )
            normalized = progress.copy(chapterIndex = canonicalIndex)
        }
    }

    if (conflict) {
        System.err.println(
            "progress-conflict would-overwrite source=${normalized.sourceId} book=${normalized.bookUrl} " +
                "expected=$expectedEpoch current=${current?.positionEpoch} " +
                "chapter=${current?.chapterIndex}->${normalized.chapterIndex}",
        )
    }
    val now = System.currentTimeMillis()
    val nextEpoch = (current?.positionEpoch ?: 0) + 1
    val charOffset = normalized.charOffset
    if (charOffset == null) {
        // 本次没提交逻辑位置（旧标签页/旧客户端）：只更新阅读位置，position 列一个都不碰。
        // 不能把 null 写进 char_offset —— 它是 not null default 0，旧库也没有可空迁移。
        // 但换了章就必须清掉旧 position：否则旧章的 charOffset+checksum 会被当成新章的逻辑位置恢复。
        // SQLite 的 SET 右侧读的是更新前的行，所以 case 比较的是旧 chapter_index。
        val changed = db.prepareStatement("""update reading_progress set
            char_offset=case when chapter_index=? then char_offset else 0 end,
            paragraph_anchor=case when chapter_index=? then paragraph_anchor else null end,
            position_version=case when chapter_index=? then position_version else 1 end,
            position_checksum=case when chapter_index=? then position_checksum else null end,
            position_epoch=?,chapter_url=?,chapter_index=?,scroll_position=?,updated_at=? where source_id=? and book_url=?""").use {
            for (i in 1..4) it.setInt(i, normalized.chapterIndex)
            it.setInt(5, nextEpoch)
            it.setString(6, normalized.chapterUrl); it.setInt(7, normalized.chapterIndex); it.setDouble(8, normalized.scrollPosition); it.setLong(9, now)
            it.setString(10, normalized.sourceId); it.setString(11, normalized.bookUrl)
            it.executeUpdate()
        }
        if (changed == 0) {
            // 新书第一次落库：position 列走表默认值（0 / null / 1 / null），epoch 从 1 起。
            db.prepareStatement("""insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,updated_at,position_epoch) values(?,?,?,?,?,?,?)""").use {
                it.setString(1, normalized.sourceId); it.setString(2, normalized.bookUrl); it.setString(3, normalized.chapterUrl)
                it.setInt(4, normalized.chapterIndex); it.setDouble(5, normalized.scrollPosition); it.setLong(6, now); it.setInt(7, nextEpoch)
                it.executeUpdate()
            }
        }
    } else {
        // 显式提交逻辑位置：整组覆盖。charOffset=0 是有效值（章首），不能被当成“没传”。
        db.prepareStatement("""insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset,paragraph_anchor,position_version,position_checksum,updated_at,position_epoch) values(?,?,?,?,?,?,?,?,?,?,?)
        on conflict(source_id,book_url) do update set chapter_url=excluded.chapter_url,chapter_index=excluded.chapter_index,scroll_position=excluded.scroll_position,char_offset=excluded.char_offset,paragraph_anchor=excluded.paragraph_anchor,position_version=excluded.position_version,position_checksum=excluded.position_checksum,updated_at=excluded.updated_at,position_epoch=excluded.position_epoch""").use {
            it.setString(1, normalized.sourceId); it.setString(2, normalized.bookUrl); it.setString(3, normalized.chapterUrl); it.setInt(4, normalized.chapterIndex); it.setDouble(5, normalized.scrollPosition)
            it.setInt(6, charOffset); it.setString(7, normalized.paragraphAnchor); it.setInt(8, normalized.positionVersion); it.setString(9, normalized.positionChecksum); it.setLong(10, now); it.setInt(11, nextEpoch)
            it.executeUpdate()
        }
    }
    db.prepareStatement("update book_shelf set last_read_at=? where source_id=? and book_url=?").use {
        it.setLong(1, now); it.setString(2, normalized.sourceId); it.setString(3, normalized.bookUrl); it.executeUpdate()
    }
    ProgressSaveResult.Saved(normalized.copy(updatedAt = now, positionEpoch = nextEpoch))
}

/** 读一行进度。`internal`：换源事务（`Bookshelf.switchBookshelf`）要在同一连接里搬运它。 */
internal fun readProgress(db: java.sql.Connection, sourceId: String, bookUrl: String): ReadingProgress? =
    db.prepareStatement("select source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset,paragraph_anchor,position_version,position_checksum,position_epoch,updated_at,dur_chapter_pos from reading_progress where source_id=? and book_url=?").use {
        it.setString(1, sourceId); it.setString(2, bookUrl); it.executeQuery().use { rs ->
            if (rs.next()) ReadingProgress(rs.getString(1), rs.getString(2), rs.getString(3), rs.getInt(4), rs.getDouble(5), rs.getInt(6), rs.getString(7), rs.getInt(8), rs.getString(9), rs.getInt(10), rs.getLong(11), rs.getInt(12)) else null
        }
    }

fun Database.getProgress(sourceId: String, bookUrl: String): ReadingProgress? = connect { db -> readProgress(db, sourceId, bookUrl) }

/**
 * 阅读记录（PROPOSAL-019 D）：把一段停留累加进「今天 · 这本书」那一行。
 * 只增不改 —— 没有编辑/删除单条的接口；同一天同一本书再来一段就是秒数相加，
 * 章节号取当天读到的最远那一章。
 */
fun Database.addReadingLog(request: ReadingLogRequest): ReadingLogEntry = write { db ->
    val day = java.time.LocalDate.now().toString()
    val now = System.currentTimeMillis()
    val seconds = request.seconds.coerceAtLeast(0)
    // 客户端可能带着旧章序提交（换章后 cleanup 先于新 effect 执行、节流段跨章）。
    // 提交了 chapterUrl 时按当前目录缓存唯一匹配归一章序（与 `saveProgressChecked` 同款语义）；
    // 缺失 / 重复匹配不猜测，保留提交的章序。chapterUrl 为空（老客户端）走原路径。
    var logRequest = request
    if (request.chapterUrl.isNotBlank()) {
        val toc = readTocChapters(db, request.sourceId, request.bookUrl)
        if (!toc.isNullOrEmpty()) {
            val matches = toc.withIndex().filter { it.value.url == request.chapterUrl }
            if (matches.size == 1) {
                val canonicalIndex = matches.single().index
                if (canonicalIndex != request.chapterIndex) {
                    System.err.println(
                        "reading-log-chapter normalized source=${request.sourceId} book=${request.bookUrl} " +
                            "url=${request.chapterUrl} incoming=${request.chapterIndex} current=$canonicalIndex",
                    )
                    logRequest = request.copy(chapterIndex = canonicalIndex)
                }
            }
        }
    }
    db.prepareStatement("""insert into reading_log(day,source_id,book_url,book_name,chapter_index,seconds,updated_at) values(?,?,?,?,?,?,?)
        on conflict(day,source_id,book_url) do update set
          seconds = reading_log.seconds + excluded.seconds,
          chapter_index = max(reading_log.chapter_index, excluded.chapter_index),
          book_name = case when excluded.book_name <> '' then excluded.book_name else reading_log.book_name end,
          updated_at = excluded.updated_at""").use {
        it.setString(1, day); it.setString(2, logRequest.sourceId); it.setString(3, logRequest.bookUrl)
        it.setString(4, logRequest.bookName); it.setInt(5, logRequest.chapterIndex); it.setInt(6, seconds); it.setLong(7, now)
        it.executeUpdate()
    }
    ReadingLogEntry(day, logRequest.sourceId, logRequest.bookUrl, logRequest.bookName, logRequest.chapterIndex, seconds.toLong(), now)
}

/** 清空阅读记录（设置 › 其它 › 阅读统计里的「清除统计」）；返回删掉的行数。只删统计，不碰进度与书架。 */
fun Database.clearReadingLog(): Int = write { db ->
    db.prepareStatement("delete from reading_log").use { it.executeUpdate() }
}

/** 最近 `days` 天的阅读记录（含今天）。按天倒序、天内按秒数倒序 —— 时间轴直接照这个顺序画。 */
fun Database.listReadingLog(days: Int): List<ReadingLogEntry> = connect { db ->
    val since = java.time.LocalDate.now().minusDays((days - 1).coerceAtLeast(0).toLong()).toString()
    db.prepareStatement("select day,source_id,book_url,book_name,chapter_index,seconds,updated_at from reading_log where day >= ? order by day desc, seconds desc").use {
        it.setString(1, since)
        it.executeQuery().use { rs ->
            val list = mutableListOf<ReadingLogEntry>()
            while (rs.next()) list += ReadingLogEntry(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4) ?: "", rs.getInt(5), rs.getLong(6), rs.getLong(7))
            list
        }
    }
}

// —— 笔记 / 划线（PROPOSAL-019 E）——
/** 新增一条划线 / 备注 / 书签。偏移是章节内字符偏移，`excerpt` 是选中原文。`bookmark=true` 表示只标位置不写想法。 */
fun Database.addNote(write: BookNoteWrite): BookNote = write { db ->
    val now = System.currentTimeMillis()
    val id = db.prepareStatement("""insert into book_note(source_id,book_url,book_name,chapter_url,chapter_index,start_offset,end_offset,excerpt,note,bookmark,paragraph_anchor,position_version,position_checksum,created_at,updated_at)
        values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", java.sql.Statement.RETURN_GENERATED_KEYS).use { st ->
        st.setString(1, write.sourceId); st.setString(2, write.bookUrl); st.setString(3, write.bookName)
        st.setString(4, write.chapterUrl); st.setInt(5, write.chapterIndex)
        st.setInt(6, write.startOffset); st.setInt(7, write.endOffset); st.setString(8, write.excerpt)
        st.setString(9, write.note); st.setInt(10, if (write.bookmark) 1 else 0)
        st.setString(11, write.paragraphAnchor); st.setInt(12, write.positionVersion); st.setString(13, write.positionChecksum)
        st.setLong(14, now); st.setLong(15, now)
        st.executeUpdate()
        st.generatedKeys.use { rs -> if (rs.next()) rs.getLong(1) else 0L }
    }
    BookNote(id, write.sourceId, write.bookUrl, write.bookName, write.chapterUrl, write.chapterIndex, write.startOffset, write.endOffset, write.excerpt, write.note, now, now, write.bookmark, write.paragraphAnchor, write.positionVersion, write.positionChecksum)
}

/** 这本书的全部笔记 / 书签，按章、按章内位置排 —— 阅读器按这个顺序渲染高亮与列表（书签靠 bookmark 字段区分）。 */
fun Database.listNotes(sourceId: String, bookUrl: String): List<BookNote> = connect { db -> readNotes(db, sourceId, bookUrl) }

/**
 * 读笔记行。`internal` 而不是内联进 [listNotes]：换源事务（`Bookshelf.switchBookshelf`）要在
 * **写连接**上把旧笔记搬到新键，走 `listNotes` 会另开读连接、看不到事务内未提交的状态。
 */
internal fun readNotes(db: java.sql.Connection, sourceId: String, bookUrl: String): List<BookNote> =
    db.prepareStatement("select id,source_id,book_url,book_name,chapter_url,chapter_index,start_offset,end_offset,excerpt,note,bookmark,paragraph_anchor,position_version,position_checksum,created_at,updated_at,stale from book_note where source_id=? and book_url=? order by chapter_index asc, start_offset asc").use {
        it.setString(1, sourceId); it.setString(2, bookUrl)
        it.executeQuery().use { rs ->
            val list = mutableListOf<BookNote>()
            while (rs.next()) list += BookNote(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4) ?: "", rs.getString(5) ?: "", rs.getInt(6), rs.getInt(7), rs.getInt(8), rs.getString(9), rs.getString(10) ?: "", rs.getLong(15), rs.getLong(16), rs.getInt(11) != 0, rs.getString(12), rs.getInt(13), rs.getString(14), rs.getInt(17) != 0)
            list
        }
    }

fun Database.updateNote(id: Long, note: String): Boolean = write { db ->
    db.prepareStatement("update book_note set note=?, updated_at=? where id=?").use {
        it.setString(1, note); it.setLong(2, System.currentTimeMillis()); it.setLong(3, id); it.executeUpdate() > 0
    }
}

fun Database.deleteNote(id: Long): Boolean = write { db ->
    db.prepareStatement("delete from book_note where id=?").use { it.setLong(1, id); it.executeUpdate() > 0 }
}

/**
 * 本书正文检索（搜索本书 feature）：在已缓存的章节正文里按关键词子串找命中。
 * 只覆盖 `book_content_cache` 里这本书已离线缓存的章节——没缓存的自然搜不到，
 * 调用方（前端）应当提示「仅检索已缓存章节」。LIKE 用 ESCAPE 转义 % / _，
 * 避免关键词里出现这两个通配符时被吞掉。SQLite 的 LIKE 对中文是逐字子串匹配，够用。
 *
 * 每章最多回 [MAX_HITS_PER_CHAPTER] 条：一个常用词在一章里能出现几十次，
 * 全回会把结果列表冲成一页同义词，用户反而找不到不同章节。按出现顺序，带各自偏移。
 */
private const val MAX_HITS_PER_CHAPTER = 5

fun Database.searchBookContent(sourceId: String, bookUrl: String, query: String): List<BookSearchHit> = connect { db ->
    val escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    db.prepareStatement(
        """select chapter_url, chapter_index, title, content from book_content_cache
           where source_id=? and book_url=? and content like ? escape '\' order by chapter_index asc""",
    ).use { st ->
        st.setString(1, sourceId); st.setString(2, bookUrl); st.setString(3, "%$escaped%")
        st.executeQuery().use { rs ->
            val list = mutableListOf<BookSearchHit>()
            val ctx = 24
            while (rs.next()) {
                val content = rs.getString(4) ?: ""
                val chapterUrl = rs.getString(1) ?: ""
                val chapterIndex = rs.getInt(2)
                val title = rs.getString(3) ?: ""
                var from = 0
                var emitted = 0
                while (emitted < MAX_HITS_PER_CHAPTER) {
                    val idx = content.indexOf(query, from)
                    if (idx < 0) break
                    val start = (idx - ctx).coerceAtLeast(0)
                    val end = (idx + query.length + ctx).coerceAtMost(content.length)
                    val snippet = (if (start > 0) "…" else "") +
                        content.substring(start, end) +
                        (if (end < content.length) "…" else "")
                    list += BookSearchHit(chapterUrl, chapterIndex, title, snippet, idx)
                    emitted++
                    // 关键词可能重叠（「哈哈」在「哈哈哈」里出现两次），按一个词长前进，不按 idx+1 逐字扫。
                    from = idx + query.length.coerceAtLeast(1)
                }
            }
            list
        }
    }
}
