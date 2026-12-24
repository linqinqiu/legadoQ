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

    /**
     * **已知差异的现状快照**（不是认可的行为）。
     *
     * 上游 `utils/NetworkUtils.kt` 的 `getSubDomain()` 查 okhttp `PublicSuffixDatabase`
     * （完整 PSL）：`github.io`、`blogspot.com`、`s3.amazonaws.com` 本身就是公共后缀，
     * 所以 `alice.github.io` 的 eTLD+1 是它自己。我们这张 16 条表没有这些项，
     * 于是**不同站点被折进同一个凭据桶**，登录头也会被当同站带出去。
     *
     * 这条判据故意钉住"当前过度折叠"：随包 PSL 落地那天它会变红，那时把预期改成上游结果
     * （各自独立），并在 `product/docs/compatibility.md` §4.1 划掉该差异。
     * 别把它当"设计如此"直接改断言。
     */
    @Test
    fun `未收录的多段公共后缀会被过度折叠（待人裁决是否随包 PSL）`() {
        assertEquals("github.io", registrableDomain("alice.github.io"))
        assertEquals("github.io", registrableDomain("bob.github.io"))
        assertEquals("blogspot.com", registrableDomain("a.blogspot.com"))
        assertEquals("amazonaws.com", registrableDomain("bucket.s3.amazonaws.com"))
        // 表里已收录的与上游一致：
        assertEquals("b.co.uk", registrableDomain("a.b.co.uk"))
        assertEquals("example.com.cn", registrableDomain("www.example.com.cn"))
    }
}
