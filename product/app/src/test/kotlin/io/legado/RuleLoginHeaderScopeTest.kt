package io.legado

import io.legado.rules.isSameSite
import io.legado.rules.registrableDomainOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * R04：登录头按「同站」（注册域）判定。
 *
 * 只测纯函数，不走网络：`RuleHttpRedirectTest` 已有的两条 IP 用例覆盖了
 * 「不同站剥掉 / 同 host 保留」两端；这里补注册域粒度本身，
 * 因为端到端同站子域用例需要可解析的公网域名，离线环境跑不了。
 */
class RuleLoginHeaderScopeTest {

    @Test
    fun `同注册域的子域算同站`() {
        assertTrue(isSameSite("www.example.com", "img.example.com"))
        assertTrue(isSameSite("m.example.com", "www.example.com"))
    }

    @Test
    fun `多段 TLD 按三级折取`() {
        assertEquals("example.com.cn", registrableDomainOf("www.example.com.cn"))
        assertTrue(isSameSite("www.example.com.cn", "img.example.com.cn"))
        assertFalse(isSameSite("www.example.com.cn", "img.other.com.cn"))
    }

    @Test
    fun `不同注册域一律跨站`() {
        assertFalse(isSameSite("example.com", "example.org"))
        assertFalse(isSameSite("8.8.8.8", "1.1.1.1"))
        assertFalse(isSameSite("example.com", "sub.example.com.evil.net"))
        assertFalse(isSameSite("example.com", "example.com.evil.net"))
    }

    @Test
    fun `大小写、结尾点与端口不影响判定`() {
        assertTrue(isSameSite("WWW.Example.COM.", "img.example.com"))
        assertTrue(isSameSite("example.com", "example.com:8080"))
        assertEquals("example.com", registrableDomainOf("Example.COM:443"))
    }

    @Test
    fun `取不到域名时保持原有行为（仍视为同站）`() {
        assertTrue(isSameSite(null, "example.com"))
        assertTrue(isSameSite("example.com", null))
        assertTrue(isSameSite("", ""))
        assertTrue(isSameSite("localhost", "localhost"))
    }

    @Test
    fun `co_uk 等多段 TLD 不误判为三字注册域`() {
        assertEquals("example.co.uk", registrableDomainOf("a.b.example.co.uk"))
        assertTrue(isSameSite("a.b.example.co.uk", "c.example.co.uk"))
    }
}
