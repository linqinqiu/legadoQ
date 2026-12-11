package io.legado

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import io.legado.content.ContentProcessor
import io.legado.data.Database
import io.legado.data.deleteReplaceRule
import io.legado.data.exportReplaceRules
import io.legado.data.getEnabledReplaceRulesForScope
import io.legado.data.getReplaceRule
import io.legado.data.importReplaceRules
import io.legado.data.listReplaceRules
import io.legado.data.saveReplaceRule
import io.legado.data.toggleReplaceRules
import io.legado.model.ReplaceRule
import io.legado.rules.JsSandbox
import io.legado.rules.RuleRunner

class ReplaceRuleTest {

    @Test
    fun `scope matching supports global, book name, source url and exclude scope`() {
        val globalRule = ReplaceRule(id = "1", pattern = "foo", replacement = "bar", scope = null)
        assertTrue(ContentProcessor.matchesScope(globalRule, "宅魔女", "https://example.com"))

        val specificBookRule = ReplaceRule(id = "2", pattern = "foo", replacement = "bar", scope = "宅魔女,诡秘之主")
        assertTrue(ContentProcessor.matchesScope(specificBookRule, "宅魔女", "https://other.com"))
        assertTrue(ContentProcessor.matchesScope(specificBookRule, "《诡秘之主》", "https://other.com"))
        assertFalse(ContentProcessor.matchesScope(specificBookRule, "凡人修仙传", "https://other.com"))

        val excludeRule = ReplaceRule(
            id = "3",
            pattern = "foo",
            replacement = "bar",
            scope = null,
            excludeScope = "凡人修仙传"
        )
        assertTrue(ContentProcessor.matchesScope(excludeRule, "宅魔女", "https://example.com"))
        assertFalse(ContentProcessor.matchesScope(excludeRule, "凡人修仙传", "https://example.com"))
    }

    @Test
    fun `antithetical anti-theft obfuscation words correctly inverted`() {
        val sampleText = """
            “大丑阁上，你可以给他们一点时间，让他们重新筹备一些仆从军。”炽天使看了看对面审判官们身前这群魔乱舞的队伍，如此说道。魔男们是是会把强大的魔男同族当做仆从军，那是违法的，少萝茜心外微微无点良心刺痛，只可惜宅魔男还真挺希望和对方好好相处的。
        """.trimIndent()

        val rules = listOf(
            ReplaceRule(
                id = "r1",
                name = "反义词-角色与反派",
                pattern = "(大丑|宅魔男|魔男|少萝茜)",
                replacement = "@js:const map={'大丑':'小丑','宅魔男':'宅魔女','魔男':'魔女','少萝茜':'多萝茜'}; return map[result] || result;",
                isRegex = true,
                scope = "宅魔女",
                order = 1,
            ),
            ReplaceRule(
                id = "r2",
                name = "反义词-常用颠倒词",
                pattern = "(阁上|心外|无点|是是会)",
                replacement = "@js:const map={'阁上':'阁下','心外':'心里','无点':'有点','是是会':'不会'}; return map[result] || result;",
                isRegex = true,
                scope = "宅魔女",
                order = 2,
            )
        )

        val runner = RuleRunner()
        val jsSandbox = JsSandbox(runner)
        val cleaned = ContentProcessor.processContent(
            content = sampleText,
            rules = rules,
            jsSandbox = jsSandbox,
            bookName = "宅魔女",
        )

        assertTrue(cleaned.contains("小丑阁下"))
        assertTrue(cleaned.contains("魔女们不会把强大的魔女同族"))
        assertTrue(cleaned.contains("多萝茜心里微微有点良心刺痛"))
        assertTrue(cleaned.contains("宅魔女还真挺希望"))
        assertFalse(cleaned.contains("大丑阁上"))
        assertFalse(cleaned.contains("宅魔男"))
    }

    @Test
    fun `legacy rules without ids keep stable identity across retries`() {
        val path = Files.createTempFile("legado-replace-rules-legacy-id", ".sqlite").toString()
        try {
            val db = Database(path)
            db.initialize()
            val legacy = ReplaceRule(
                name = "旧包规则",
                pattern = "旧文案",
                replacement = "新文案",
                scope = "示例书",
                group = "净化",
            )

            val first = db.importReplaceRules(listOf(legacy))
            val firstId = db.listReplaceRules().single().id
            val retry = db.importReplaceRules(listOf(legacy.copy(replacement = "重试更新")))

            assertEquals(1, first.imported)
            assertEquals(0, first.updated)
            assertEquals(0, retry.imported)
            assertEquals(1, retry.updated)
            assertTrue("空 id 要派生成稳定身份", firstId.startsWith("legacy_"))
            assertEquals(firstId, db.listReplaceRules().single().id)
            assertEquals("重试应更新原行而不是堆重复规则", "重试更新", db.getReplaceRule(firstId)!!.replacement)
            db.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `database replace rules CRUD and import export`() {
        val path = Files.createTempFile("legado-replace-rules-test", ".sqlite").toString()
        try {
            val db = Database(path)
            db.initialize()

            // 1. Initial list empty
            assertEquals(0, db.listReplaceRules().size)

            // 2. Save rule
            val rule = ReplaceRule(
                name = "去广告",
                group = "净化",
                pattern = "广告.*",
                replacement = "",
                isRegex = true,
                scope = null,
            )
            val saved = db.saveReplaceRule(rule)
            assertNotNull(saved.id)
            assertEquals("去广告", saved.name)

            // 3. Query list
            val list = db.listReplaceRules()
            assertEquals(1, list.size)
            assertEquals(saved.id, list[0].id)

            // 4. Toggle
            db.toggleReplaceRules(listOf(saved.id), false)
            assertFalse(db.getReplaceRule(saved.id)!!.isEnabled)

            // 5. Batch import
            val importJson = listOf(
                ReplaceRule(name = "错字1", pattern = "大丑", replacement = "小丑", scope = "宅魔女"),
                ReplaceRule(name = "错字2", pattern = "魔男", replacement = "魔女", scope = "宅魔女"),
            )
            val res = db.importReplaceRules(importJson)
            assertEquals(2, res.imported)

            // 6. Scope filter query
            val bookRules = db.getEnabledReplaceRulesForScope("宅魔女", "https://test.com")
            assertEquals(2, bookRules.size)
            val otherRules = db.getEnabledReplaceRulesForScope("诛仙", "https://test.com")
            assertEquals(0, otherRules.size)

            // 7. Export
            val exported = db.exportReplaceRules()
            assertEquals(3, exported.size)

            // 8. Delete
            db.deleteReplaceRule(saved.id)
            assertEquals(2, db.listReplaceRules().size)

            db.close()
        } finally {
            Files.deleteIfExists(java.nio.file.Path.of(path))
        }
    }

    @Test
    fun `scopeTitle 与 scopeContent 各自决定要不要替换标题和正文`() {
        val bodyOnly = ReplaceRule(id = "b1", pattern = "大丑", replacement = "小丑", scopeTitle = false, scopeContent = true)
        val titleOnly = ReplaceRule(id = "b2", pattern = "魔男", replacement = "魔女", scopeTitle = true, scopeContent = false)

        assertEquals("大丑阁第一章", ContentProcessor.processTitle("大丑阁第一章", listOf(bodyOnly)))
        assertEquals("小丑阁上，魔男们来了", ContentProcessor.processContent("大丑阁上，魔男们来了", listOf(bodyOnly)))

        assertEquals("魔女阁第一章", ContentProcessor.processTitle("魔男阁第一章", listOf(titleOnly)))
        assertEquals("大丑阁上，魔男们来了", ContentProcessor.processContent("大丑阁上，魔男们来了", listOf(titleOnly)))

        val disabled = bodyOnly.copy(id = "b3", isEnabled = false)
        assertEquals("大丑阁第一章", ContentProcessor.processTitle("大丑阁第一章", listOf(disabled)))
        assertEquals("大丑阁上，魔男们来了", ContentProcessor.processContent("大丑阁上，魔男们来了", listOf(disabled)))
    }

    @Test
    fun `图片占位行不参与文字净化规则`() {
        val content = """
            图前
            ![图片](https://cdn.example.com/a.jpg)
            ![图片](/api/books/local/asset?bookId=abc123&path=OEBPS%2Fimages%2Fp1.png)
            图后
        """.trimIndent()
        // 用户全局规则里真实存在的那几条：把 `![` 打成破折号、半角括号转全角；外加一条正常改文字。
        val rules = listOf(
            ReplaceRule(id = "p1", pattern = "![", replacement = "——", isRegex = false),
            ReplaceRule(id = "p2", pattern = "(", replacement = "（", isRegex = false),
            ReplaceRule(id = "p3", pattern = ")", replacement = "）", isRegex = false),
            ReplaceRule(id = "p4", pattern = "图前", replacement = "开头", isRegex = false),
        )

        val cleaned = ContentProcessor.processContent(content, rules)

        assertTrue("文字规则该照常生效", cleaned.contains("开头"))
        assertFalse("占位行被文字规则改坏了: $cleaned", cleaned.contains("——"))
        assertTrue("远程图占位丢了: $cleaned", cleaned.contains("![图片](https://cdn.example.com/a.jpg)"))
        assertTrue(
            "本地资源占位丢了: $cleaned",
            cleaned.contains("![图片](/api/books/local/asset?bookId=abc123&path=OEBPS%2Fimages%2Fp1.png)"),
        )
        assertEquals(
            "占位行必须仍然独占一行",
            2,
            cleaned.lineSequence().count { it.trim().startsWith("![图片](") },
        )
    }

    @Test
    fun `去掉换行的规则不会把占位行并进句子`() {
        val content = "图前\n![图片](https://cdn.example.com/a.jpg)\n图后"
        val joinLines = ReplaceRule(id = "j1", pattern = "\\r?\\n", replacement = "")

        val cleaned = ContentProcessor.processContent(content, listOf(joinLines))

        assertEquals(
            "占位被并进句子就等于没有图: $cleaned",
            listOf("图前", "![图片](https://cdn.example.com/a.jpg)", "图后"),
            cleaned.lines(),
        )
    }

    @Test
    fun `删数字的规则也伤不到占位行`() {
        val content = "第1章\n![图片](https://cdn.example.com/a1.jpg)"
        val stripDigits = ReplaceRule(id = "d1", pattern = "\\d", replacement = "")

        val cleaned = ContentProcessor.processContent(content, listOf(stripDigits))

        assertEquals("第章\n![图片](https://cdn.example.com/a1.jpg)", cleaned)
    }

    @Test
    fun `用户真实规则里的整行删除也吃不到占位行`() {
        // 三条都是从用户那批全局规则里逐字摘出来的子式：#07 标点—— 的「行首一串非文字」、
        // #14 净化标点 与 #15 净化词语 的「整行非文字」。它们正是哨兵方案被打穿的原因 ——
        // 哨兵本身也是一整行非文字，照样被删。
        val content = """
            图前
            ![图片](https://cdn.example.com/a.jpg)
            ![图片](/api/books/local/asset?bookId=abc123&path=OEBPS%2Fimages%2Fp1.png)
            图后
        """.trimIndent()
        val lineStartGarbage = ReplaceRule(id = "g1", pattern = "(?m)^[^\\n\\wꁘ“”【】（）…]{4,}", replacement = "——")
        val stripPunctLine = ReplaceRule(id = "g2", pattern = "(?<=\\n)[^\\w「」…●]+$", replacement = "")
        val stripNonWordTail = ReplaceRule(id = "g3", pattern = "(?<=\\n)\\W+$", replacement = "")

        // 先钉住「不加保护就会被改坏」，否则这条测试是空的（规则根本碰不到占位行）。
        val raw = Regex(lineStartGarbage.pattern).replace(content, lineStartGarbage.replacement)
        assertFalse("这条规则本该打坏占位行，测试却没复现: $raw", raw.contains("![图片](https://cdn.example.com/a.jpg)"))

        val cleaned = ContentProcessor.processContent(content, listOf(lineStartGarbage, stripPunctLine, stripNonWordTail))

        assertTrue("远程图占位被改坏: $cleaned", cleaned.contains("![图片](https://cdn.example.com/a.jpg)"))
        assertTrue(
            "本地资源占位被改坏: $cleaned",
            cleaned.contains("![图片](/api/books/local/asset?bookId=abc123&path=OEBPS%2Fimages%2Fp1.png)"),
        )
        assertEquals(
            "占位行必须仍然独占一行",
            2,
            cleaned.lineSequence().count { it.trim().startsWith("![图片](") },
        )
        assertTrue("占位行两侧的文字照常保留: $cleaned", cleaned.contains("图前") && cleaned.contains("图后"))
    }

    @Test
    fun `行内与前端不认的写法不保护`() {
        // 保护范围与前端 contentImageUrl 逐字同契约：只有「整行 + http(s) 或站内绝对路径」才算占位行。
        // 行内写法、相对路径、协议相对地址前端都当普通文字，规则照常可以改它 —— 保护了也不会被渲染成图。
        val rule = ReplaceRule(id = "m1", pattern = "![", replacement = "——", isRegex = false)

        assertEquals(
            "看这张 ——图片](https://cdn.example.com/a.jpg) 真好看",
            ContentProcessor.applyRule("看这张 ![图片](https://cdn.example.com/a.jpg) 真好看", rule),
        )
        assertEquals("——图片](./images/p1.png)", ContentProcessor.applyRule("![图片](./images/p1.png)", rule))
        assertEquals("——图片](//cdn.example.com/a.jpg)", ContentProcessor.applyRule("![图片](//cdn.example.com/a.jpg)", rule))

        // 前端是 trim 之后再判整行，所以两侧带空格的整行占位同样受保护。
        val padded = "  ![图片](https://cdn.example.com/a.jpg)  "
        assertEquals(padded, ContentProcessor.applyRule(padded, rule))
    }

    @Test
    fun `没有占位行时结果与逐条规则直接替换一致`() {
        val content = "大丑阁上，魔男们来了"
        val rule = ReplaceRule(id = "n1", pattern = "魔男", replacement = "魔女", isRegex = false)

        assertEquals("大丑阁上，魔女们来了", ContentProcessor.applyRule(content, rule))
        assertEquals(content, ContentProcessor.applyRule(content, rule.copy(pattern = "")))
    }
}
