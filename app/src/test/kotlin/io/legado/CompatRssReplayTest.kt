package io.legado

import io.legado.rules.RssFeedParser
import java.io.File
import org.junit.Assert
import org.junit.Assume
import org.junit.Test

/**
 * 临时夹具（跑完删除，不提交）：拿仓外真实 feed 原文喂 `RssFeedParser`，
 * 验证「无列表规则的裸 feed 直解」在真实样本上成立（compat-samples.md 台账 #3）。
 * 样本在 `E:\legado-out\compat-samples\rss`（`LEGADO_RSS_SAMPLES` 指过去），
 * `<id>.xml` 是原文、`<id>.meta.json` 带来源地址。
 */
class CompatRssReplayTest {
    @Test
    fun replay() {
        val dir = System.getenv("LEGADO_RSS_SAMPLES")?.let(::File)
        Assume.assumeTrue("先设 LEGADO_RSS_SAMPLES 指到 compat-samples\rss", dir != null && dir.isDirectory)
        val feeds = dir!!.listFiles { f -> f.name.endsWith(".xml") }!!
        Assert.assertTrue("样本目录里没有 feed", feeds.isNotEmpty())
        val rows = StringBuilder("id\titems\troot\tfirstTitle\tfirstLink\terror\n")
        feeds.sortedBy { it.name }.forEach { xml ->
            val id = xml.nameWithoutExtension
            val meta = File(dir, "$id.meta.json").takeIf { it.exists() }?.readText().orEmpty()
            val url = Regex(""""url"\s*:\s*"([^"]+)""").find(meta)?.value ?: "unknown"
            val result = runCatching { RssFeedParser.parse(xml.readText(), url) }
            val items = result.getOrNull()
            val first = items?.firstOrNull()
            rows.append(id).append('\t')
                .append(if (items == null) "-（不是可识别的 feed）" else items.size.toString()).append('\t')
                .append(first?.let { "有正文" } ?: "—").append('\t')
                .append((first?.title ?: "").take(28)).append('\t')
                .append((first?.link ?: "").take(40)).append('\t')
                .append((result.exceptionOrNull()?.message ?: "").replace('\n', ' ').take(80))
                .append('\n')
        }
        File(dir, "rss-replay.tsv").writeText(rows.toString())
        println(rows)
    }
}
