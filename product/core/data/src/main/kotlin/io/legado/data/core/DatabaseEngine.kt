package io.legado.data.core

import java.io.Closeable
import java.sql.Connection
import java.util.concurrent.locks.ReentrantReadWriteLock

class DatabaseEngine(
    val dbPath: String,
    maxPoolSize: Int,
    private val snapshotKeep: Int,
    private val snapshotMinIntervalMs: Long,
) : Closeable {

    private val pool = ConnectionPool(dbPath, maxPoolSize)
    private val transactionDepth = ThreadLocal.withInitial { 0 }
    @Volatile private var closed = false
    /**
     * 操作闸门：read / write / transaction 共享读锁，close 取写锁。
     * 公平模式：close 的写锁申请排在所有在飞读操作之后，不会被新到读锁饿死。
     * close 返回即保证：没有进行中的读/写、不会再有晚到连接。
     */
    private val gate = ReentrantReadWriteLock(true)

    fun <T> read(block: (Connection) -> T): T {
        gate.readLock().lock()
        try {
            check(!closed) { "Database is closed" }
            val connection = pool.borrowRead()
            return try {
                block(connection).also { pool.releaseRead(connection) }
            } catch (error: Throwable) {
                pool.releaseRead(connection)
                throw error
            }
        } finally {
            gate.readLock().unlock()
        }
    }

    fun <T> write(block: (Connection) -> T): T {
        gate.readLock().lock()
        try {
            check(!closed) { "Database is closed" }
            return pool.useWrite(block)
        } finally {
            gate.readLock().unlock()
        }
    }

    /** 内层事务用 SAVEPOINT，只有最外层提交或回滚。 */
    fun <T> transaction(block: (Connection) -> T): T = write { db ->
        val depth = transactionDepth.get()
        val savepoint = if (depth == 0) {
            db.autoCommit = false
            null
        } else {
            db.setSavepoint("legado_tx_$depth")
        }
        transactionDepth.set(depth + 1)
        try {
            val result = block(db)
            if (savepoint != null) db.releaseSavepoint(savepoint)
            if (depth == 0) db.commit()
            result
        } catch (error: Throwable) {
            runCatching { if (savepoint != null) db.rollback(savepoint) else db.rollback() }
            throw error
        } finally {
            transactionDepth.set(depth)
            if (depth == 0) runCatching { db.autoCommit = true }
        }
    }

    fun initialize(migrate: (Connection) -> Unit) {
        write { db ->
            Schema.createTables(db)
            maybeSnapshot(db)
        }
        transaction(migrate)
    }

    private fun maybeSnapshot(db: Connection) {
        if (snapshotKeep <= 0) return
        val dir = DbSnapshot.backupsDirOf(dbPath)
        val latest = DbSnapshot.latestSnapshotTs(dir)
        if (snapshotMinIntervalMs > 0L && latest != null &&
            System.currentTimeMillis() - latest < snapshotMinIntervalMs
        ) return
        DbSnapshot.run(db, dbPath, snapshotKeep)
    }

    fun reclaimFreePages() {
        write { db ->
            val pageCount = runCatching {
                db.createStatement().use { statement ->
                    statement.executeQuery("pragma page_count").use { if (it.next()) it.getLong(1) else 0L }
                }
            }.getOrNull() ?: return@write
            val freePages = runCatching {
                db.createStatement().use { statement ->
                    statement.executeQuery("pragma freelist_count").use { if (it.next()) it.getLong(1) else 0L }
                }
            }.getOrNull() ?: return@write
            if (pageCount <= 0 || freePages <= 0) return@write
            val ratio = freePages.toDouble() / pageCount
            if (ratio < 0.25) return@write

            val before = pageCount
            runCatching {
                db.createStatement().use { it.execute("VACUUM") }
                db.createStatement().use { it.execute("pragma optimize") }
            }.onSuccess {
                val after = runCatching {
                    db.createStatement().use { statement ->
                        statement.executeQuery("pragma page_count").use { if (it.next()) it.getLong(1) else before }
                    }
                }.getOrDefault(before)
                System.err.println(
                    "数据库碎片回收：空闲页 $freePages/$pageCount（${(ratio * 100).toInt()}%）" +
                        "已 VACUUM，${before} → $after 页",
                )
            }.onFailure { error ->
                System.err.println(
                    "数据库碎片回收失败（空闲页 $freePages/$pageCount，${(ratio * 100).toInt()}%）：" +
                        "${error.javaClass.simpleName}: ${error.message} —— 不影响功能，只是文件没缩回去",
                )
            }
        }
    }

    override fun close() {
        // 写锁排空所有在飞 read/write 后才关池：close 返回即保证没有进行中的读/写，
        // 已借出的读连接也不会被关池提前关掉（借用人归还前文件仍被占用）。
        gate.writeLock().lock()
        try {
            if (closed) return
            closed = true
            pool.close()
        } finally {
            gate.writeLock().unlock()
        }
    }
}
