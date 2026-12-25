package io.legado.data

import io.legado.model.BookGroup
import java.sql.Connection

/**
 * `Database` 的书架分组面 —— 对应上游 `data/entities/BookGroup.kt` + `data/dao/BookGroupDao.kt`
 * 那一个实体。原先这几个函数混在 `BookDao.kt`（原 `Bookshelf.kt`）里，按上游实体边界拆出来。
 *
 * 分工判据：**只碰 `book_group` 表的**（建组、删组、列组）在这里；**改 `book_shelf.group_id` 的**
 * （`assignBookGroup` / `batchUpdateBookshelfGroup` / 墓碑与换源时的分组保全）仍留在 `BookDao.kt`，
 * 因为它们的主语是书架行而不是组。
 * 写成同包扩展函数：调用点 `database.foo()` 与成员写法逐字一致。
 */

/** 分组列表带每组本数。「未分组」不是一条组记录，是 `group_id = 0` 那一档，界面自己给。 */
fun Database.listBookGroups(): List<BookGroup> = connect { db ->
    db.prepareStatement("""select g.group_id, g.name,
        (select count(*) from book_shelf s where s.group_id = g.group_id) as book_count
        from book_group g order by g.sort_order, g.name collate nocase""").use { query ->
        query.executeQuery().use { rs -> buildList { while (rs.next()) add(BookGroup(rs.getLong(1), rs.getString(2), rs.getInt(3))) } }
    }
}

fun Database.createBookGroup(name: String): BookGroup {
    val trimmed = name.trim()
    require(trimmed.isNotEmpty()) { "分组名不能为空" }
    require(trimmed.length <= 24) { "分组名最长 24 字" }
    return write { db ->
        db.prepareStatement("select group_id from book_group where name = ? collate nocase").use { find ->
            find.setString(1, trimmed)
            find.executeQuery().use { rs ->
                if (rs.next()) return@write BookGroup(rs.getLong(1), trimmed, countBooksInGroup(db, rs.getLong(1)))
            }
        }
        val id = db.prepareStatement("select coalesce(max(group_id), 0) + 1 from book_group").use { q ->
            q.executeQuery().use { rs -> rs.next(); rs.getLong(1) }
        }
        db.prepareStatement("insert into book_group(group_id, name, sort_order, created_at) values(?,?,?,?)").use {
            it.setLong(1, id); it.setString(2, trimmed); it.setInt(3, id.toInt()); it.setLong(4, System.currentTimeMillis())
            it.executeUpdate()
        }
        BookGroup(id, trimmed, 0)
    }
}

/** 删组不删书：组里的书回到「未分组」。 */
fun Database.deleteBookGroup(groupId: Long): Boolean = write { db ->
    if (groupId == 0L) return@write false
    val removed = db.prepareStatement("delete from book_group where group_id=?").use { it.setLong(1, groupId); it.executeUpdate() } == 1
    if (removed) db.prepareStatement("update book_shelf set group_id=0 where group_id=?").use { it.setLong(1, groupId); it.executeUpdate() }
    removed
}

internal fun Database.bookGroupExists(db: Connection, groupId: Long): Boolean =
    db.prepareStatement("select 1 from book_group where group_id=?").use { it.setLong(1, groupId); it.executeQuery().next() }

private fun Database.countBooksInGroup(db: Connection, groupId: Long): Int =
    db.prepareStatement("select count(*) from book_shelf where group_id=?").use { it.setLong(1, groupId); it.executeQuery().use { rs -> rs.next(); rs.getInt(1) } }
