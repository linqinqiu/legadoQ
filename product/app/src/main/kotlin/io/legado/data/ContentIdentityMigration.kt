package io.legado.data

import java.sql.Connection
import java.util.UUID

/**
 * 统一内容身份（Work / ContentItem / SourceEntry / LocalAsset）的叠加层。
 *
 * 设计见 docs/DATA_ARCHITECTURE.md。核心约束：
 * 1. 只增不改——新建 4 张表并从 book_shelf 回填，现有 21 张表一行不改、一列不加。
 * 2. work_id 是稳定 UUID，不由书名派生；v2 曾按书名/作者自动分组，v3 起拆回每个来源独立作品。
 * 3. 幂等——source_entry 主键 + content_item unique(work_id,kind,locator_key) 保证重跑不重复。
 * 4. source_entry 保留 (source_id, book_url) 作为新旧模型桥：现有代码按该二元组读写，不受影响。
 *
 * 合并/拆分是**显式、事务性**操作（[mergeWork]/[splitContent]），绝不自动触发——
 * 同名不等于同作品，自动合并会不可逆地破坏用户的整理意图。
 */
object ContentIdentityMigration {

    internal val TABLES = listOf("work", "content_item", "source_entry", "local_asset")

    private val CREATE_SQL = """
        create table if not exists work (
          work_id text primary key, title text not null, author text,
          created_at integer not null, updated_at integer not null
        );
        create index if not exists idx_work_title on work(title collate nocase);
        create table if not exists content_item (
          content_id text primary key, work_id text not null references work(work_id),
          kind text not null, locator_key text, created_at integer not null,
          unique (work_id, kind, locator_key)
        );
        create index if not exists idx_content_work on content_item(work_id);
        create table if not exists source_entry (
          source_id text not null, book_url text not null,
          content_id text not null references content_item(content_id),
          primary key (source_id, book_url)
        );
        create table if not exists local_asset (
          asset_id text primary key, content_id text not null references content_item(content_id),
          file_path text not null, file_hash text, size_bytes integer, updated_at integer not null
        );
        create index if not exists idx_asset_path on local_asset(file_path);
    """.trimIndent()

    /** v2 迁移体：建表 + 从 book_shelf 回填。必须在写事务内调用。 */
    fun migrate(db: Connection) {
        db.createStatement().use { it.executeUpdate(CREATE_SQL) }
        val rows = buildList {
            db.createStatement().use { st ->
                st.executeQuery("select source_id, book_url, name, author from book_shelf").use { rs ->
                    while (rs.next()) add(ShelfRow(rs.getString(1), rs.getString(2), rs.getString(3) ?: "", rs.getString(4)))
                }
            }
        }
        rows.forEach { row ->
            val already = db.prepareStatement("select 1 from source_entry where source_id=? and book_url=?").use { st ->
                st.setString(1, row.sourceId); st.setString(2, row.bookUrl)
                st.executeQuery().use { it.next() }
            }
            if (already) return@forEach
            val workId = findOrCreateWork(db, row.name, row.author)
            val contentId = UUID.randomUUID().toString()
            db.prepareStatement(
                "insert into content_item(content_id,work_id,kind,locator_key,created_at) values(?,?,'online',?,?)",
            ).use { st ->
                st.setString(1, contentId); st.setString(2, workId)
                st.setString(3, "${row.sourceId}|${row.bookUrl}")
                st.setLong(4, System.currentTimeMillis()); st.executeUpdate()
            }
            db.prepareStatement("insert into source_entry(source_id,book_url,content_id) values(?,?,?)").use { st ->
                st.setString(1, row.sourceId); st.setString(2, row.bookUrl)
                st.setString(3, contentId); st.executeUpdate()
            }
        }
    }

    /**
     * v3 修复：把 v2 按 (title, author) 自动归并到一起的内容重新拆成独立作品。
     * 保留每个 work 的第一条 content_item，其余内容新建 work 后只改 work_id；
     * content_id / source_entry / locator_key 一律不动。必须在写事务内调用。
     */
    fun repairAutomaticMerges(db: Connection) {
        val mergedWorkIds = buildList {
            db.createStatement().use { st ->
                st.executeQuery(
                    """select work_id from content_item
                       group by work_id having count(*) > 1
                       order by work_id""",
                ).use { rs -> while (rs.next()) add(rs.getString(1)) }
            }
        }
        mergedWorkIds.forEach { workId ->
            val contentIds = db.prepareStatement(
                "select content_id from content_item where work_id=? order by created_at, content_id",
            ).use { st ->
                st.setString(1, workId)
                st.executeQuery().use { rs -> buildList { while (rs.next()) add(rs.getString(1)) } }
            }
            contentIds.drop(1).forEach { contentId ->
                val (title, author) = db.prepareStatement(
                    """select bs.name, bs.author
                       from source_entry se join book_shelf bs
                         on bs.source_id=se.source_id and bs.book_url=se.book_url
                       where se.content_id=?""",
                ).use { st ->
                    st.setString(1, contentId)
                    st.executeQuery().use { rs ->
                        if (rs.next()) (rs.getString(1) ?: "未命名") to rs.getString(2)
                        else ("未命名" to null)
                    }
                }
                val now = System.currentTimeMillis()
                val newWorkId = UUID.randomUUID().toString()
                db.prepareStatement("insert into work(work_id,title,author,created_at,updated_at) values(?,?,?,?,?)").use { st ->
                    st.setString(1, newWorkId); st.setString(2, title); st.setString(3, author)
                    st.setLong(4, now); st.setLong(5, now); st.executeUpdate()
                }
                db.prepareStatement("update content_item set work_id=? where content_id=?").use { st ->
                    st.setString(1, newWorkId); st.setString(2, contentId); st.executeUpdate()
                }
            }
        }
    }

    private data class ShelfRow(val sourceId: String, val bookUrl: String, val name: String, val author: String?)

    /** 按 (title, author) 找已有 work，没有就建；author 用 coalesce 处理 null。 */
    private fun findOrCreateWork(db: Connection, title: String, author: String?): String {
        db.prepareStatement(
            "select work_id from work where title = ? and coalesce(author,'') = coalesce(?, '')",
        ).use { st ->
            st.setString(1, title); st.setString(2, author)
            st.executeQuery().use { rs -> if (rs.next()) return rs.getString(1) }
        }
        val id = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        db.prepareStatement("insert into work(work_id,title,author,created_at,updated_at) values(?,?,?,?,?)").use { st ->
            st.setString(1, id); st.setString(2, title); st.setString(3, author)
            st.setLong(4, now); st.setLong(5, now); st.executeUpdate()
        }
        return id
    }

    /** 桥接查询：现有 (source_id, book_url) → 稳定 work_id；未迁移/无映射返回 null。 */
    fun workIdOf(db: Connection, sourceId: String, bookUrl: String): String? =
        db.prepareStatement(
            """select ci.work_id from source_entry se
               join content_item ci on se.content_id = ci.content_id
               where se.source_id = ? and se.book_url = ?""",
        ).use { st ->
            st.setString(1, sourceId); st.setString(2, bookUrl)
            st.executeQuery().use { if (it.next()) it.getString(1) else null }
        }

    /**
     * 显式合并两个作品：把 [fromWorkId] 下所有 content_item 重指到 [intoWorkId]，删除空源 work。
     * 事务性；source_entry 桥不动（content_id 不变），因此现有按 (source_id, book_url) 的读写完全不受影响。
     * 返回是否被合并（任一 work 不存在或两者相同返回 false）——目标不存在时必须拒绝，
     * 否则 content_item 会指向一个没有 work 行的孤儿作品。
     */
    fun mergeWork(db: Connection, fromWorkId: String, intoWorkId: String): Boolean {
        if (fromWorkId == intoWorkId) return false
        val (fromExists, intoExists) = db.prepareStatement("select work_id from work where work_id in (?, ?)").use { st ->
            st.setString(1, fromWorkId); st.setString(2, intoWorkId)
            st.executeQuery().use { rs ->
                var from = false
                var into = false
                while (rs.next()) {
                    when (rs.getString(1)) {
                        fromWorkId -> from = true
                        intoWorkId -> into = true
                    }
                }
                from to into
            }
        }
        if (!fromExists || !intoExists) return false
        db.prepareStatement("update content_item set work_id = ? where work_id = ?").use { st ->
            st.setString(1, intoWorkId); st.setString(2, fromWorkId); st.executeUpdate()
        }
        db.prepareStatement("delete from work where work_id = ?").use { st ->
            st.setString(1, fromWorkId); st.executeUpdate()
        }
        return true
    }

    /**
     * 显式拆分：把 [contentId] 移到一个新建的 work（title/author 取自该内容关联的书架行，best-effort）。
     * 事务性；返回新 work_id，内容不存在返回 null。
     */
    fun splitContent(db: Connection, contentId: String): String? {
        val source = db.prepareStatement(
            """select ci.work_id, se.source_id, se.book_url
               from content_item ci left join source_entry se on se.content_id = ci.content_id
               where ci.content_id = ?""",
        ).use { st ->
            st.setString(1, contentId)
            st.executeQuery().use { if (it.next()) Triple(it.getString(1), it.getString(2), it.getString(3)) else null }
        } ?: return null
        val (_, sourceId, bookUrl) = source
        val title: String
        val author: String?
        if (sourceId != null && bookUrl != null) {
            val shelf = db.prepareStatement("select name, author from book_shelf where source_id=? and book_url=?").use { st ->
                st.setString(1, sourceId); st.setString(2, bookUrl)
                st.executeQuery().use { if (it.next()) it.getString(1) to it.getString(2) else ("未命名" to null) }
            }
            title = shelf.first ?: "未命名"; author = shelf.second
        } else {
            title = "未命名"; author = null
        }
        val now = System.currentTimeMillis()
        val newId = UUID.randomUUID().toString()
        db.prepareStatement("insert into work(work_id,title,author,created_at,updated_at) values(?,?,?,?,?)").use { st ->
            st.setString(1, newId); st.setString(2, title); st.setString(3, author)
            st.setLong(4, now); st.setLong(5, now); st.executeUpdate()
        }
        db.prepareStatement("update content_item set work_id = ?, locator_key = null where content_id = ?").use { st ->
            st.setString(1, newId); st.setString(2, contentId); st.executeUpdate()
        }
        return newId
    }
}
