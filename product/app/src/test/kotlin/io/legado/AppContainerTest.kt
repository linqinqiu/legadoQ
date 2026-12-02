package io.legado

import io.legado.feedback.FeedbackService
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files

class AppContainerTest {

    @get:Rule
    val temp = TemporaryFolder()

    private fun config(
        database: java.nio.file.Path,
        covers: java.nio.file.Path,
    ) = ServerConfig(
        host = "127.0.0.1",
        port = 0,
        databasePath = database.toString(),
        coverCacheDirectory = covers,
        localBooksDirectory = temp.newFolder().toPath(),
        homeDirectory = temp.newFolder().toPath(),
    )

    /** 当前存活的 selector 线程 id。用「集合差」而不是计数：别的 fork 关容器只会让集合变小，不算违规。 */
    private fun httpSelectorThreadIds(): Set<Long> = Thread.getAllStackTraces().keys
        .filter { it.isAlive && it.name.startsWith("HttpClient-") && it.name.endsWith("-SelectorManager") }
        .mapTo(HashSet()) { it.id }

    @Test
    fun `组合根构造不提前启动出站 HTTP 客户端`() {
        val before = httpSelectorThreadIds()
        val container = AppContainer.create(
            config(temp.root.toPath().resolve("legado.sqlite"), temp.root.toPath().resolve("covers")),
            FeedbackService(null, null),
        )
        try {
            // 只看「新出现的线程 id」。`maxParallelForks = 4` 时别的 fork 可能同时关容器，
            // 按计数断言会看到 9 → 4 这种下降（CI 实测），那是并发噪音，不是构造提前起了客户端。
            val created = httpSelectorThreadIds() - before
            assertTrue("组合根构造不应新建 selector 线程，实际新增 $created 个", created.isEmpty())
        } finally {
            container.close()
        }
    }

    @Test
    fun `组合根构造失败时关闭已打开的数据库`() {
        val database = temp.root.toPath().resolve("legado.sqlite")
        val covers = temp.newFile("not-a-directory").toPath()
        try {
            AppContainer.create(config(database, covers), FeedbackService(null, null))
            fail("封面目录是普通文件，构造必须失败")
        } catch (_: Exception) {
            assertTrue("数据库连接未关闭，Windows 无法删除文件", Files.deleteIfExists(database))
        }
    }
}
