package io.legado.data

import io.legado.model.BackupShelfEntry
import io.legado.model.BackupSubscriptionEntry
import io.legado.model.BookGroupImportEntry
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
 * 备份导入：批量写入书架条目，并写入阅读进度（仅当备份时间不早于库中进度时覆盖，避免进度回退）。
 * 备份包只带章节序号与字符偏移，因此 [BackupShelfEntry.chapterIndex] 之外的定位信息不落库。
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
    db.prepareStatement("select 1 from book_shelf where source_id = ? and book_url = ?").use { existing ->
        db.prepareStatement("""
            insert into book_shelf(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at,completed,alternate_sources,group_id)
            values(?,?,?,?,?,?,null,?,?,null,?)
            on conflict(source_id,book_url) do update set
              name=excluded.name, author=excluded.author, toc_url=excluded.toc_url,
              cover_url=coalesce(excluded.cover_url,book_shelf.cover_url),
              last_read_at=excluded.last_read_at, completed=excluded.completed
        """.trimIndent()).use { save ->
            entries.forEach { entry ->
                // 用户删过的书：跳过落架，也不恢复它的进度（下面的 progressed 同样排除）。
                if ((entry.sourceId to entry.bookUrl) in tombstoned) { skippedDeleted++; return@forEach }
                existing.setString(1, entry.sourceId); existing.setString(2, entry.bookUrl)
                if (existing.executeQuery().use { it.next() }) updated++ else imported++
                save.setString(1, entry.sourceId); save.setString(2, entry.bookUrl); save.setString(3, entry.name)
                save.setString(4, entry.author); save.setString(5, entry.tocUrl); save.setString(6, entry.coverUrl)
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
        // 备份只带章序号 + 章内字符偏移（durChapterPos），不带段落锚点与内容校验值。
        // 备份进度更新时把这两个本机字段清空：留着旧锚点会指向旧内容，恢复后反而落错行。
        db.prepareStatement("""
            insert into reading_progress(source_id,book_url,chapter_url,chapter_index,scroll_position,char_offset,updated_at)
            values(?,?,?,?,0,?,?)
            on conflict(source_id,book_url) do update set
              chapter_url=excluded.chapter_url, chapter_index=excluded.chapter_index,
              scroll_position=excluded.scroll_position, char_offset=excluded.char_offset,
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
