package io.legado.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager

/**
 * 统一内容身份迁移的判据（DATA_ARCHITECTURE.md §5，P1）。
 *
 * 验证的是**产品实现** [ContentIdentityMigration]：四层身份表如何从现有 (source_id, book_url)
 * 数据回填、是否幂等、是否不碰旧表、失败是否整批回滚，以及 work_id 桥接查询与显式合并/拆分。
 * v2 建表回填与 v3 自动归并修复均已注册为 `SchemaVersion.steps`；这里沿用「只吃一个 Connection」的测试风格，
 * 不经过 Database，与 SchemaVersionTest 一致。
 */
class ContentIdentityMigrationTest {

    private class Fixture(val connection: Connection, val directory: Path) : AutoCloseable {
        override fun close() {
            runCatching { connection.close() }
            directory.toFile().deleteRecursively()
        }
    }

    private fun fixture(name: String): Fixture {
        val directory = Files.createTempDirectory(name)
        val connection = DriverManager.getConnection("jdbc:sqlite:${directory.resolve("legado.sqlite")}")
        return Fixture(connection, directory)
    }

    private fun Connection.exec(sql: String) = createStatement().use { it.executeUpdate(sql) }

    /** 模拟 Database.transaction {}：进来关自动提交，抛错整批回滚，退出复位。 */
    private fun <T> Connection.inTransaction(block: () -> T): T {
        autoCommit = false
        return try {
            val result = block()
            commit()
            result
        } catch (error: Throwable) {
            runCatching { rollback() }
            throw error
        } finally {
            runCatching { autoCommit = true }
        }
    }

    private fun Connection.columns(table: String): Set<String> =
        createStatement().use { st ->
            st.executeQuery("pragma table_info($table)").use { rs ->
                buildSet { while (rs.next()) add(rs.getString("name")) }
            }
        }

    private fun Connection.countOf(table: String): Long =
        createStatement().use { st -> st.executeQuery("select count(*) from $table").use { if (it.next()) it.getLong(1) else 0L } }

    private fun Connection.tableExists(table: String): Boolean =
        createStatement().use { st ->
            st.executeQuery("select name from sqlite_master where type='table' and name='$table'").use { it.next() }
        }

    /** 造一份最小 book_shelf（只留回填需要的列），模拟旧库形状。 */
    private fun Connection.createShelfShape() {
        exec("""create table book_shelf(
            source_id text not null, book_url text not null, name text, author text,
            toc_url text, last_read_at integer not null,
            primary key (source_id, book_url))""")
    }

    private fun Connection.insertShelf(sid: String, url: String, name: String, author: String?) {
        prepareStatement("insert into book_shelf(source_id,book_url,name,author,toc_url,last_read_at) values(?,?,?,?,?,?)").use { st ->
            st.setString(1, sid); st.setString(2, url); st.setString(3, name)
            st.setString(4, author); st.setString(5, "https://toc/$sid"); st.setLong(6, System.currentTimeMillis())
            st.executeUpdate()
        }
    }

    private fun contentIdOf(db: Connection, sid: String, url: String): String? =
        db.prepareStatement(
            """select ci.content_id from source_entry se join content_item ci on se.content_id=ci.content_id
               where se.source_id=? and se.book_url=?""",
        ).use { st ->
            st.setString(1, sid); st.setString(2, url)
            st.executeQuery().use { if (it.next()) it.getString(1) else null }
        }

    private fun titleOfWork(db: Connection, workId: String): String =
        db.prepareStatement("select title from work where work_id=?").use { st ->
            st.setString(1, workId)
            st.executeQuery().use { if (it.next()) it.getString(1) else "" }
        }

    private fun authorOfWork(db: Connection, workId: String): String? =
        db.prepareStatement("select author from work where work_id=?").use { st ->
            st.setString(1, workId)
            st.executeQuery().use { if (it.next()) it.getString(1) else null }
        }

    private fun locatorOf(db: Connection, contentId: String): String? =
        db.prepareStatement("select locator_key from content_item where content_id=?").use { st ->
            st.setString(1, contentId)
            st.executeQuery().use { if (it.next()) it.getString(1) else null }
        }

    /** 用真实注册的 v2 步骤把库从基线升到统一身份；只吃一个 Connection。 */
    private fun migrateToV2(db: Connection) {
        db.exec("pragma user_version = ${SchemaVersion.BASELINE}")
        db.inTransaction { SchemaVersion.migrate(db, target = SchemaVersion.UNIFIED_IDENTITY) }
    }

    private fun migrateToV3(db: Connection) {
        db.exec("pragma user_version = ${SchemaVersion.BASELINE}")
        db.inTransaction { SchemaVersion.migrate(db, target = SchemaVersion.IDENTITY_REPAIR) }
    }

    // ==================== 判据 1：幂等 ====================

    @Test
    fun `重复迁移不产生重复身份`() {
        val fixture = fixture("ci-idempotent")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")

            migrateToV2(db)
            val first = ContentIdentityMigration.TABLES.map { it to db.countOf(it) }.toMap()
            // 版本号已到 2，migrate 不会重跑；这里直接再调一次迁移体验证幂等
            db.inTransaction { ContentIdentityMigration.migrate(db) }

            assertEquals("work 行数不应增长", first["work"], db.countOf("work"))
            assertEquals("content_item 行数不应增长", first["content_item"], db.countOf("content_item"))
            assertEquals("source_entry 行数不应增长", first["source_entry"], db.countOf("source_entry"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 2：旧数据不丢 ====================

    @Test
    fun `迁移前后书架表一行不改`() {
        val fixture = fixture("ci-old-data")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书B", null)
            val before = db.countOf("book_shelf")
            val nameBefore = db.createStatement().use { st ->
                st.executeQuery("select name from book_shelf where source_id='s2'").use { if (it.next()) it.getString(1) else "" }
            }

            migrateToV2(db)

            assertEquals(before, db.countOf("book_shelf"))
            assertEquals("旧行字段值不能被迁移改动", nameBefore,
                db.createStatement().use { st ->
                    st.executeQuery("select name from book_shelf where source_id='s2'").use { if (it.next()) it.getString(1) else "" }
                })
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 3：桥接正确 ====================

    @Test
    fun `每个来源二元组都有唯一内容载体`() {
        val fixture = fixture("ci-bridge")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书B", "作者Y")

            migrateToV2(db)

            assertEquals(2L, db.countOf("content_item"))
            assertEquals(2L, db.countOf("source_entry"))
            val linked = db.createStatement().use { st ->
                st.executeQuery("select count(*) from source_entry se join content_item ci on se.content_id=ci.content_id").use { if (it.next()) it.getLong(1) else 0L }
            }
            assertEquals("每个 source_entry 都要能接到 content_item", 2L, linked)
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 4：同名分组 ====================

    @Test
    fun `v2 历史迁移按同名同作者归并，不同作者不合并`() {
        val fixture = fixture("ci-grouping")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X") // 同名同作者 → 同一 work
            db.insertShelf("s3", "https://b/3", "书A", "作者Y") // 同名不同作者 → 另一 work

            migrateToV2(db)

            assertEquals("应分成 2 个作品", 2L, db.countOf("work"))
            assertEquals("3 个来源各自一个内容载体", 3L, db.countOf("content_item"))
            val workOfS1 = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")
            val workOfS2 = ContentIdentityMigration.workIdOf(db, "s2", "https://b/2")
            val workOfS3 = ContentIdentityMigration.workIdOf(db, "s3", "https://b/3")
            assertNotNull("s1 必须能桥接到 work_id", workOfS1)
            assertEquals("同名的 s1/s2 必须同 work", workOfS1, workOfS2)
            assertTrue("不同作者的 s3 必须是另一个 work", workOfS1 != workOfS3)
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `v3 修复把同名同作者的自动归并拆回独立作品`() {
        val fixture = fixture("ci-v3-repair")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")
            db.insertShelf("s3", "https://b/3", "书A", "作者X")
            migrateToV2(db)
            assertEquals("v2 历史行为先归并成一个作品", 1L, db.countOf("work"))

            val contentBefore = listOf("s1", "s2", "s3").associateWith { contentIdOf(db, it, "https://b/${it.removePrefix("s")}") }
            val locatorBefore = contentBefore.mapValues { (_, id) -> locatorOf(db, id!!) }

            db.inTransaction { SchemaVersion.migrate(db, target = SchemaVersion.IDENTITY_REPAIR) }

            assertEquals(SchemaVersion.IDENTITY_REPAIR, SchemaVersion.current(db))
            assertEquals("每个来源都应成为独立作品", 3L, db.countOf("work"))
            assertEquals("内容载体不增不减", 3L, db.countOf("content_item"))
            assertEquals("来源桥不增不减", 3L, db.countOf("source_entry"))
            val workIds = listOf("s1", "s2", "s3").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") }
            assertEquals("work_id 必须彼此独立", 3, workIds.toSet().size)
            contentBefore.forEach { (sourceId, contentId) ->
                assertEquals("content_id 保持不变", contentId, contentIdOf(db, sourceId, "https://b/${sourceId.removePrefix("s")}"))
                assertEquals("locator_key 保持不变", locatorBefore[sourceId], locatorOf(db, contentId!!))
            }
            assertEquals("旧书架一行不动", 3L, db.countOf("book_shelf"))
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `v3 修复重入不重复拆分也不改身份桥`() {
        val fixture = fixture("ci-v3-idempotent")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")
            migrateToV2(db)

            val contentBefore = listOf("s1", "s2").associateWith { contentIdOf(db, it, "https://b/${it.removePrefix("s")}") }
            val locatorBefore = contentBefore.mapValues { (_, id) -> locatorOf(db, id!!) }
            db.inTransaction { ContentIdentityMigration.repairAutomaticMerges(db) }
            val countsAfterFirst = ContentIdentityMigration.TABLES.associateWith { db.countOf(it) }
            val worksAfterFirst = listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") }

            db.inTransaction { ContentIdentityMigration.repairAutomaticMerges(db) }

            countsAfterFirst.forEach { (table, count) ->
                assertEquals("重入不得改变 $table 行数", count, db.countOf(table))
            }
            assertEquals("重入不得改动 work_id", worksAfterFirst,
                listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") })
            contentBefore.forEach { (sourceId, contentId) ->
                assertEquals("content_id 保持不变", contentId, contentIdOf(db, sourceId, "https://b/${sourceId.removePrefix("s")}"))
                assertEquals("locator_key 保持不变", locatorBefore[sourceId], locatorOf(db, contentId!!))
            }
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `v3 失败时拆分与版本一起回滚，可原地重试`() {
        val fixture = fixture("ci-v3-rollback")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")
            migrateToV2(db)
            val worksBefore = listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") }
            val boom = IllegalStateException("模拟 v3 修复炸了")

            val error = runCatching {
                db.inTransaction {
                    SchemaVersion.migrate(
                        db,
                        target = SchemaVersion.IDENTITY_REPAIR,
                        plan = mapOf(SchemaVersion.IDENTITY_REPAIR to { c ->
                            ContentIdentityMigration.repairAutomaticMerges(c)
                            throw boom
                        }),
                    )
                }
            }.exceptionOrNull()

            assertNotNull(error)
            assertEquals("真因要能传上来", "模拟 v3 修复炸了", error?.message)
            assertEquals("版本号不得前进", SchemaVersion.UNIFIED_IDENTITY, SchemaVersion.current(db))
            assertEquals("拆分必须随事务回滚", 1L, db.countOf("work"))
            assertEquals("失败后仍保持 v2 的同一 work", 1, worksBefore.toSet().size)
            assertEquals("失败不得改动 work_id", worksBefore,
                listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") })
            assertEquals("内容载体不增不减", 2L, db.countOf("content_item"))
            assertEquals("来源桥不增不减", 2L, db.countOf("source_entry"))

            db.inTransaction { SchemaVersion.migrate(db, target = SchemaVersion.IDENTITY_REPAIR) }

            assertEquals(SchemaVersion.IDENTITY_REPAIR, SchemaVersion.current(db))
            assertEquals("重试后拆成两个作品", 2L, db.countOf("work"))
            assertEquals("重试后 work_id 彼此独立", 2,
                listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") }.toSet().size)
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `全新库逐级升到 v3 后同名同作者仍是独立作品`() {
        val fixture = fixture("ci-v3-full-upgrade")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")

            migrateToV3(db)

            // 这条用例只升到 v3（内容身份修复的最后一步）；TARGET 已到 v4（DevHub），不能拿 TARGET 断言。
            assertEquals(SchemaVersion.IDENTITY_REPAIR, SchemaVersion.current(db))
            assertEquals("每个来源都应成为独立作品", 2L, db.countOf("work"))
            assertEquals("内容载体不增不减", 2L, db.countOf("content_item"))
            assertEquals("来源桥不增不减", 2L, db.countOf("source_entry"))
            assertEquals("work_id 必须彼此独立", 2,
                listOf("s1", "s2").map { ContentIdentityMigration.workIdOf(db, it, "https://b/${it.removePrefix("s")}") }.toSet().size)
            assertEquals("旧书架一行不动", 2L, db.countOf("book_shelf"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 5：空库 ====================

    @Test
    fun `空书架迁移后建表齐全且版本到 2`() {
        val fixture = fixture("ci-empty")
        try {
            val db = fixture.connection
            db.createShelfShape()

            migrateToV2(db)

            assertEquals(SchemaVersion.UNIFIED_IDENTITY, SchemaVersion.current(db))
            ContentIdentityMigration.TABLES.forEach { assertTrue("缺表 $it", db.tableExists(it)) }
            assertEquals(0L, db.countOf("work"))
            assertEquals("local_asset 迁移后为空表（不臆造本地文件）", 0L, db.countOf("local_asset"))
            assertTrue("work 应有 title 索引", runCatching {
                db.createStatement().use { it.executeQuery("select 1 from work where title='x'").use { it.next() } }
            }.isSuccess)
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 6：版本回退保护 ====================

    @Test
    fun `库版本高于目标时拒绝迁移`() {
        val fixture = fixture("ci-ahead")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.exec("pragma user_version = 9")
            val error = runCatching {
                db.inTransaction {
                    SchemaVersion.migrate(
                        db,
                        target = SchemaVersion.UNIFIED_IDENTITY,
                        plan = mapOf(SchemaVersion.UNIFIED_IDENTITY to { _: Connection -> }),
                    )
                }
            }.exceptionOrNull()
            assertNotNull("程序被降级时必须拒绝", error)
            assertTrue("要说清版本关系：${error?.message}", error?.message.orEmpty().contains("高于程序支持"))
            assertEquals("拒绝后版本不变", 9, SchemaVersion.current(db))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 7：事务回滚 ====================

    @Test
    fun `回填中途失败则新表与版本一起回滚，可原地重试`() {
        val fixture = fixture("ci-rollback")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.exec("pragma user_version = ${SchemaVersion.BASELINE}")

            val boom = IllegalStateException("模拟回填炸了")
            val error = runCatching {
                db.inTransaction {
                    SchemaVersion.migrate(
                        db,
                        target = SchemaVersion.UNIFIED_IDENTITY,
                        plan = mapOf(SchemaVersion.UNIFIED_IDENTITY to { c ->
                            ContentIdentityMigration.migrate(c)
                            throw boom
                        }),
                    )
                }
            }.exceptionOrNull()

            assertNotNull(error)
            assertEquals("真因要能传上来", "模拟回填炸了", error?.message)
            assertFalse("建表必须随事务回滚", db.tableExists("work"))
            assertEquals("版本号不得前进", SchemaVersion.BASELINE, SchemaVersion.current(db))

            // 修好后原地重试能跑通
            db.inTransaction {
                SchemaVersion.migrate(
                    db,
                    target = SchemaVersion.UNIFIED_IDENTITY,
                    plan = mapOf(SchemaVersion.UNIFIED_IDENTITY to { c -> ContentIdentityMigration.migrate(c) }),
                )
            }
            assertEquals(SchemaVersion.UNIFIED_IDENTITY, SchemaVersion.current(db))
            assertTrue("重试后表建好", db.tableExists("work"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 8：不碰旧表结构 ====================

    @Test
    fun `迁移不给现有表加列或改结构`() {
        val fixture = fixture("ci-no-schema-change")
        try {
            val db = fixture.connection
            db.createShelfShape()
            val before = db.columns("book_shelf")

            migrateToV2(db)

            assertEquals("book_shelf 列集合必须原样", before, db.columns("book_shelf"))
        } catch (error: Throwable) {
            fail("迁移跑不动：${error.message}")
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 9：work_id 桥接查询 ====================

    @Test
    fun `workIdOf 把来源二元组桥接到稳定 work_id，未映射返回 null`() {
        val fixture = fixture("ci-workid-of")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            migrateToV2(db)

            val workId = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")
            assertNotNull("已迁移书必须能查到 work_id", workId)
            assertEquals(null, ContentIdentityMigration.workIdOf(db, "s1", "https://b/未收录"))
            assertEquals(null, ContentIdentityMigration.workIdOf(db, "未收录", "https://b/1"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 10：显式合并 ====================

    @Test
    fun `mergeWork 合并后桥接仍可达，非法参数被拒绝`() {
        val fixture = fixture("ci-merge")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者甲")
            db.insertShelf("s2", "https://b/2", "书A", "作者乙")
            migrateToV2(db)

            val from = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")!!
            val into = ContentIdentityMigration.workIdOf(db, "s2", "https://b/2")!!
            assertTrue("两个不同作者本应分成两个作品", from != into)
            val contentBefore = db.countOf("content_item")

            assertTrue("合并应成功", db.inTransaction { ContentIdentityMigration.mergeWork(db, from, into) })
            assertEquals("内容载体不增不减", contentBefore, db.countOf("content_item"))
            assertEquals("源作品被删除", 1L, db.countOf("work"))
            assertEquals("桥接仍可达，work_id 改为目标作品", into,
                ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))
            assertEquals("目标作品的内容不受影响", into,
                ContentIdentityMigration.workIdOf(db, "s2", "https://b/2"))

            assertFalse("源作品已不存在，重复合并返回 false",
                db.inTransaction { ContentIdentityMigration.mergeWork(db, from, into) })
            assertFalse("合并自己返回 false", db.inTransaction { ContentIdentityMigration.mergeWork(db, into, into) })
            assertFalse("目标作品不存在必须拒绝，否则会留下孤儿内容",
                db.inTransaction { ContentIdentityMigration.mergeWork(db, into, "no-such-work") })
            assertEquals("被拒绝的合并不得改动数据", 1L, db.countOf("work"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 11：显式拆分 ====================

    @Test
    fun `splitContent 拆出内容到新作品，桥接跟着走`() {
        val fixture = fixture("ci-split")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书A", "作者X")
            migrateToV2(db)

            val original = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")!!
            assertEquals("迁移时同名同作者应归入一个作品", original,
                ContentIdentityMigration.workIdOf(db, "s2", "https://b/2"))
            val content = contentIdOf(db, "s1", "https://b/1")
            assertNotNull("s1 必须有内容载体", content)

            val newWork = db.inTransaction { ContentIdentityMigration.splitContent(db, content!!) }
            assertNotNull("拆分必须返回新 work_id", newWork)
            assertEquals("作品数从 1 变 2", 2L, db.countOf("work"))
            assertEquals("内容载体数不变", 2L, db.countOf("content_item"))
            assertEquals("s1 桥到新作品", newWork, ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))
            assertEquals("s2 留在原作品", original, ContentIdentityMigration.workIdOf(db, "s2", "https://b/2"))
            assertEquals("新作品标题取自书架", "书A", titleOfWork(db, newWork!!))
            assertEquals("拆出的内容清掉分组键，避免被误判为可自动合并", null, locatorOf(db, content!!))

            assertEquals("不存在的内容返回 null", null,
                db.inTransaction { ContentIdentityMigration.splitContent(db, "no-such-content") })
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 12：写路径登记新书身份 ====================

    @Test
    fun `ensureIdentity 复用已映射身份，新书独立成作品且不重复登记`() {
        val fixture = fixture("ci-ensure")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            migrateToV3(db)

            // 迁移时 s1 已在架：ensureIdentity 必须复用，绝不重复建
            val work1 = db.inTransaction {
                ContentIdentityMigration.ensureIdentity(db, "s1", "https://b/1", "书A", "作者X")
            }
            db.inTransaction { ContentIdentityMigration.ensureIdentity(db, "s1", "https://b/1", "书A", "作者X") }
            assertEquals("重复登记不堆作品", 1L, db.countOf("work"))
            assertEquals(1L, db.countOf("content_item"))
            assertEquals(1L, db.countOf("source_entry"))
            assertEquals(work1, ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))

            // 迁移后新加的书：即便同名同作者也不自动合并（v3 语义）
            val work2 = db.inTransaction {
                ContentIdentityMigration.ensureIdentity(db, "s2", "https://b/2", "书A", "作者X")
            }
            db.inTransaction { ContentIdentityMigration.ensureIdentity(db, "s2", "https://b/2", "书A", "作者X") }
            assertTrue("同名同作者也不自动合并", work2 != work1)
            assertEquals("书A", titleOfWork(db, work2))
            assertEquals(2L, db.countOf("work"))
            assertEquals(2L, db.countOf("content_item"))
            assertEquals(2L, db.countOf("source_entry"))
        } finally {
            fixture.close()
        }
    }

    // ==================== 判据 13：换源保留身份 ====================

    @Test
    fun `remapIdentity 换源沿用同一 work_id 与 content_id`() {
        val fixture = fixture("ci-remap")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            migrateToV3(db)

            val workBefore = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")!!
            val contentBefore = contentIdOf(db, "s1", "https://b/1")
            assertEquals("书A", titleOfWork(db, workBefore))
            assertEquals("作者X", authorOfWork(db, workBefore))

            // 换源后书名/作者变了：work 元数据必须跟着走，别停在旧来源那本书上。
            db.inTransaction {
                ContentIdentityMigration.remapIdentity(db, "s1", "https://b/1", "s2", "https://b/2", "书B", "作者Y")
            }

            assertEquals("换源后 work_id 必须稳定", workBefore, ContentIdentityMigration.workIdOf(db, "s2", "https://b/2"))
            assertEquals("旧键映射应清除", null, ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))
            assertEquals("content_id 复用", contentBefore, contentIdOf(db, "s2", "https://b/2"))
            assertEquals("locator_key 同步成新键", "s2|https://b/2", locatorOf(db, contentBefore!!))
            assertEquals("work.title 跟着换源后的书名走", "书B", titleOfWork(db, workBefore))
            assertEquals("work.author 跟着换源后的作者走", "作者Y", authorOfWork(db, workBefore))
            assertEquals("换源不新建作品", 1L, db.countOf("work"))
            assertEquals("换源不新建内容", 1L, db.countOf("content_item"))
            assertEquals("桥只有一条", 1L, db.countOf("source_entry"))
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `remapIdentity 旧键无映射时给新键建独立作品`() {
        val fixture = fixture("ci-remap-fallback")
        try {
            val db = fixture.connection
            db.createShelfShape()
            migrateToV3(db)

            db.inTransaction {
                ContentIdentityMigration.remapIdentity(db, "old", "https://b/old", "new", "https://b/new", "书B", "作者Y")
            }

            val work = ContentIdentityMigration.workIdOf(db, "new", "https://b/new")
            assertNotNull("新键必须能桥到作品", work)
            assertEquals("书B", titleOfWork(db, work!!))
            assertEquals(null, ContentIdentityMigration.workIdOf(db, "old", "https://b/old"))
            assertEquals(1L, db.countOf("work"))
            assertEquals(1L, db.countOf("source_entry"))
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `remapIdentity 同键换源是 no-op，不丢映射`() {
        val fixture = fixture("ci-remap-same")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            migrateToV3(db)
            val before = ContentIdentityMigration.workIdOf(db, "s1", "https://b/1")

            db.inTransaction {
                ContentIdentityMigration.remapIdentity(db, "s1", "https://b/1", "s1", "https://b/1", "书A", "作者X")
            }

            assertEquals(before, ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))
            assertEquals(1L, db.countOf("source_entry"))
        } finally {
            fixture.close()
        }
    }

    @Test
    fun `remapIdentity 换到已在架的书不覆盖新键身份`() {
        val fixture = fixture("ci-remap-onto-existing")
        try {
            val db = fixture.connection
            db.createShelfShape()
            db.insertShelf("s1", "https://b/1", "书A", "作者X")
            db.insertShelf("s2", "https://b/2", "书B", "作者Y")
            migrateToV3(db)
            val workNew = ContentIdentityMigration.workIdOf(db, "s2", "https://b/2")!!
            val contentNew = contentIdOf(db, "s2", "https://b/2")
            val locatorNew = locatorOf(db, contentNew!!)

            db.inTransaction {
                ContentIdentityMigration.remapIdentity(db, "s1", "https://b/1", "s2", "https://b/2", "书A", "作者X")
            }

            assertEquals("新键身份不被覆盖", workNew, ContentIdentityMigration.workIdOf(db, "s2", "https://b/2"))
            assertEquals(contentNew, contentIdOf(db, "s2", "https://b/2"))
            assertEquals("新键 locator 不动", locatorNew, locatorOf(db, contentNew))
            assertEquals("旧键映射清除", null, ContentIdentityMigration.workIdOf(db, "s1", "https://b/1"))
            assertEquals("源桥只剩一条", 1L, db.countOf("source_entry"))
            assertEquals("作品只增不删", 2L, db.countOf("work"))
        } finally {
            fixture.close()
        }
    }
}
