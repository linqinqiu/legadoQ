package io.legado.data.db

import io.legado.data.cookieBucket
import io.legado.data.parseCookieString
import io.legado.data.readTocChapters
import kotlinx.serialization.json.Json
import kotlin.collections.buildSet
import kotlin.collections.linkedMapOf
import java.sql.Connection
import java.util.Base64

/**
 * 数据库迁移：从 `Database.kt.initialize()` 拆出。
 *
 * 职责：旧库缺列补列、旧表折叠（cookie_jar → cookie）。
 * 所有迁移在 `initialize()` 之后执行，确保表已存在。
 */
object Migration {

    /** 折叠旧的 `source_login_state.cookie_jar` 进全局 `cookie` 表。 */
    fun migrateLegacyCookieJars(db: Connection) {
        val rows = db.prepareStatement("select source_id, cookie_jar from source_login_state where cookie_jar is not null and cookie_jar <> ''").use { stmt ->
            stmt.executeQuery().use { rs ->
                generateSequence { if (rs.next()) (rs.getString(2) ?: "") else null }.toList()
            }
        }
        if (rows.isEmpty()) return
        val folded = linkedMapOf<String, String>()
        rows.forEach { jarJson ->
            val jar = runCatching { Json.decodeFromString<Map<String, String>>(jarJson) }.getOrNull() ?: return@forEach
            jar.forEach { (host, value) ->
                if (host.isBlank() || value.isBlank()) return@forEach
                val bucket = cookieBucket(host)
                val merged = linkedMapOf<String, String>()
                folded[bucket]?.let { merged.putAll(parseCookieString(it)) }
                merged.putAll(parseCookieString(value))
                folded[bucket] = merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
            }
        }
        if (folded.isNotEmpty()) {
            db.prepareStatement("""
                insert into cookie(url, cookie, updated_at) values(?, ?, ?)
                on conflict(url) do update set cookie=excluded.cookie, updated_at=excluded.updated_at
            """).use { stmt ->
                folded.forEach { (bucket, value) ->
                    stmt.setString(1, bucket)
                    stmt.setString(2, value)
                    stmt.setLong(3, System.currentTimeMillis())
                    stmt.addBatch()
                }
                stmt.executeBatch()
            }
        }
        db.prepareStatement("update source_login_state set cookie_jar = null where cookie_jar is not null").use { it.executeUpdate() }
    }

    /** 补 `reading_progress` 缺失列。 */
    fun migrateReadingProgress(db: Connection) {
        val columns = db.createStatement().use { statement ->
            statement.executeQuery("pragma table_info(reading_progress)").use { result ->
                buildSet { while (result.next()) add(result.getString("name")) }
            }
        }
        if ("scroll_position" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column scroll_position real not null default 0") }
        }
        if ("char_offset" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column char_offset integer not null default 0") }
        }
        if ("paragraph_anchor" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column paragraph_anchor text") }
        }
        if ("position_version" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column position_version integer not null default 1") }
        }
        if ("position_checksum" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column position_checksum text") }
        }
        if ("position_epoch" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column position_epoch integer not null default 0") }
        }
    }

    /** 补 `book_shelf` 缺失列。 */
    fun migrateBookshelf(db: Connection) {
        val columns = db.createStatement().use { statement -> statement.executeQuery("pragma table_info(book_shelf)").use { rs -> buildSet { while (rs.next()) add(rs.getString("name")) } } }
        if ("completed" !in columns) db.createStatement().use { it.executeUpdate("alter table book_shelf add column completed integer not null default 0") }
        if ("alternate_sources" !in columns) db.createStatement().use { it.executeUpdate("alter table book_shelf add column alternate_sources text") }
        if ("group_id" !in columns) db.createStatement().use { it.executeUpdate("alter table book_shelf add column group_id integer not null default 0") }
        if ("toc_rule" !in columns) db.createStatement().use { it.executeUpdate("alter table book_shelf add column toc_rule text") }
        if ("sort_order" !in columns) db.createStatement().use { it.executeUpdate("alter table book_shelf add column sort_order integer") }
    }

    /** 补 `source` 缺失列并回填 has_login。 */
    fun migrateSourceTable(db: Connection) {
        val columns = db.createStatement().use { statement ->
            statement.executeQuery("pragma table_info(source)").use { rs ->
                buildSet { while (rs.next()) add(rs.getString("name")) }
            }
        }
        if ("has_login" !in columns) {
            db.createStatement().use {
                it.executeUpdate("alter table source add column has_login integer not null default 0")
            }
        }
        if ("sort_order" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table source add column sort_order integer") }
        }
        db.createStatement().use {
            // 模式里**不能**带反斜杠：SQLite 的 LIKE 不把 `\` 当转义符，`%\"loginUrl\"%` 找的是
            // 字面量 `\"loginUrl\"`，而 payload 存的是原始 JSON（`{"loginUrl":…}`，没有反斜杠）。
            // 老写法一个都匹配不上，等于这条回填从来没生效过 —— `MigrationTest` 里那条用例盯着它。
            it.executeUpdate("update source set has_login = 1 where (payload like '%\"loginUi\"%' or payload like '%\"loginUrl\"%' or payload like '%\"loginCheckJs\"%') and (has_login is null or has_login = 0)")
        }
        /*
         * `has_rules`：这条源有没有任何可执行的规则。
         *
         * SQL 表达不了"规则对象里任意一个键非空"，只能逐行判一次 —— 所以只在**加列这一次**回填，
         * 之后由写入路径（导入 / 保存）自己维护。5,600 行实测约 0.1 秒，一次性成本。
         */
        if ("has_rules" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table source add column has_rules integer not null default 1") }
            val rows = mutableListOf<Pair<String, Boolean>>()
            db.createStatement().use { statement ->
                statement.executeQuery("select id, payload from source").use { rs ->
                    while (rs.next()) rows += rs.getString(1) to io.legado.source.SourceCodec.hasRules(rs.getString(2))
                }
            }
            db.prepareStatement("update source set has_rules = ? where id = ?").use { update ->
                rows.forEach { (id, hasRules) ->
                    update.setInt(1, if (hasRules) 1 else 0)
                    update.setString(2, id)
                    update.addBatch()
                }
                update.executeBatch()
            }
        }
    }

    /** 补 `book_note` 缺失列。 */
    fun migrateBookNote(db: Connection) {
        val columns = db.createStatement().use { statement ->
            statement.executeQuery("pragma table_info(book_note)").use { rs ->
                buildSet { while (rs.next()) add(rs.getString("name")) }
            }
        }
        if ("bookmark" !in columns) {
            db.createStatement().use {
                it.executeUpdate("alter table book_note add column bookmark integer not null default 0")
            }
        }
        if ("paragraph_anchor" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_note add column paragraph_anchor text") }
        }
        if ("position_version" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_note add column position_version integer not null default 1") }
        }
        if ("position_checksum" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_note add column position_checksum text") }
        }
    }

    /**
     * 补 `book_content_cache` 的三列：`chapter_index`（按目录回填）、`raw_content`、`content_version`。
     *
     * 后两列（T1）：原文是「改规则后不联网重算」的原料，版本用来判断缓存的正文是否过期。
     * 必须放在 `chapter_index` 的提前返回**之前** —— 老库早就有 chapter_index，不等就会永远补不上。
     * 补列时存 NULL：旧缓存没有原文，读取端原样返回，下次回源写入时带上。
     */
    fun migrateBookContentCache(db: Connection) {
        val columns = db.createStatement().use { statement ->
            statement.executeQuery("pragma table_info(book_content_cache)").use { rs ->
                buildSet { while (rs.next()) add(rs.getString("name")) }
            }
        }
        if (columns.isEmpty()) return
        if ("raw_content" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_content_cache add column raw_content text") }
        }
        if ("content_version" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_content_cache add column content_version text") }
        }
        if ("chapter_index" in columns) return
        db.createStatement().use {
            it.executeUpdate("alter table book_content_cache add column chapter_index integer not null default 0")
        }

        val books = buildList {
            db.createStatement().use { statement ->
                statement.executeQuery("select distinct source_id, book_url from book_content_cache").use { rs ->
                    while (rs.next()) add(rs.getString(1) to rs.getString(2))
                }
            }
        }
        if (books.isEmpty()) return
        db.prepareStatement(
            "update book_content_cache set chapter_index = ? where source_id = ? and book_url = ? and chapter_url = ?",
        ).use { update ->
            var pending = 0
            for ((sourceId, bookUrl) in books) {
                val indexByUrl = readTocChapters(db, sourceId, bookUrl)
                    ?.associate { it.url to it.index }
                    ?.takeIf { it.isNotEmpty() }
                    ?: continue
                db.prepareStatement(
                    "select chapter_url from book_content_cache where source_id = ? and book_url = ?",
                ).use { select ->
                    select.setString(1, sourceId)
                    select.setString(2, bookUrl)
                    select.executeQuery().use { rs ->
                        while (rs.next()) {
                            val url = rs.getString(1) ?: continue
                            val index = indexByUrl[url] ?: continue
                            update.setInt(1, index)
                            update.setString(2, sourceId)
                            update.setString(3, bookUrl)
                            update.setString(4, url)
                            update.addBatch()
                            pending++
                        }
                    }
                }
            }
            if (pending > 0) update.executeBatch()
        }
    }

    /**
     * v4：换源迁移（P0-1）。
     *
     * 两处只增不改的落地：
     * 1. `book_shelf_archive` —— 换源/删除前的旧书架行与进度快照留档，换源不再「物理删除且无痕」；
     * 2. `book_note.stale` —— 迁移过去的笔记在低置信度（MEDIUM/LOW）时标 1，界面据此提示「位置可能不准」。
     *
     * 不建外键、不建索引：归档只是低频查证，唯一查询是按 (source_id, book_url) 精确取，主键已覆盖。
     */
    fun migrateSourceSwitchArchive(db: Connection) {
        db.createStatement().use {
            it.executeUpdate(
                """
                create table if not exists book_shelf_archive (
                  source_id text not null, book_url text not null,
                  name text, author text, toc_url text, group_id integer,
                  archived_at integer not null,
                  reason text,
                  progress_json text,
                  note_count integer not null default 0,
                  primary key (source_id, book_url, archived_at)
                )
                """.trimIndent(),
            )
        }
        val columns = db.createStatement().use { statement ->
            statement.executeQuery("pragma table_info(book_note)").use { rs ->
                buildSet { while (rs.next()) add(rs.getString("name")) }
            }
        }
        if ("stale" !in columns) {
            db.createStatement().use { it.executeUpdate("alter table book_note add column stale integer not null default 0") }
        }
    }

    /** 读该书的目录章节（迁移用，不自己开连接）。 */
    private fun readTocChapters(db: Connection, sourceId: String, bookUrl: String): List<io.legado.model.Chapter>? =
        io.legado.data.readTocChapters(db, sourceId, bookUrl)
}
