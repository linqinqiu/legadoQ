package io.legado

import io.legado.backup.BackupExporter
import io.legado.backup.BackupImporter
import io.legado.data.Database
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** 清单 v1 的异常清单形状与声明名核对：全部离线夹具，防假阳性“已核对”。 */
class BackupManifestBoundaryTest {
    private val sourceOne = """{"bookSourceUrl":"https://boundary-one.example/","bookSourceName":"边界甲"}"""
    private val sourceTwo = """{"bookSourceUrl":"https://boundary-two.example/","bookSourceName":"边界乙"}"""

    @Test
    fun `清单形状异常逐类告警且仍按原逻辑导入可读数据`() {
        val cases = linkedMapOf(
            "顶层数组" to ("[]" to "顶层不是 JSON 对象"),
            "导出器不符" to
                ("""{"exporter":"other","manifestVersion":1,"modules":{}}""" to "exporter 字段缺失或不是 legadoQ"),
            "未知版本" to
                ("""{"exporter":"legadoQ","manifestVersion":2,"modules":{}}""" to "清单版本 2 不受支持"),
            "条目带路径" to (manifest(entries = defaultEntries() + ("sources" to "../bookSource.json")) to "modules.sources.entry"),
            "负数条数" to (manifest(counts = defaultCounts() + ("sources" to -1L)) to "modules.sources.count"),
        )
        for ((label, case) in cases) {
            val (manifestText, expected) = case
            fixture("shape-$label") { directory, importer ->
                val archive = directory.resolve("shape.zip")
                writeZip(archive, baseSections(), manifestText)
                val preview = importer.preview(archive)
                val integrity = preview.warnings.filter { it.startsWith("完整性：") }
                assertEquals(label, 1, integrity.size)
                assertTrue(label + ": " + integrity.single(), integrity.single().contains(expected))
                assertFalse(integrity.single().contains("已按 v1 清单核对"))
                val summary = importer.import(archive)
                assertEquals(integrity, summary.warnings)
                assertEquals(1, summary.sources)
            }
        }
    }

    @Test
    fun `模块声明条目名与预期不符时不能凭另一个同名计数文件宣称已核对`() {
        fixture("entry-mismatch") { directory, importer ->
            val archive = directory.resolve("mismatch.zip")
            val sections = baseSections() + ("other.json" to "[$sourceOne]")
            writeZip(archive, sections, manifest(entries = defaultEntries() + ("sources" to "other.json")))
            val preview = importer.preview(archive)
            val integrity = preview.warnings.filter { it.startsWith("完整性：") }
            assertEquals(1, integrity.size)
            assertTrue(integrity.single(), integrity.single().contains("预期条目 bookSource.json"))
            assertFalse(integrity.single().contains("已按 v1 清单核对"))
            val summary = importer.import(archive)
            assertEquals(integrity, summary.warnings)
            assertEquals(1, summary.sources)
        }
    }

    @Test
    fun `根条目与先出现的嵌套同名条目并存时不按根条目证明完整`() {
        fixture("shadowed-entry") { directory, importer ->
            val archive = directory.resolve("shadowed.zip")
            val sections = listOf(
                "nested/bookSource.json" to "[$sourceTwo]",
                "bookSource.json" to "[]",
            ) + baseSections().filterNot { it.first == "bookSource.json" }
            writeZip(archive, sections, manifest(counts = defaultCounts() + ("sources" to 0L)))
            val preview = importer.preview(archive)
            val integrity = preview.warnings.filter { it.startsWith("完整性：") }
            assertEquals(1, integrity.size)
            assertTrue(integrity.single(), integrity.single().contains("模块 sources"))
            assertTrue(integrity.single(), integrity.single().contains("歧义"))
            assertFalse(integrity.single().contains("已按 v1 清单核对"))
            val summary = importer.import(archive)
            assertEquals(integrity, summary.warnings)
            // 既有导入器按 basename 取第一个条目；本测试只要求完整性报告不掩盖这种歧义。
            assertEquals(1, summary.sources)
        }
    }

    @Test
    fun `额外声明的模块告警而不混入中性已核对`() {
        fixture("extra-module") { directory, importer ->
            val archive = directory.resolve("extra.zip")
            val sections = baseSections() + ("notes.json" to "[]")
            writeZip(archive, sections, manifest(extraModules = mapOf("notes" to "notes.json")))
            val preview = importer.preview(archive)
            val integrity = preview.warnings.filter { it.startsWith("完整性：") }
            assertEquals(1, integrity.size)
            assertTrue(
                integrity.single(),
                integrity.single().contains("模块 notes（notes.json）不在本机 v1 核对范围"),
            )
            assertFalse(integrity.single().contains("已按 v1 清单核对"))
            val summary = importer.import(archive)
            assertEquals(integrity, summary.warnings)
            assertEquals(1, summary.sources)
        }
    }

    @Test
    fun `模块文件顶层为包装对象时告警且兼容解析照旧`() {
        fixture("wrapped-object") { directory, importer ->
            val archive = directory.resolve("wrapped.zip")
            val sections = baseSections().map { (name, text) ->
                name to if (name == "bookSource.json") """{"sources":[$sourceOne]}""" else text
            }
            writeZip(archive, sections, manifest())
            val preview = importer.preview(archive)
            val integrity = preview.warnings.filter { it.startsWith("完整性：") }
            assertEquals(1, integrity.size)
            assertTrue(integrity.single(), integrity.single().contains("顶层不是 JSON 数组"))
            val summary = importer.import(archive)
            assertEquals(integrity, summary.warnings)
            assertEquals(1, summary.sources)
        }
    }

    @Test
    fun `多个嵌套同名清单不能被任选一份证明完整`() {
        fixture("multi-manifest") { directory, importer ->
            val archive = directory.resolve("multi.zip")
            ZipOutputStream(Files.newOutputStream(archive)).use { zip ->
                zip.putText("a/legadoq-manifest.json", manifest())
                zip.putText("b/legadoq-manifest.json", manifest())
                baseSections().forEach { (name, text) -> zip.putText(name, text) }
            }
            val preview = importer.preview(archive)
            val integrity = preview.warnings.filter { it.startsWith("完整性：") }
            assertEquals(1, integrity.size)
            assertTrue(integrity.single(), integrity.single().contains("包内存在多个 legadoq-manifest.json"))
            val summary = importer.import(archive)
            assertEquals(integrity, summary.warnings)
            assertEquals(1, summary.sources)
        }
    }

    private fun fixture(label: String, block: (Path, BackupImporter) -> Unit) {
        val directory = Files.createTempDirectory("legado-manifest-boundary-$label-")
        val database = Database(directory.resolve("target.sqlite").toString())
        try {
            database.initialize()
            block(directory, BackupImporter(database))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    private fun defaultEntries(): LinkedHashMap<String, String> = linkedMapOf(
        "sources" to BackupExporter.SOURCES_ENTRY,
        "replaceRules" to BackupExporter.RULES_ENTRY,
        "bookGroups" to BackupExporter.GROUPS_ENTRY,
        "rssSources" to BackupExporter.RSS_ENTRY,
        "sourceSubscriptions" to BackupExporter.SUBSCRIPTIONS_ENTRY,
        "bookshelf" to BackupExporter.SHELF_ENTRY,
    )

    private fun defaultCounts(): LinkedHashMap<String, Long> = linkedMapOf(
        "sources" to 1L,
        "replaceRules" to 0L,
        "bookGroups" to 0L,
        "rssSources" to 0L,
        "sourceSubscriptions" to 0L,
        "bookshelf" to 0L,
    )

    private fun manifest(
        entries: Map<String, String> = defaultEntries(),
        counts: Map<String, Long> = defaultCounts(),
        extraModules: Map<String, String> = emptyMap(),
    ): String = buildJsonObject {
        put("exporter", JsonPrimitive("legadoQ"))
        put("exporterVersion", JsonPrimitive("boundary-test"))
        put("manifestVersion", JsonPrimitive(1))
        put("schemaUserVersion", JsonPrimitive(1))
        put("modules", buildJsonObject {
            entries.forEach { (key, entry) ->
                put(key, buildJsonObject {
                    put("entry", JsonPrimitive(entry))
                    put("count", JsonPrimitive(counts.getValue(key)))
                })
            }
            extraModules.forEach { (key, entry) ->
                put(key, buildJsonObject {
                    put("entry", JsonPrimitive(entry))
                    put("count", JsonPrimitive(0))
                })
            }
        })
    }.toString()

    private fun baseSections(): List<Pair<String, String>> = listOf(
        "bookSource.json" to "[$sourceOne]",
        "replaceRule.json" to "[]",
        "bookGroup.json" to "[]",
        "rssSources.json" to "[]",
        "sourceSub.json" to "[]",
        "bookshelf.json" to "[]",
    )

    private fun writeZip(target: Path, sections: List<Pair<String, String>>, manifestText: String?) {
        ZipOutputStream(Files.newOutputStream(target)).use { zip ->
            if (manifestText != null) zip.putText(BackupExporter.MANIFEST_ENTRY, manifestText)
            sections.forEach { (name, text) -> zip.putText(name, text) }
        }
    }

    private fun ZipOutputStream.putText(name: String, text: String) {
        putNextEntry(ZipEntry(name))
        write(text.toByteArray(Charsets.UTF_8))
        closeEntry()
    }
}
