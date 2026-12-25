package io.legado.data.db

import io.legado.HOST_IN_URL
import io.legado.data.parseCookiePairs
import io.legado.registrableDomain
import java.net.URI

/**
 * Cookie 桶与解析工具：从 `Database.kt` / `CookieDao.kt` 拆出的纯函数，
 * 不依赖 `Database` 实例，可被 `Migration.kt` 直接调用。
 */

/**
 * 从 URL 或裸域名推断注册域桶名 —— 这条规则的唯一实现，`Database.cookieBucket`
 * 反过来委托到这里（此前两份逐字重复，会对同一个 URL 判出不同桶）。
 *
 * 主机名提取用根包共享的 [HOST_IN_URL]，注册域折取用根包 [registrableDomain]：
 * 于是 `data → source.WebViewProxy` 这条反向依赖也少一处。
 */
fun cookieBucket(urlOrHost: String): String {
    val host = runCatching { URI(urlOrHost).host }.getOrNull()?.takeIf { it.isNotBlank() }
        ?: HOST_IN_URL.find(urlOrHost)?.groupValues?.get(1)?.lowercase()?.trim('.', ' ')
        ?: urlOrHost.trim().lowercase().trim('/').substringBefore('/').substringBefore(':')
    return registrableDomain(host)
}

/**
 * 解析 Cookie 字符串为键值映射。
 *
 * 解析实现只在 `data/CookieDao.kt` 的 [parseCookiePairs] 一处 —— 两套解析器迟早对同一个
 * 串判出不同键值（本仓库在 Cookie 上栽过一次：登录弹层与落库用的解析不同）。
 */
fun parseCookieString(cookieStr: String): Map<String, String> =
    parseCookiePairs(cookieStr)
