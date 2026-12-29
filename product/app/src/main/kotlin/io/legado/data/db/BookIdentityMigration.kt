package io.legado.data.db

import java.security.MessageDigest
import java.sql.Connection

/**
 * v7：让书架身份与官方 Legado 的约束对齐，同时保留官方 durChapterPos（章节内首行字符索引）。
 *
 * - `book_shelf.book_url` 成为主键，`(name, author)` 唯一；`author` 由可空归一为非空。
 * - 为兼容仓库现有的 `on conflict(source_id, book_url)` 语句，重建表时保留这个唯一约束。
 * - 上游 `Book.durChapterPos` 落在独立的 `reading_progress.dur_chapter_pos` 列，
 *   绝不写进本机 `char_offset`；它和本机阅读位置不是同一坐标系。
 *
 * 迁移前先只读扫描冲突。发现重复身份时不执行任何 DDL，抛出带脱敏样本的异常，由调用方事务回滚。
 */
object BookIdentityMigration {

    const val VERSION = 7

    private const val NEW_TABLE = "book_shelf_identity_v7"
    private const val SAMPLE_LIMIT = 5

    data class Sample(val kind: String, val fingerprint: String, val rows: Int)

    data class ConflictReport(
        val duplicateBookUrlGroups: Int,
        val duplicateBookUrlRows: Int,
        val duplicateNameAuthorGroups: Int,
        val duplicateNameAuthorRows: Int,
        val samples: List<Sample>,
    ) {
        val hasConflicts: Boolean
            get() = duplicateBookUrlGroups > 0 || duplicateNameAuthorGroups > 0

        /** 只含计数与哈希指纹，不含书名、作者或 URL 明文。 */
        fun maskedSamples(): String = samples.joinToString(prefix = "[", postfix = "]") {
            "${it.kind}:${it.fingerprint}×${it.rows}"
        }
    }

    class ConflictException(val report: ConflictReport) : IllegalStateException(
        "book_shelf 身份冲突：bookUrl 重复 ${report.duplicateBookUrlGroups} 组/" +
            "${report.duplicateBookUrlRows} 行，(name,author) 重复 " +
            "${report.duplicateNameAuthorGroups} 组/${report.duplicateNameAuthorRows} 行；" +
            "v7 迁移已中止，v7 DDL 未执行。脱敏样本：${report.maskedSamples()}",
    )

    /** 只读扫描：只能看原表，不能改表。 */
    fun report(db: Connection): ConflictReport {
        val urlGroups = groupStats(
            db,
            "select book_url, count(*) c from book_shelf group by book_url having c > 1",
        )
        val nameGroups = groupStats(
            db,
            "select name, coalesce(author, ''), count(*) c from book_shelf " +
                "group by name, coalesce(author, '') having c > 1",
        )
        val samples = mutableListOf<Sample>()
        db.createStatement().use { st ->
            st.executeQuery(
                "select book_url, count(*) c from book_shelf group by book_url having c > 1 " +
                    "order by c desc, book_url limit $SAMPLE_LIMIT",
            ).use { rs ->
                while (rs.next()) {
                    samples += Sample("bookUrl", fingerprint("url", rs.getString(1)), rs.getInt(2))
                }
            }
            st.executeQuery(
                "select name, coalesce(author, ''), count(*) c from book_shelf " +
                    "group by name, coalesce(author, '') having c > 1 " +
                    "order by c desc, name, 2 limit $SAMPLE_LIMIT",
            ).use { rs ->
                while (rs.next()) {
                    samples += Sample(
                        "nameAuthor",
                        fingerprint("nameAuthor", "${rs.getString(1)}\u0000${rs.getString(2)}"),
                        rs.getInt(3),
                    )
                }
            }
        }
        return ConflictReport(
            duplicateBookUrlGroups = urlGroups.first,
            duplicateBookUrlRows = urlGroups.second,
            duplicateNameAuthorGroups = nameGroups.first,
            duplicateNameAuthorRows = nameGroups.second,
            samples = samples,
        )
    }

    /** 必须在调用方事务内执行；失败由事务整体回滚，user_version 不前进。 */
    fun migrate(db: Connection) {
        // 先只读预检。这里是任何 DDL 之前唯一的安全闸门。
        val conflicts = report(db)
        if (conflicts.hasConflicts) throw ConflictException(conflicts)

        if ("dur_chapter_pos" !in tableInfo(db, "reading_progress").map { it.name }) {
            db.createStatement().use { it.executeUpdate("alter table reading_progress add column dur_chapter_pos integer") }
        }

        if (isIdentityShape(db)) {
            db.createStatement().use {
                it.executeUpdate(
                    "create index if not exists book_shelf_last_read_idx on book_shelf(last_read_at desc)",
                )
            }
            return
        }
        rebuildBookShelf(db)
    }

    private fun rebuildBookShelf(db: Connection) {
        val existing = tableInfo(db, "book_shelf").map { it.name }.toSet()
        val before = count(db, "book_shelf")
        db.createStatement().use {
            it.executeUpdate("drop table if exists $NEW_TABLE")
            it.executeUpdate(
                """
                create table $NEW_TABLE (
                  source_id text not null,
                  book_url text not null primary key,
                  name text not null,
                  author text not null,
                  toc_url text not null,
                  cover_url text,
                  cover_key text,
                  last_read_at integer not null,
                  completed integer not null default 0,
                  alternate_sources text,
                  group_id integer not null default 0,
                  toc_rule text,
                  sort_order integer,
                  unique (source_id, book_url),
                  unique (name, author)
                )
                """.trimIndent(),
            )
            val source = if ("source_id" in existing) "source_id" else "''"
            val url = if ("book_url" in existing) "book_url" else "''"
            val select = listOf(
                source,
                url,
                if ("name" in existing) "name" else "''",
                if ("author" in existing) "coalesce(author, '')" else "''",
                if ("toc_url" in existing) "coalesce(toc_url, $url)" else url,
                if ("cover_url" in existing) "cover_url" else "null",
                if ("cover_key" in existing) "cover_key" else "null",
                if ("last_read_at" in existing) "coalesce(last_read_at, 0)" else "0",
                if ("completed" in existing) "coalesce(completed, 0)" else "0",
                if ("alternate_sources" in existing) "alternate_sources" else "null",
                if ("group_id" in existing) "coalesce(group_id, 0)" else "0",
                if ("toc_rule" in existing) "toc_rule" else "null",
                if ("sort_order" in existing) "sort_order" else "null",
            )
            it.executeUpdate(
                "insert into $NEW_TABLE(source_id,book_url,name,author,toc_url,cover_url,cover_key,last_read_at," +
                    "completed,alternate_sources,group_id,toc_rule,sort_order) select ${select.joinToString(",")} from book_shelf",
            )
            val afterCopy = count(db, NEW_TABLE)
            check(afterCopy == before) { "book_shelf 迁移行数不一致：迁移前 $before，复制后 $afterCopy，已回滚" }
            it.executeUpdate("drop table book_shelf")
            it.executeUpdate("alter table $NEW_TABLE rename to book_shelf")
            it.executeUpdate("create index if not exists book_shelf_last_read_idx on book_shelf(last_read_at desc)")
        }
    }

    private data class ColumnInfo(val name: String, val notNull: Boolean, val pk: Int)

    private fun tableInfo(db: Connection, table: String): List<ColumnInfo> =
        db.createStatement().use { st ->
            st.executeQuery("pragma table_info($table)").use { rs ->
                buildList {
                    while (rs.next()) {
                        add(ColumnInfo(rs.getString("name"), rs.getInt("notnull") != 0, rs.getInt("pk")))
                    }
                }
            }
        }

    private fun isIdentityShape(db: Connection): Boolean {
        val info = tableInfo(db, "book_shelf")
        val pk = info.filter { it.pk > 0 }.sortedBy { it.pk }.map { it.name }
        val author = info.firstOrNull { it.name == "author" }
        return pk == listOf("book_url") && author?.notNull == true
    }

    private fun count(db: Connection, table: String): Long =
        db.createStatement().use { st ->
            st.executeQuery("select count(*) from $table").use { rs -> if (rs.next()) rs.getLong(1) else 0L }
        }

    private fun groupStats(db: Connection, sql: String): Pair<Int, Int> =
        db.createStatement().use { st ->
            st.executeQuery("select count(*), coalesce(sum(c), 0) from ($sql)").use { rs ->
                if (rs.next()) rs.getInt(1) to rs.getInt(2) else 0 to 0
            }
        }

    private fun fingerprint(kind: String, value: String): String =
        MessageDigest.getInstance("SHA-256").digest("$kind:$value".toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }.take(12)
}
