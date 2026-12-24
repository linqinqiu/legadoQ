package io.legado

/**
 * 主机名 → 可注册域（eTLD+1 近似）的**唯一**实现。
 *
 * 为什么要有这一个文件：同一条规则原先写了两遍 —— `source/WebViewProxy.registrableDomain`
 * 给凭据归桶与代理白名单用，`rules/RuleUrlSupport.registrableDomainOf` 给「登录头是否发往
 * 同站」用。两处各自演化过一次（一处剥 `host:port`、一处不剥），后果是同一个主机名在
 * 「Cookie 存进哪个桶」和「登录头该不该带」上被判成不同站点：表现不是报错，而是
 * 登录态莫名其妙丢了，或 A 站凭据被发到 B 站。
 *
 * `rules/` 不得 import `source/` 的具体实现（`ArchitectureBoundaryTest` 钉着），所以公共实现
 * 放在根包 `io.legado`，与 `TextDecoding.kt` 的字符集判定同一套纪律。
 *
 * 上游对照（`LegadoTeam/legado` @ `330e606`）：**思路一致，精度不一致**。
 * - 一致：上游也按注册域比较，`model/analyzeRule/AnalyzeUrl.kt` 的 `isLoginHeaderSite()`
 *   用 `NetworkUtils.getSubDomain()` 的结果判「登录头该不该发」，
 *   `help/http/CookieStore.kt` 的 `saveCookie()` / `getCookie()` 也按它归 Cookie 桶。
 * - 不一致：上游 `utils/NetworkUtils.kt` 的 `getSubDomain()` 走
 *   `okhttp3.internal.publicsuffix.PublicSuffixDatabase`（完整 PSL），我们是下面这张
 *   手抄的 16 条多段后缀表。后果是 PSL 里存在、表里没有的后缀会被过度折叠：
 *   `alice.github.io` 与 `bob.github.io` 都折成 `github.io`（上游给的是各自 eTLD+1），
 *   `*.blogspot.com`、`*.amazonaws.com` 同理 —— 表现为**不同站点共用一个凭据桶**，
 *   登录头也会被当成同站带过去。本仓没引 okhttp，收不到那份 PSL 数据。
 * - 处置：已作为差异台账记入 `product/docs/compatibility.md` §4.1「注册域是启发式近似」，
 *   是否随包 public suffix 列表属新增数据资产 + 依赖决策，待人裁决。裁决前**不要**把这里
 *   当成上游等价实现来引用。
 */

/** IP 直连的书源（库里就有 `http://154.37.154.143/` 这种）不能按"最后两段"归桶，整串就是域。 */
private val IPV4_PATTERN = Regex("""^\d{1,3}(\.\d{1,3}){3}$""")

/**
 * 直接抓主机名：书源模板（`{{key}}`）、中文路径、非法转义都会让 `URI()` 解析失败，
 * 所以凡是"从一个可能不合法的地址里取主机"都要走这条兜底。原先 `data/db/CookieUtil.kt`
 * 与 `source/WebViewProxy.kt` 各写了一份同样的字符类，改结束符时只会改到一边。
 */
val HOST_IN_URL = Regex("""https?://([^/\s"'<>\\:?#]+)""", RegexOption.IGNORE_CASE)

/** 常见的两段公共后缀，缺了它 `shop.example.co.uk` 会被折成 `co.uk`。 */
private val MULTI_PART_TLDS = setOf(
    "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn",
    "com.tw", "org.tw", "com.hk", "co.jp", "ne.jp", "co.uk", "com.au", "com.sg", "com.my", "com.br",
)

/**
 * 纯函数：主机名 → 注册域。IP、IPv6、localhost、单段名都原样返回。
 *
 * 端口先剥掉（`host:8080` 与 `host` 是同一个站）；IPv6 有多个冒号，原样交给下面的判断。
 */
fun registrableDomain(host: String?): String {
    var normalized = host?.lowercase()?.trim()?.trim('.') ?: return ""
    if (normalized.isEmpty()) return ""
    if (normalized.count { it == ':' } == 1) normalized = normalized.substringBefore(':')
    if (IPV4_PATTERN.matches(normalized) || normalized.contains(':')) return normalized
    val parts = normalized.split('.').filter { it.isNotEmpty() }
    if (parts.size <= 2) return normalized
    val lastTwo = parts.takeLast(2).joinToString(".")
    if (lastTwo in MULTI_PART_TLDS && parts.size >= 3) return parts.takeLast(3).joinToString(".")
    return lastTwo
}
