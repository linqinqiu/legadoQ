package io.legado.data

import io.legado.model.BackupShelfEntry
import io.legado.model.BackupSubscriptionEntry
import io.legado.model.BackupBookmarkEntry
import io.legado.model.BookGroupImportEntry
import io.legado.model.BookmarkImportResult
import io.legado.model.ImportResponse
import io.legado.model.LibraryImportResult
import io.legado.source.ParsedRssSource
import io.legado.source.SourceCodec

/**
 * `Database` 的整批导入落库面：RSS 源、备份分组与备份库面（0.8.2 结构重排从 `Database.kt` 逐字拆出）。
 * 写成同包扩展函数：调用点 `database.foo()` 与成员写法逐字一致；连接、`connect`/`write`（internal）、
 * 建表与迁移留在 `Database.kt`。跨包调用这些面需 `import io.legado.data.<方法>`（顶层扩展不是成员）。
 */
/**
 * RSS 订阅源落库（备份包 `rssSources.json`、界面粘贴的 JSON 数组都走这里）。
 * 主键是 `sourceUrl`，同地址再导入是整体覆盖 —— 与上游 `Restore.kt` 的
 * `rssSourceDao.insert`（`@Insert(onConflict = REPLACE)`）同语义，不保留本地改动。
 */
fun Database.importRssSources(rawSources: List<String>): ImportResponse =
    transaction { importRssSourcesOn(it, rawSources) }.also { invalidateSourceCaches() }

/**
 * [importRssSources] 的**事务内实现**：只落库、不开事务，供整批导入（备份恢复）在同一笔事务里调用。
 * 单独调用请用公开包装，它负责开事务。
 */
internal fun Database.importRssSourcesOn(db: java.sql.Connection, rawSources: List<String>): ImportResponse {
    val errors = mutableListOf<String>()
    val unique = linkedMapOf<String, ParsedRssSource>()
    rawSources.forEachIndexed { index, raw ->
        try {
            val parsed = SourceCodec.parseRss(raw)
            unique[parsed.sourceUrl] = parsed
        } catch (error: IllegalArgumentException) {
            errors += "第 ${index + 1} 项：${error.message}"
        }
    }
    if (unique.isEmpty()) return ImportResponse(0, 0, 0, errors)
    var imported = 0
    var updated = 0
    db.prepareStatement("select 1 from rss_source where source_url = ?").use { current ->
        db.prepareStatement("""insert into rss_source(source_url,name,source_group,source_icon,enabled,has_list_rule,payload,updated_at)
            values(?,?,?,?,?,?,?,?) on conflict(source_url) do update set name=excluded.name,
              source_group=excluded.source_group,source_icon=excluded.source_icon,enabled=excluded.enabled,
              has_list_rule=excluded.has_list_rule,payload=excluded.payload,updated_at=excluded.updated_at""").use { save ->
            val now = System.currentTimeMillis()
            unique.values.forEach { parsed ->
                current.setString(1, parsed.sourceUrl)
                if (current.executeQuery().use { it.next() }) updated++ else imported++
                save.setString(1, parsed.sourceUrl); save.setString(2, parsed.name); save.setString(3, parsed.group)
                save.setString(4, parsed.icon); save.setInt(5, if (parsed.enabled) 1 else 0)
                save.setInt(6, if (parsed.hasListRule) 1 else 0); save.setString(7, parsed.json)
                save.setLong(8, now); save.addBatch()
            }
            save.executeBatch()
        }
    }
    return ImportResponse(imported, updated, rawSources.size - unique.size, errors)
}

/**
 * 恢复手机备份里的 `bookGroup.json`（上游 `Backup.kt:285` ← `bookGroupDao.all`，
 * 字段是 `groupId/groupName/cover/order/…`，见 §2.1）。
 *
 * **不照抄手机那套号码**：`groupId` 是手机自己库里的自增号，本机同号可能完全是另一个组
 * （本机 1 号往往已经是导入本地书时建的「本地」）。所以按名字找已有组、没有就新建，
 * 返回「手机号 → 本机号」映射给书架条目落组用；同名组只留一个，重复导入不堆第二份。
 * 新组采用包内 `order`，已有本机组保留自己的排序；非法或缺失的 `order` 回退到新建 ID。
 */
internal fun Database.importBookGroups(groups: List<BookGroupImportEntry>): Map<Long, Long> =
    transaction { importBookGroupsOn(it, groups) }

/** [importBookGroups] 的**事务内实现**：只落库、不开事务（见 [importRssSourcesOn]）。 */
internal fun Database.importBookGroupsOn(db: java.sql.Connection, groups: List<BookGroupImportEntry>): Map<Long, Long> {
    val mapping = LinkedHashMap<Long, Long>()
    if (groups.isEmpty()) return mapping
    groups.forEach { group ->
        val phoneId = group.phoneId
        val name = group.name.trim()
        if (phoneId <= 0 || name.isEmpty() || name == "全部" || mapping.containsKey(phoneId)) return@forEach
        val existing = db.prepareStatement("select group_id from book_group where name = ? collate nocase").use { find ->
            find.setString(1, name)
            find.executeQuery().use { rs -> if (rs.next()) rs.getLong(1) else null }
        }
        val localId = existing ?: db.prepareStatement("select coalesce(max(group_id), 0) + 1 from book_group").use { q ->
            q.executeQuery().use { rs -> rs.next(); rs.getLong(1) }
        }.also { id ->
            db.prepareStatement("insert into book_group(group_id, name, sort_order, created_at) values(?,?,?,?)").use {
                it.setLong(1, id); it.setString(2, name); it.setInt(3, group.order ?: id.toInt()); it.setLong(4, System.currentTimeMillis())
                it.executeUpdate()
            }
        }
        mapping[phoneId] = localId
    }
    return mapping
}

/**
 * 恢复包内 `sourceSub.json`（上游 `RuleSub`，书源订阅地址）到 `source_subscription` 表。
 *
 * 只收 `type=0`（产物是一批书源）那类；上游 `type=1` 是 RSS 源订阅、`type=3` 是替换规则订阅，
 * 本机订阅表只描述书源订阅，硬塞进去会变成"看着有、同步出来是错的"。
 * 上游 `autoUpdate` 直接对到本机 `enabled`：关掉的订阅仍留在列表里，可手动更新。
 *
 * 同 URL 按本机既有冲突策略覆盖 `enabled` 与 `updated_at`，与 `saveSubscription` 一致；
 * `url` 是表主键，重复导入不会堆第二份。
 */
internal fun Database.importSubscriptionsOn(db: java.sql.Connection, entries: List<BackupSubscriptionEntry>): Int {
    if (entries.isEmpty()) return 0
    val now = System.currentTimeMillis()
    var applied = 0
    db.prepareStatement("""insert into source_subscription(url,enabled,created_at,updated_at) values(?,?,?,?)
        on conflict(url) do update set enabled=excluded.enabled,updated_at=excluded.updated_at""").use { stmt ->
        entries.forEach { entry ->
            stmt.setString(1, entry.url)
            stmt.setInt(2, if (entry.enabled) 1 else 0)
            stmt.setLong(3, now)
            stmt.setLong(4, now)
            applied += stmt.executeUpdate()
        }
    }
    return applied
}

/**
 * 恢复上游 `bookmark.json` 到现有 `book_note`。上游书签没有 `bookUrl/origin`，所以只按
 * `bookName + bookAuthor` 精确匹配**唯一**书架；找不到或同名多本都不猜。章节地址从本地目录缓存取，
 * 位置用上游页文本 `bookText` 在本地正文缓存中重锚；缓存缺失或匹配不唯一时仍保留书签，但标 `stale=1`。
 *
 * `chapterPos` 是上游排版下的章节内首行字符索引，不能直接写进本机纯正文偏移。原包由 [BackupImporter] 继续留档，
 * 因而 `chapterPos/chapterName` 等没有本机列的字段也不会丢。
 */
internal fun Database.importBookmarksOn(
    db: java.sql.Connection,
    entries: List<BackupBookmarkEntry>,
): BookmarkImportResult {
    if (entries.isEmpty()) return BookmarkImportResult()
    var imported = 0
    var stale = 0
    var unmatched = 0
    var ambiguous = 0
    var duplicates = 0
    val now = System.currentTimeMillis()
    db.prepareStatement(
        "select source_id,book_url,name from book_shelf where trim(name)=? and trim(coalesce(author,''))=? limit 2",
    ).use { shelfQuery ->
        db.prepareStatement(
            """select 1 from book_note
               where source_id=? and book_url=? and bookmark=1 and (
                 (created_at=? and chapter_index=?) or
                 (chapter_url=? and chapter_index=? and start_offset=? and end_offset=? and excerpt=? and note=?)
               ) limit 1""",
        ).use { duplicateQuery ->
            db.prepareStatement(
                """insert into book_note(source_id,book_url,book_name,chapter_url,chapter_index,start_offset,end_offset,
                     excerpt,note,bookmark,paragraph_anchor,position_version,position_checksum,created_at,updated_at,stale)
                   values(?,?,?,?,?,?,?,?,?,1,null,1,null,?,?,?)""",
            ).use { insert ->
                entries.forEach { entry ->
                    val bookName = entry.bookName.trim()
                    val bookAuthor = entry.bookAuthor.trim()
                    shelfQuery.setString(1, bookName)
                    shelfQuery.setString(2, bookAuthor)
                    val shelves = shelfQuery.executeQuery().use { rs ->
                        buildList {
                            while (rs.next()) add(Triple(rs.getString(1), rs.getString(2), rs.getString(3)))
                        }
                    }
                    if (shelves.isEmpty()) {
                        unmatched++
                        return@forEach
                    }
                    if (shelves.size > 1) {
                        ambiguous++
                        return@forEach
                    }

                    val (sourceId, bookUrl, shelfName) = shelves.single()
                    val chapter = cachedBookmarkChapter(db, sourceId, bookUrl, entry.chapterIndex)
                    val located = chapter.content?.let { content ->
                        locateBookmarkStart(content, entry)?.let { offset ->
                            offset to bookmarkExcerpt(paragraphTextAt(content, offset))
                        }
                    }
                    val isStale = located == null
                    val startOffset = located?.first ?: 0
                    val excerpt = located?.second?.takeIf { it.isNotBlank() }
                        ?: bookmarkExcerpt(entry.bookText.ifBlank { entry.content }.ifBlank { entry.chapterName }.ifBlank { shelfName })

                    duplicateQuery.setString(1, sourceId)
                    duplicateQuery.setString(2, bookUrl)
                    duplicateQuery.setLong(3, entry.time.coerceAtLeast(0))
                    duplicateQuery.setInt(4, entry.chapterIndex)
                    duplicateQuery.setString(5, chapter.url)
                    duplicateQuery.setInt(6, entry.chapterIndex)
                    duplicateQuery.setInt(7, startOffset)
                    duplicateQuery.setInt(8, startOffset)
                    duplicateQuery.setString(9, excerpt)
                    duplicateQuery.setString(10, entry.content)
                    if (duplicateQuery.executeQuery().use { it.next() }) {
                        duplicates++
                        return@forEach
                    }

                    insert.setString(1, sourceId)
                    insert.setString(2, bookUrl)
                    insert.setString(3, shelfName.ifBlank { bookName })
                    insert.setString(4, chapter.url)
                    insert.setInt(5, entry.chapterIndex)
                    insert.setInt(6, startOffset)
                    insert.setInt(7, startOffset)
                    insert.setString(8, excerpt)
                    insert.setString(9, entry.content)
                    insert.setLong(10, entry.time.coerceAtLeast(0))
                    insert.setLong(11, now)
                    insert.setInt(12, if (isStale) 1 else 0)
                    insert.executeUpdate()
                    imported++
                    if (isStale) stale++
                }
            }
        }
    }
    return BookmarkImportResult(imported, stale, unmatched, ambiguous, duplicates)
}

private data class BookmarkChapter(val url: String, val content: String?)

private fun cachedBookmarkChapter(
    db: java.sql.Connection,
    sourceId: String,
    bookUrl: String,
    chapterIndex: Int,
): BookmarkChapter {
    val tocUrl = readTocChapters(db, sourceId, bookUrl)
        ?.firstOrNull { it.index == chapterIndex }
        ?.url
        .orEmpty()
    if (tocUrl.isNotBlank()) {
        db.prepareStatement(
            "select content from book_content_cache where source_id=? and book_url=? and chapter_url=?",
        ).use { query ->
            query.setString(1, sourceId)
            query.setString(2, bookUrl)
            query.setString(3, tocUrl)
            val content = query.executeQuery().use { rs -> if (rs.next()) rs.getString(1) else null }
            if (content != null) return BookmarkChapter(tocUrl, content)
        }
    }
    db.prepareStatement(
        """select chapter_url,content from book_content_cache
           where source_id=? and book_url=? and chapter_index=?
           order by cached_at desc limit 1""",
    ).use { query ->
        query.setString(1, sourceId)
        query.setString(2, bookUrl)
        query.setInt(3, chapterIndex)
        return query.executeQuery().use { rs ->
            if (rs.next()) {
                BookmarkChapter(tocUrl.ifBlank { rs.getString(1).orEmpty() }, rs.getString(2))
            } else {
                BookmarkChapter(tocUrl, null)
            }
        }
    }
}

private data class NormalizedBookmarkText(val text: String, val originalStarts: IntArray)

private fun normalizeWithOffsets(text: String): NormalizedBookmarkText {
    val chars = ArrayList<Char>(text.length)
    val starts = ArrayList<Int>(text.length)
    var pendingSpace = false
    text.forEachIndexed { index, char ->
        if (isBookmarkWhitespace(char)) {
            if (chars.isNotEmpty()) pendingSpace = true
        } else {
            if (pendingSpace && chars.isNotEmpty()) {
                chars += ' '
                starts += index
            }
            chars += char
            starts += index
            pendingSpace = false
        }
    }
    return NormalizedBookmarkText(chars.joinToString(""), starts.toIntArray())
}

private fun normalizeBookmarkText(text: String): String {
    val out = StringBuilder(text.length)
    var pendingSpace = false
    text.forEach { char ->
        if (isBookmarkWhitespace(char)) {
            if (out.isNotEmpty()) pendingSpace = true
        } else {
            if (pendingSpace && out.isNotEmpty()) out.append(' ')
            out.append(char)
            pendingSpace = false
        }
    }
    return out.toString()
}

private fun isBookmarkWhitespace(char: Char): Boolean =
    char.isWhitespace() || char == '\u00A0' || char == '\u3000'

private fun locateBookmarkStart(content: String, entry: BackupBookmarkEntry): Int? {
    val normalized = normalizeWithOffsets(content)
    val full = normalizeBookmarkText(entry.bookText)
    val title = normalizeBookmarkText(entry.chapterName)
    val withoutTitle = if (title.isNotEmpty() && full.startsWith(title)) {
        full.removePrefix(title).trimStart()
    } else {
        ""
    }
    for (needle in listOf(full, withoutTitle).filter { it.length >= 2 }.distinct()) {
        val at = normalized.text.indexOf(needle)
        if (at < 0) continue
        if (normalized.text.indexOf(needle, at + 1) >= 0) continue
        return paragraphStartAt(content, normalized.originalStarts[at])
    }
    return null
}

private fun paragraphStartAt(content: String, offset: Int): Int {
    var start = offset.coerceIn(0, content.length)
    while (start > 0 && content[start - 1] != '\n' && content[start - 1] != '\r') start--
    while (start < offset && isBookmarkWhitespace(content[start])) start++
    return start
}

private fun paragraphTextAt(content: String, offset: Int): String {
    var end = offset
    while (end < content.length && end - offset < 80 && content[end] != '\n' && content[end] != '\r') end++
    return bookmarkExcerpt(content.substring(offset, end))
}

private fun bookmarkExcerpt(text: String): String {
    val clean = normalizeBookmarkText(text)
    return if (clean.length > 40) "${clean.take(40)}…" else clean
}

/**
 * 备份导入：批量写入书架条目，并写入阅读进度（仅当备份时间不早于库中进度时覆盖，避免进度回退）。
 * 备份包带章节序号与上游章节内首行字符索引（durChapterPos）；后者单独保存在 `dur_chapter_pos`，不冒充本机正文偏移。
 *
 * **导入是合并，但不能盖掉用户已经做过的删除。** 备份里当然还留着删之前的书；以前这里
 * 只按 (sourceId, bookUrl) upsert，于是用户删掉的书会被一份旧备份悄悄复活 —— 用户看到的
 * 就是「删了还在书架上」。现在删除会立墓碑（`book_shelf_tombstone`，见 `removeBookshelf`），
 * 这里对墓碑内的条目直接跳过、单独计数（[LibraryImportResult.skippedDeleted]），由导入结果
 * 如实报给界面；用户主动加回同一本书时由 `saveBookshelf`/`switchBookshelf` 清墓碑。
 */
fun Database.importLibrary(entries: List<BackupShelfEntry>): LibraryImportResult =
    transaction { importLibraryOn(it, entries) }

/** [importLibrary] 的**事务内实现**：只落库、不开事务（见 [importRssSourcesOn]）。 */
internal fun Database.importLibraryOn(db: java.sql.Connection, entries: List<BackupShelfEntry>): LibraryImportResult {
    if (entries.isEmpty()) return LibraryImportResult(0, 0, 0)
    val now = System.currentTimeMillis()
    var imported = 0
    var updated = 0
    var skippedDeleted = 0
    var progressApplied = 0
    // 墓碑在同一个写事务里读：导入与删除不会交错出"刚删的书又被这次导入插回去"。
    val tombstoned = db.prepareStatement("select source_id, book_url from book_shelf_tombstone").use { query ->
        query.executeQuery().use { rs ->
            buildSet { while (rs.next()) add(rs.getString(1) to rs.getString(2)) }
        }
    }
    db.prepareStatement("select 1 from book_shelf where book_url = ?").use { existing ->
        db.prepareStatement("""
            insert into book_shelf(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at,completed,alternate_sources,group_id)
            values(?,?,?,?,?,?,null,?,?,null,?)
            on conflict(book_url) do update set
              name=excluded.name, author=excluded.author, toc_url=excluded.toc_url,
              cover_url=coalesce(excluded.cover_url,book_shelf.cover_url),
              last_read_at=excluded.last_read_at, completed=excluded.completed
        """.trimIndent()).use { save ->
            entries.forEach { entry ->
                // 用户删过的书：跳过落架，也不恢复它的进度（下面的 progressed 同样排除）。
                if ((entry.sourceId to entry.bookUrl) in tombstoned) { skippedDeleted++; return@forEach }
                existing.setString(1, entry.bookUrl)
                if (existing.executeQuery().use { it.next() }) updated++ else imported++
                save.setString(1, entry.sourceId); save.setString(2, entry.bookUrl); save.setString(3, entry.name)
                save.setString(4, entry.author.orEmpty()); save.setString(5, entry.tocUrl); save.setString(6, entry.coverUrl)
                save.setLong(7, if (entry.readAt > 0) entry.readAt else now)
                save.setInt(8, if (entry.completed) 1 else 0)
                // 组号只在"新书进架"时生效（on conflict 那串里没有它）：
                // 已在架的书保留本机分组，理由与书源 enabled 一样 —— 本机策展不被备份冲掉。
                save.setLong(9, entry.groupId)
                save.addBatch()
                // 备份里带回来的书同样要进统一身份表；幂等，重复导入不堆作品。
                ContentIdentityMigration.ensureIdentity(db, entry.sourceId, entry.bookUrl, entry.name, entry.author)
            }
            save.executeBatch()
        }
    }
    val progressed = entries.filter { it.chapterIndex > 0 && (it.sourceId to it.bookUrl) !in tombstoned }
    var anchorsReset = 0
    if (progressed.isNotEmpty()) {
        // 备份不带段落锚点与校验值，导入时这两个本机字段会被清空。**先数清楚清掉了几条**：
        // 以前这一步是静默的，用户只知道「进度导入了」，不知道落点被降级成章行首了。
        db.prepareStatement(
            "select count(*) from reading_progress where source_id=? and book_url=? and paragraph_anchor is not null and updated_at <= ?",
        ).use { count ->
            progressed.forEach { entry ->
                count.setString(1, entry.sourceId); count.setString(2, entry.bookUrl)
                // 只数「这次真的会被覆盖」的行：老备份不覆盖新进度（下面 where 子句），
                // 那种情况下锚点根本不会被清，数进去等于谎报。
                count.setLong(3, if (entry.readAt > 0) entry.readAt else now)
                count.executeQuery().use { rs -> if (rs.next()) anchorsReset += rs.getInt(1) }
            }
        }
        // 备份只带章序号 + 上游章节内首行字符索引（durChapterPos），不带本机正文偏移、段落锚点或内容校验值。
        // durChapterPos 原样落到独立列；本机 char_offset 没有可换算的等价物，先落在章首（0），
        // 不能用上游页坐标冒充。清空旧锚点同理：留给它只会指向旧内容。
        db.prepareStatement("""
            insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset,dur_chapter_pos,updated_at)
            values(?,?,?,?,0,0,?,?)
            on conflict(source_id,book_url) do update set
              chapter_url=excluded.chapter_url, chapter_index=excluded.chapter_index,
              scroll_position=excluded.scroll_position, char_offset=excluded.char_offset,
              dur_chapter_pos=excluded.dur_chapter_pos,
              paragraph_anchor=null, position_checksum=null, updated_at=excluded.updated_at
            where excluded.updated_at >= reading_progress.updated_at
        """.trimIndent()).use { stmt ->
            progressed.forEach { entry ->
                stmt.setString(1, entry.sourceId); stmt.setString(2, entry.bookUrl); stmt.setString(3, "")
                stmt.setInt(4, entry.chapterIndex); stmt.setInt(5, entry.chapterPos)
                stmt.setLong(6, if (entry.readAt > 0) entry.readAt else now)
                stmt.addBatch()
            }
            progressApplied = stmt.executeBatch().sum()
        }
    }
    return LibraryImportResult(imported, updated, progressApplied, skippedDeleted, anchorsReset = anchorsReset)
}
