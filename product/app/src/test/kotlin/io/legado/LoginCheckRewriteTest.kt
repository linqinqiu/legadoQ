package io.legado

import io.legado.data.Database
import io.legado.data.saveSource
import io.legado.rules.RuleRunner
import io.legado.rules.checkLoginStatus
import io.legado.source.SourceCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * R35：`loginCheckJs` 的语义对齐上游（响应改写器）。
 *
 * 判据两件事：
 * 1. `checkLoginStatus` 现在把 `result` 绑成探测响应对象（官方样例首行 `var strRes = result` 不再 ReferenceError），
 *    并认改写后 `statusCode() == 500` 为登录失效；
 * 2. 抓取链路对配了 `loginCheckJs` 的源执行响应改写：脚本返回的响应对象取代原 body/status；
 *    改写后 500 判登录失效 → 刷新登录后重发一次（只重试一次）。
 */
class LoginCheckRewriteTest {

    private val sourceUrl = "https://golden.example"

    private fun newDb(): Database {
        val db = Database(Files.createTempFile("legado-login-rewrite", ".sqlite").toString())
        db.initialize()
        return db
    }

    @Test
    fun `checkLoginStatus binds result to probe response so official sample script runs`() {
        val db = newDb()
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url -> RuleRunner.Fetched(url, "<html>首页-已登录</html>", 200, emptyMap()) }
        val source = """
            {"bookSourceUrl":"$sourceUrl","bookSourceName":"样例",
             "loginCheckJs":"var strRes = result; if (strRes.body().indexOf('登录页') >= 0) return '未登录'; return 'true';"}
        """.trimIndent()
        val status = runner.checkLoginStatus(source)
        assertTrue("result 绑定后脚本应能读到响应正文并判已登录：${status.message}", status.loggedIn)
        assertTrue(status.verified)
    }

    @Test
    fun `checkLoginStatus treats rewritten status 500 as login expired`() {
        val db = newDb()
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url -> RuleRunner.Fetched(url, "<html>500</html>", 500, emptyMap()) }
        val source = """
            {"bookSourceUrl":"$sourceUrl","bookSourceName":"失效",
             "loginCheckJs":"var strRes = result; return { statusCode: function(){ return 500; }, body: function(){ return ''; } };"}
        """.trimIndent()
        val status = runner.checkLoginStatus(source)
        assertFalse("改写后 statusCode()==500 应判未登录：${status.message}", status.loggedIn)
    }

    @Test
    fun `fetch pipeline applies loginCheckJs response rewrite`() {
        val db = newDb()
        val source = """
            {"bookSourceUrl":"$sourceUrl","bookSourceName":"改写源",
             "loginCheckJs":"var strRes = result; if (strRes.body().indexOf('NEED_LOGIN') < 0) return strRes; return { statusCode: function(){ return 200; }, body: function(){ return '<html>重写后的正文</html>'; } };"}
        """.trimIndent()
        db.saveSource(SourceCodec.parse(source), null)
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url -> RuleRunner.Fetched(url, "<html>NEED_LOGIN</html>", 200, emptyMap()) }

        val body = runner.fetch("https://golden.example/book/1", sourceId = sourceUrl, database = db)
        assertEquals("<html>重写后的正文</html>", body)
    }

    @Test
    fun `fetch pipeline retries once after login-expired rewrite and returns retried response`() {
        val db = newDb()
        val source = """
            {"bookSourceUrl":"$sourceUrl","bookSourceName":"失效重试源",
             "loginCheckJs":"var strRes = result; if (strRes.body().indexOf('EXPIRED') >= 0) return { statusCode: function(){ return 500; }, body: function(){ return ''; } }; return strRes;"}
        """.trimIndent()
        db.saveSource(SourceCodec.parse(source), null)
        var calls = 0
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url ->
            calls++
            if (calls == 1) RuleRunner.Fetched(url, "<html>EXPIRED</html>", 200, emptyMap())
            else RuleRunner.Fetched(url, "<html>第二趟（已刷新登录）</html>", 200, emptyMap())
        }

        val body = runner.fetch("https://golden.example/book/2", sourceId = sourceUrl, database = db)
        assertEquals("重试后应返回第二趟的正文", "<html>第二趟（已刷新登录）</html>", body)
        assertEquals("登录失效只重试一次", 2, calls)
    }

    @Test
    fun `fetch pipeline keeps response when loginCheckJs throws`() {
        val db = newDb()
        val source = """
            {"bookSourceUrl":"$sourceUrl","bookSourceName":"脚本异常源",
             "loginCheckJs":"throw new Error('boom');"}
        """.trimIndent()
        db.saveSource(SourceCodec.parse(source), null)
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url -> RuleRunner.Fetched(url, "<html>正常正文</html>", 200, emptyMap()) }

        val body = runner.fetch("https://golden.example/book/3", sourceId = sourceUrl, database = db)
        assertEquals("脚本异常不应影响原响应", "<html>正常正文</html>", body)
    }

    @Test
    fun `fetch pipeline leaves source without loginCheckJs untouched`() {
        val db = newDb()
        val source = """{"bookSourceUrl":"$sourceUrl","bookSourceName":"无改写"}"""
        db.saveSource(SourceCodec.parse(source), null)
        var calls = 0
        val runner = RuleRunner(database = db)
        runner.fetchedFetcher = { url ->
            calls++
            RuleRunner.Fetched(url, "<html>原样</html>", 200, emptyMap())
        }

        val body = runner.fetch("https://golden.example/book/4", sourceId = sourceUrl, database = db)
        assertEquals("<html>原样</html>", body)
        assertEquals("没配 loginCheckJs 不应多请求", 1, calls)
    }
}
