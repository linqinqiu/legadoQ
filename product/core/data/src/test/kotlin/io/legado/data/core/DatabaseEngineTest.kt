package io.legado.data.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class DatabaseEngineTest {

    @Test
    fun `initialize creates schema and rolls back a failed migration`() {
        val path = Files.createTempDirectory("legado-core-data-").resolve("test.sqlite")
        val engine = DatabaseEngine(path.toString(), maxPoolSize = 2, snapshotKeep = 0, snapshotMinIntervalMs = 0)
        try {
            val failure = IllegalStateException("migration failed")
            val error = runCatching {
                engine.initialize { db ->
                    db.createStatement().use {
                        it.executeUpdate("insert into app_meta(key, value) values('migration', 'pending')")
                    }
                    throw failure
                }
            }.exceptionOrNull()

            assertSame(failure, error)
            engine.read { db ->
                db.createStatement().use { statement ->
                    statement.executeQuery("select count(*) from app_meta where key = 'migration'").use { rows ->
                        assertTrue(rows.next())
                        assertEquals(0, rows.getInt(1))
                    }
                }
            }
        } finally {
            engine.close()
        }
    }

    @Test
    fun `nested transactions preserve outer rollback`() {
        val path = Files.createTempDirectory("legado-core-data-").resolve("test.sqlite")
        val engine = DatabaseEngine(path.toString(), maxPoolSize = 2, snapshotKeep = 0, snapshotMinIntervalMs = 0)
        try {
            engine.initialize {}
            val failure = IllegalStateException("outer failed")
            val error = runCatching {
                engine.transaction {
                    engine.transaction { db ->
                        db.createStatement().use {
                            it.executeUpdate("insert into app_meta(key, value) values('nested', 'committed')")
                        }
                    }
                    throw failure
                }
            }.exceptionOrNull()

            assertSame(failure, error)
            engine.read { db ->
                db.createStatement().use { statement ->
                    statement.executeQuery("select count(*) from app_meta where key = 'nested'").use { rows ->
                        assertTrue(rows.next())
                        assertEquals(0, rows.getInt(1))
                    }
                }
            }
        } finally {
            engine.close()
        }
    }

    @Test
    fun `close is idempotent and rejects new work`() {
        val path = Files.createTempDirectory("legado-core-data-").resolve("test.sqlite")
        val engine = DatabaseEngine(path.toString(), maxPoolSize = 2, snapshotKeep = 0, snapshotMinIntervalMs = 0)
        engine.initialize {}
        engine.close()
        engine.close()

        val error = runCatching { engine.read { 1 } }.exceptionOrNull()
        assertTrue(error is IllegalStateException)
    }

    @Test
    fun `close waits for in-flight read and that read finishes without error`() {
        // R30 探针的回归：close 不得在在飞 read 结束前返回（旧实现会先关池，
        // 在飞 read 后续 SQL 抛 "database connection closed"）。
        val path = Files.createTempDirectory("legado-core-data-").resolve("test.sqlite")
        val engine = DatabaseEngine(path.toString(), maxPoolSize = 2, snapshotKeep = 0, snapshotMinIntervalMs = 0)
        engine.initialize {}

        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val workerError = AtomicReference<Throwable?>()
        val workerResult = AtomicReference<Int?>()
        val worker = Thread {
            try {
                engine.read { connection ->
                    entered.countDown()
                    release.await(5, TimeUnit.SECONDS)
                    connection.createStatement().use { statement ->
                        statement.executeQuery("select 1").use { rows ->
                            if (rows.next()) workerResult.set(rows.getInt(1))
                        }
                    }
                }
            } catch (error: Throwable) {
                workerError.set(error)
            }
        }
        worker.start()
        assertTrue("worker 没进入读块", entered.await(5, TimeUnit.SECONDS))

        val closerError = AtomicReference<Throwable?>()
        val closeReturned = CountDownLatch(1)
        val closer = Thread {
            try {
                engine.close()
            } catch (error: Throwable) {
                closerError.set(error)
            } finally {
                closeReturned.countDown()
            }
        }
        closer.start()

        assertTrue("close 在在飞读结束前就返回了", !closeReturned.await(300, TimeUnit.MILLISECONDS))
        release.countDown()
        worker.join(5000)
        closer.join(5000)
        assertTrue("close 没有返回", closeReturned.await(1, TimeUnit.SECONDS))
        assertNull("在飞读应当正常完成：${workerError.get()}", workerError.get())
        assertEquals(Integer.valueOf(1), workerResult.get())
        assertNull(closerError.get())

        // 关闭之后 read / write 都要被拒（不再新建连接）。
        assertTrue(runCatching { engine.read { 1 } }.exceptionOrNull() is IllegalStateException)
        assertTrue(runCatching { engine.write { 1 } }.exceptionOrNull() is IllegalStateException)
    }
}
