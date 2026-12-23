package io.legado

import io.legado.backup.BackupExporter
import io.legado.backup.BackupImporter
import io.legado.data.Database
import io.legado.data.importSources
import io.legado.data.listSources
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class BackupManifestIntegrityTest {
    private val sourceOne =
        """{"bookSourceUrl":"https://integrity-one.example/","bookSourceName":"完整性甲"}"""
    private val sourceTwo =
        """{"bookSourceUrl":"https://integrity-two.example/","bookSourceName":"完整性乙"}"""

    @Test
    fun `正常全量导出带中性已核对结果且预览与汇总一致`() {
        val directory = Files.createTempDirectory("legado-manifest-roundtrip-")
        val source = Database(directory.resolve("source.sqlite").toString())
        val target = Database(directory.resolve("target.sqlite").toString())
        try {
            source.initialize()
            target.initialize()
            source.importSources(listOf(sourceOne))
            val archive = directory.resolve("all.zip")
            Files.newOutputStream(archive).use { BackupExporter.exportAll(source, it) }

            val preview = BackupImporter(target).preview(archive)
            val summary = BackupImporter(target).import(archive)
            val integrityWarnings = preview.warnings.filter { it.startsWith("完整性：") }

            assertEquals(integrityWarnings, summary.warnings)
            assertEquals(1, integrityWarnings.size)
            assertTrue(
                integrityWarnings.single(),
                integrityWarnings.single().contains("已按 v1 清单核对 6 个模块"),
            )
            assertTrue(preview.warnings.any { it.contains("版本声明") })
            assertEquals(1, summary.sources)
        } finally {
            source.close()
            target.close()
            directory.toFile().deleteRecursively()
        }
    }

    @Test
    fun `清单条数加一减一或数组合法截短都在预览和汇总报告`() {
        val cases = listOf(
            Triple("declared-more", 2, 3L),
            Triple("declared-less", 2, 1L),
            Triple("truncated-array", 1, 2L),
        )
        for ((label, actual, declared) in cases) {
            fixture { directory, _, importer ->
                val archive = directory.resolve("$label.zip")
                val counts = defaultCounts() + ("sources" to declared)
                writeZip(archive, sectionsWithSources(actual), manifest(counts = counts))

                val preview = importer.preview(archive)
                val warning = preview.warnings.single {
                    it.startsWith("完整性：模块 sources（bookSource.json）清单声明")
                }
                assertTrue(warning, warning.contains("清单声明 $declared 条"))
                assertTrue(warning, warning.contains("原始数组实际 $actual 条"))

                val summary = importer.import(archive)
                assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
                assertEquals(actual, summary.sources)
            }
        }
    }

    @Test
    fun `清单声明条目缺失时明确告警且不补造数据`() {
        fixture { directory, database, importer ->
            val archive = directory.resolve("missing.zip")
            val sections = baseSections().filterNot { it.first == "bookSource.json" }
            writeZip(archive, sections, manifest())

            val preview = importer.preview(archive)
            val warning = preview.warnings.single { it.startsWith("完整性：模块 sources") }
            assertTrue(warning, warning.contains("声明条目 bookSource.json，但包内缺失"))
            assertTrue(preview.sections.none { it.id == "sources" })

            val summary = importer.import(archive)
            assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
            assertEquals(0, summary.sources)
            assertTrue(database.listSources(null).isEmpty())
        }
    }

    @Test
    fun `原始数组长度一致但含无效对象时完整性通过且逐项错误另算`() {
        fixture { directory, _, importer ->
            val archive = directory.resolve("invalid-item.zip")
            val sections = sectionsWithSources(1).map { (name, text) ->
                name to if (name == "bookSource.json") "[$sourceOne,{}]" else text
            }
            writeZip(archive, sections, manifest(counts = defaultCounts() + ("sources" to 2L)))

            val preview = importer.preview(archive)
            val summary = importer.import(archive)
            assertTrue(
                preview.warnings.any {
                    it.startsWith("完整性：已按 v1 清单核对") && it.contains("不校验内容哈希")
                },
            )
            assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
            assertEquals(1, summary.sources)
            assertTrue("坏条目仍走原有逐项错误口径：${summary.errors}", summary.errors.isNotEmpty())
        }
    }

    @Test
    fun `损坏清单缺少模块或版本为字符串时只告警不阻断可读数据`() {
        val cases = listOf(
            "broken-json" to """{"exporter":"legadoQ"""",
            "missing-modules" to """{"exporter":"legadoQ","manifestVersion":1}""",
            "string-version" to
                """{"exporter":"legadoQ","manifestVersion":"1","modules":{}}""",
        )
        for ((label, manifestText) in cases) {
            fixture { directory, _, importer ->
                val archive = directory.resolve("$label.zip")
                writeZip(archive, baseSections(), manifestText)

                val preview = importer.preview(archive)
                val integrityWarning = preview.warnings.single { it.startsWith("完整性：") }
                assertTrue(integrityWarning, integrityWarning.contains("未做完整性核对"))
                assertTrue(integrityWarning, !integrityWarning.contains("已按 v1 清单核对"))

                val summary = importer.import(archive)
                assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
                assertEquals(1, summary.sources)
            }
        }
    }

    @Test
    fun `有效清单漏掉预期模块时报告未声明而不阻断导入`() {
        fixture { directory, _, importer ->
            val archive = directory.resolve("missing-module.zip")
            val moduleOrder = expectedEntries().keys.filterNot { it == "sources" }
            writeZip(archive, baseSections(), manifest(moduleOrder = moduleOrder))

            val preview = importer.preview(archive)
            val warning = preview.warnings.single { it.startsWith("完整性：") }
            assertTrue(warning, warning.contains("清单未声明模块 sources"))
            assertTrue(warning, warning.contains("bookSource.json"))

            val summary = importer.import(archive)
            assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
            assertEquals(1, summary.sources)
        }
    }

    @Test
    fun `清单声明非预期条目名时不冒充已核对`() {
        fixture { directory, _, importer ->
            val archive = directory.resolve("wrong-entry-name.zip")
            val sections = baseSections().filterNot { it.first == "bookSource.json" } +
                ("shadow.json" to "[$sourceOne]")
            writeZip(
                archive,
                sections,
                manifest(entries = expectedEntries() + ("sources" to "shadow.json")),
            )

            val preview = importer.preview(archive)
            val warning = preview.warnings.single { it.startsWith("完整性：") }
            assertTrue(warning, warning.contains("模块 sources 声明条目 shadow.json"))
            assertTrue(warning, warning.contains("本机 v1 预期条目 bookSource.json"))
            assertTrue(warning, warning.contains("未核对该模块"))

            val summary = importer.import(archive)
            assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
            assertEquals(0, summary.sources)
        }
    }

    @Test
    fun `异常路径条目被判无效且同名歧义不任选一项证明完整`() {
        fixture { directory, _, importer ->
            val unsafeArchive = directory.resolve("unsafe-entry.zip")
            val unsafeEntries = expectedEntries() + ("sources" to "../bookSource.json")
            writeZip(unsafeArchive, baseSections(), manifest(entries = unsafeEntries))

            val unsafePreview = importer.preview(unsafeArchive)
            val unsafeWarning = unsafePreview.warnings.single { it.startsWith("完整性：") }
            assertTrue(unsafeWarning, unsafeWarning.contains("modules.sources.entry"))
            assertTrue(unsafeWarning, unsafeWarning.contains("未做完整性核对"))
            val unsafeSummary = importer.import(unsafeArchive)
            assertEquals(unsafePreview.warnings.filter { it.startsWith("完整性：") }, unsafeSummary.warnings)
            assertEquals(1, unsafeSummary.sources)
        }
        fixture { directory, _, importer ->
            val ambiguousArchive = directory.resolve("ambiguous.zip")
            val sections = baseSections().filterNot { it.first == "bookSource.json" } + listOf(
                "a/bookSource.json" to "[$sourceOne]",
                "b/bookSource.json" to "[$sourceTwo]",
            )
            writeZip(ambiguousArchive, sections, manifest())

            val preview = importer.preview(ambiguousArchive)
            val warning = preview.warnings.single {
                it.startsWith("完整性：模块 sources") && it.contains("条目名歧义")
            }
            assertTrue(warning, warning.contains("bookSource.json"))
            val summary = importer.import(ambiguousArchive)
            assertEquals(preview.warnings.filter { it.startsWith("完整性：") }, summary.warnings)
        }
    }

    @Test
    fun `无清单旧包和裸 JSON 不产生完整性告警噪音`() {
        fixture { directory, _, importer ->
            val archive = directory.resolve("legacy.zip")
            writeZip(archive, baseSections(), null)
            val preview = importer.preview(archive)
            val summary = importer.import(archive)
            assertTrue(preview.warnings.none { it.startsWith("完整性：") })
            assertTrue(summary.warnings.isEmpty())
            assertEquals(1, summary.sources)
        }
        fixture { directory, _, importer ->
            val bare = directory.resolve("sources.json")
            Files.writeString(bare, "[$sourceOne]")
            val preview = importer.preview(bare)
            val summary = importer.import(bare)
            assertTrue(preview.warnings.none { it.startsWith("完整性：") })
            assertTrue(summary.warnings.isEmpty())
            assertEquals(1, summary.sources)
        }
    }

    private fun fixture(block: (Path, Database, BackupImporter) -> Unit) {
        val directory = Files.createTempDirectory("legado-manifest-integrity-")
        val database = Database(directory.resolve("target.sqlite").toString())
        try {
            database.initialize()
            block(directory, database, BackupImporter(database))
        } finally {
            database.close()
            directory.toFile().deleteRecursively()
        }
    }

    private fun expectedEntries(): LinkedHashMap<String, String> = linkedMapOf(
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
        counts: Map<String, Long> = defaultCounts(),
        entries: Map<String, String> = expectedEntries(),
        moduleOrder: List<String> = expectedEntries().keys.toList(),
    ): String = buildJsonObject {
        put("exporter", JsonPrimitive("legadoQ"))
        put("exporterVersion", JsonPrimitive("test"))
        put("manifestVersion", JsonPrimitive(1))
        put("schemaUserVersion", JsonPrimitive(1))
        put("modules", buildJsonObject {
            moduleOrder.forEach { key ->
                put(key, buildJsonObject {
                    put("entry", JsonPrimitive(entries.getValue(key)))
                    put("count", JsonPrimitive(counts.getValue(key)))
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

    private fun sectionsWithSources(count: Int): List<Pair<String, String>> {
        val sources = listOf(sourceOne, sourceTwo).take(count).joinToString(",")
        return baseSections().map { (name, text) ->
            name to if (name == "bookSource.json") "[$sources]" else text
        }
    }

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
