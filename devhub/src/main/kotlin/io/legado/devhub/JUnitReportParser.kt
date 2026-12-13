package io.legado.devhub

import io.legado.model.DevHubTestFailure
import io.legado.model.DevHubTestReport
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import javax.xml.parsers.DocumentBuilderFactory

/**
 * 只读解析 JUnit XML 测试报告（D4 自动接入 · 测试这一路）。
 *
 * 为什么解析 XML 而不是跑测试：看板要的是「最近一次实测结果」，不是「再跑一遍」。
 * 执行测试是开发者的动作，看板去跑会把 5 分钟的 Gradle 挂在 HTTP 线程上。
 *
 * 两条降级口径：
 * - 目录不存在（发行版 jar / 用户机）→ `available=false`，UI 显示「测试报告未接入」；
 * - 报告 mtime 早于 24h → `stale=true`，数字仍然展示但标「可能已过期」。
 *
 * 只解析属性与 testcase 的失败子节点，不解析 HTML/CDATA 正文；报告来自本项目构建，
 * 结构已知，没必要引入完整 JUnit 模型。
 */
object JUnitReportParser {

    private const val STALE_AFTER_MS = 24L * 60 * 60 * 1000
    private const val MAX_FAILURE_SAMPLES = 10

    /**
     * 两种启动 cwd 都要认：从仓库根起（CI/脚本）是 `product/...`；
     * 从 `product/` 起（`npm start` 拉起服务、`gradlew` 在模块目录）则是 `app/...`。
     * 只做目录存在性判断，不猜版本。
     */
    private val REPORT_DIRS = listOf(
        "product/app/build/test-results/test",
        "product/app/build/test-results/testCoverage",
        "app/build/test-results/test",
        "app/build/test-results/testCoverage",
    )

    fun parse(
        repoRoot: Path = Paths.get("").toAbsolutePath(),
        now: Long = System.currentTimeMillis(),
    ): DevHubTestReport {
        val existing = REPORT_DIRS.map { repoRoot.resolve(it) }.filter { Files.isDirectory(it) }.take(1)
        if (existing.isEmpty()) {
            return DevHubTestReport(available = false, error = "未找到测试报告目录（发行版或未跑过 :app:test）")
        }

        var tests = 0
        var failures = 0
        var errors = 0
        var skipped = 0
        var lastRunAt = 0L
        var newestFile: Path? = null
        val samples = mutableListOf<DevHubTestFailure>()

        for (directory in existing) {
            val files = Files.walk(directory).use { stream ->
                stream.filter { Files.isRegularFile(it) && it.fileName.toString().startsWith("TEST-") && it.fileName.toString().endsWith(".xml") }
                    .toList()
            }
            for (file in files) {
                val modified = Files.getLastModifiedTime(file).toMillis()
                if (modified > lastRunAt) {
                    lastRunAt = modified
                    newestFile = file
                }
                val document = runCatching {
                    DocumentBuilderFactory.newInstance()
                        .apply {
                            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
                            isExpandEntityReferences = false
                        }
                        .newDocumentBuilder()
                        .parse(file.toFile())
                }.getOrNull() ?: continue

                val suite = document.documentElement
                tests += suite.getAttribute("tests").toIntOrNull() ?: 0
                failures += suite.getAttribute("failures").toIntOrNull() ?: 0
                errors += suite.getAttribute("errors").toIntOrNull() ?: 0
                skipped += suite.getAttribute("skipped").toIntOrNull() ?: 0

                if (samples.size < MAX_FAILURE_SAMPLES) {
                    val cases = document.getElementsByTagName("testcase")
                    for (index in 0 until cases.length) {
                        if (samples.size >= MAX_FAILURE_SAMPLES) break
                        val case = cases.item(index)
                        val failure = case.childNodes.let { children ->
                            (0 until children.length)
                                .map { children.item(it) }
                                .firstOrNull { it.nodeName == "failure" || it.nodeName == "error" }
                        } ?: continue
                        val caseElement = case as? org.w3c.dom.Element ?: continue
                        val failureElement = failure as? org.w3c.dom.Element ?: continue
                        samples += DevHubTestFailure(
                            className = caseElement.getAttribute("classname"),
                            name = caseElement.getAttribute("name"),
                            message = (failureElement.getAttribute("message").ifBlank { failureElement.textContent })
                                .trim()
                                .take(300),
                            reportPath = repoRoot.relativize(file).toString().replace('\\', '/'),
                        )
                    }
                }
            }
        }

        return DevHubTestReport(
            available = true,
            stale = now - lastRunAt > STALE_AFTER_MS,
            tests = tests,
            failures = failures,
            errors = errors,
            skipped = skipped,
            lastRunAt = lastRunAt.takeIf { it > 0 },
            sourcePath = newestFile?.let { repoRoot.relativize(it).toString().replace('\\', '/') },
            failureSamples = samples,
        )
    }
}
