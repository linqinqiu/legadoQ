package io.legado

import io.legado.devhub.GitProbe
import io.legado.devhub.JUnitReportParser
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.FileTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * D4 自动接入的两路只读探针（Git / JUnit 报告）。
 *
 * 这里用临时目录造「形状」，不跑 Gradle、不碰真工作树 —— 判据是「解析口径」，
 * 真仓库的可用性在 ApiRoutesHttpTest 的 /automation 里冒烟。
 */
class DevHubProbesTest {

    private fun xml(tests: Int, failures: Int, errors: Int, skipped: Int): String = """
        <?xml version="1.0" encoding="UTF-8"?>
        <testsuite name="demo" tests="$tests" skipped="$skipped" failures="$failures" errors="$errors">
          <testcase classname="demo.Alpha" name="ok" time="0.01"/>
          <testcase classname="demo.Beta" name="bad" time="0.02">
            <failure message="expected 1 but was 2">stack line</failure>
          </testcase>
        </testsuite>
    """.trimIndent()

    private fun writeReport(root: Path, name: String, body: String): Path {
        val directory = root.resolve("product/app/build/test-results/test")
        Files.createDirectories(directory)
        val file = directory.resolve(name)
        Files.writeString(file, body)
        return file
    }

    @Test
    fun `解析多份报告：计数求和、失败样例带上报告路径`() {
        val root = Files.createTempDirectory("devhub-junit")
        try {
            writeReport(root, "TEST-One.xml", xml(tests = 3, failures = 1, errors = 0, skipped = 1))
            writeReport(root, "TEST-Two.xml", xml(tests = 2, failures = 0, errors = 1, skipped = 0))

            val report = JUnitReportParser.parse(root, now = System.currentTimeMillis())

            assertTrue("有报告目录就该 available", report.available)
            assertEquals("tests 跨文件求和", 5, report.tests)
            assertEquals(1, report.failures)
            assertEquals(1, report.errors)
            assertEquals(1, report.skipped)
            assertFalse(report.stale)
            assertNotNull(report.lastRunAt)
            assertTrue("sourcePath 指向某份报告", report.sourcePath!!.endsWith(".xml"))
            assertTrue(report.failureSamples.isNotEmpty())
            assertTrue(report.failureSamples.none { it.reportPath.contains('\\') })
            assertEquals("demo.Beta", report.failureSamples.first().className)
            assertEquals("expected 1 but was 2", report.failureSamples.first().message)
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun `从 product 目录启动时也能认出 app-build 报告`() {
        // `npm start` / `gradlew` 的 cwd 是 product/ 而不是仓库根：两种布局都要能认。
        val root = Files.createTempDirectory("devhub-junit-product-cwd")
        try {
            val directory = root.resolve("app/build/test-results/test")
            Files.createDirectories(directory)
            Files.writeString(directory.resolve("TEST-FromProduct.xml"), xml(tests = 2, failures = 0, errors = 0, skipped = 0))

            val report = JUnitReportParser.parse(root, now = System.currentTimeMillis())

            assertTrue("cwd=product 时也必须 available", report.available)
            assertEquals(2, report.tests)
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun `报告超过 24 小时标 stale，但数字照给`() {
        val root = Files.createTempDirectory("devhub-junit-stale")
        try {
            val file = writeReport(root, "TEST-Old.xml", xml(tests = 1, failures = 0, errors = 0, skipped = 0))
            val old = FileTime.fromMillis(System.currentTimeMillis() - 25L * 60 * 60 * 1000)
            Files.setLastModifiedTime(file, old)

            val report = JUnitReportParser.parse(root, now = System.currentTimeMillis())
            assertTrue(report.available)
            assertTrue("超过 24h 必须标 stale", report.stale)
            assertEquals(1, report.tests)
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun `没有报告目录时 unavailable 且不抛错`() {
        val root = Files.createTempDirectory("devhub-junit-empty")
        try {
            val report = JUnitReportParser.parse(root, now = System.currentTimeMillis())
            assertFalse(report.available)
            assertTrue(report.error!!.isNotBlank())
            assertEquals(0, report.tests)
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun `GitProbe：仓库根可向上定位，临时目录无仓库时 unavailable`() {
        GitProbe.clearCache()
        val repoRoot = GitProbe.locateRepoRoot(java.nio.file.Paths.get("").toAbsolutePath())
        assertNotNull("测试从仓库内跑，必须能向上找到 .git", repoRoot)
        assertEquals("legado", repoRoot!!.fileName.toString())

        val status = GitProbe.probe(repoRoot, now = System.currentTimeMillis())
        assertTrue("仓库里探测必须可用：${status.error}", status.available)
        assertTrue("HEAD 应为 40 位哈希：${status.head}", status.head?.matches(Regex("[0-9a-f]{40}")) == true)
        assertNotNull(status.lastCommitAuthor)

        val outside = Files.createTempDirectory("devhub-git-outside")
        try {
            GitProbe.clearCache()
            val unavailable = GitProbe.probe(outside, now = System.currentTimeMillis())
            assertFalse("临时目录不在 Git 仓库内", unavailable.available)
            assertTrue(unavailable.error!!.contains(".git"))
        } finally {
            outside.toFile().deleteRecursively()
            GitProbe.clearCache()
        }
    }
}
