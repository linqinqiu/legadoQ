package io.legado

import io.legado.data.Database
import io.legado.data.cookieBucket
import io.legado.rules.registrableDomainOf
import io.legado.source.WebViewProxy
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 注册域（eTLD+1）折取的**单一来源**回归。
 *
 * 这条规则原本有三处入口：根包 [registrableDomain]、`source/WebViewProxy.registrableDomain`、
 * `rules/RuleUrlSupport.registrableDomainOf`，后两份曾各自复制一遍实现，且已经漂移过一次
 * （一份剥 `host:port`、一份不剥）。后果不是报错，而是同一个主机在
 * 「Cookie 存进哪个桶」和「登录头该不该带」上被判成不同站点，所以钉住三处必须同值。
 *
 * Cookie 归桶（`data/db/CookieUtil.kt` 的纯函数与 `Database.cookieBucket` 扩展）也一并钉住，
 * 因为真正被写进库里的键来自它。
 */
class RegistrableDomainTest {

    private val cases = listOf(
        "www.example.com" to "example.com",
        "Example.COM:443" to "example.com",
        "shop.example.co.uk" to "example.co.uk",
        "a.b.example.co.uk" to "example.co.uk",
        "www.example.com.cn" to "example.com.cn",
        "sub.a.test" to "a.test",
        "localhost" to "localhost",
        "154.37.154.143" to "154.37.154.143",
        "127.0.0.1:8080" to "127.0.0.1",
        // IPv6 字面量本身含多个冒号，不剥端口（改前后两份实现都这样）；真实调用点传的是
        // URI.host，已经不带端口，所以这里只钉"不剥"这个现状，别让它悄悄变。
        "[::1]:1234" to "[::1]:1234",
        "[::1]" to "[::1]",
        "a.test:8080" to "a.test",
    )

    @Test
    fun `三个入口对同一主机必须给出同一个注册域`() {
        for ((host, expected) in cases) {
            assertEquals("$host 根包实现", expected, registrableDomain(host))
            assertEquals("$host WebViewProxy 委托", expected, WebViewProxy.registrableDomain(host))
            assertEquals("$host rules 委托", expected, registrableDomainOf(host))
        }
    }

    @Test
    fun `带端口的地址不另起一个 Cookie 桶`() {
        val path = Files.createTempFile("legado-registrable-domain", ".sqlite").toString()
        val database = Database(path)
        try {
            for ((url, expected) in listOf(
                "https://sub.a.test/book/1" to "a.test",
                "https://a.test:8443/x" to "a.test",
                "a.test:8080" to "a.test",
                "  A.TEST/  " to "a.test",
                "http://127.0.0.1:1234/x" to "127.0.0.1",
                "https://www.example.com.cn/m" to "example.com.cn",
            )) {
                assertEquals("$url 该归到 $expected", expected, database.cookieBucket(url))
                assertEquals("$url 归桶结果已是注册域", expected, registrableDomain(database.cookieBucket(url)))
            }
        } finally {
            database.close()
        }
    }
}
