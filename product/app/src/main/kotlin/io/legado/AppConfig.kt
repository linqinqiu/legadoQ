package io.legado

/**
 * 集中读取"可调阈值"的环境变量。**默认值一律等于改造前源码里的写死值**，
 * 所以不设任何 env 时行为与现在完全一致；只有显式设置才改变。目的：把散落的
 * 魔数变成使用者可自定义的旋钮（开源「支持自定义」），不必改源码重编译。
 *
 * 全部项见 `product/.env.example`（唯一的用户可读清单；`product/app/README.md` 那张表只讲
 * `ServerConfig` 的绑定项，不含这里的旋钮）。新增键必须同时写进 `.env.example`，
 * `AppConfigEnvWiringTest` 会查。
 */
object AppConfig {
    private val env: Map<String, String> = System.getenv()

    /**
     * 解析时记账：`key → 该键解析出来的生效值`（字符串形状，与字段的 `toString()` 对齐）。
     *
     * 存在的理由只有一个：**「字段真的读这个键」这件事没法从字段值反推**。`System.getenv()`
     * 进程级只读，判据既不能改 env，也不能为每个取值起一个新进程；env 全未设时，一个读错键、
     * 或键名少写一个字母的字段，值与默认值完全一样，静态看毫无差别。有了这本账，判据才能
     * 断言「`LEGADO_JS_HOST_BYTES` 被读过，且读出来的就是 `jsHostBytes` 的值」。
     *
     * 记账点是解析函数与**带 `coerceIn` 的字段**两处：字段上的记账后写，覆盖掉夹取前的原值，
     * 所以账本里存的始终是字段最终生效值。
     */
    private val envReads = LinkedHashMap<String, String>()

    private fun record(key: String, value: String): String = value.also { envReads[key] = it }

    /** 某个环境变量本次进程内的生效值；从没被读过则为 null。供判据验证接线。 */
    internal fun effectiveValue(key: String): String? = envReads[key]

    /** 本次进程内真正被读过的全部环境变量名。 */
    internal fun readKeys(): Set<String> = envReads.keys.toSet()

    private fun int(key: String, default: Int): Int =
        record(key, (env[key]?.trim()?.toIntOrNull() ?: default).toString()).toInt()

    private fun long(key: String, default: Long): Long =
        record(key, (env[key]?.trim()?.toLongOrNull() ?: default).toString()).toLong()

    private fun str(key: String, default: String): String =
        record(key, env[key]?.trim()?.takeIf { it.isNotEmpty() } ?: default)

    /** 带上下限的整数项。夹取后重新记账，账本里存的是字段最终生效值而不是夹取前的原值。 */
    private fun intIn(key: String, default: Int, range: IntRange): Int =
        record(key, int(key, default).coerceIn(range).toString()).toInt()

    /** Ktor CIO 引擎处理请求与写响应的分组线程数。 */
    /**
     * `Dispatchers.IO` 的并行度（`kotlinx.coroutines.io.parallelism`）。
     *
     * 这才是 CIO 引擎真正受用的旋钮：请求处理与响应写都跑在 `Dispatchers.IO` 上，
     * 而停读的客户端各自占住一条线程做**阻塞写**（不是挂起）。
     * 默认并行度是 max(64, 核数) —— 24 个停读连接就能把池占满，
     * 无关请求的轻量工作跟着排队，`/healthz` 要等 15 秒。
     *
     * （原来这里放的是 `callGroupSize`，而那个属性**在 CIO 引擎上不存在** ——
     * 它属于 Netty 引擎，给 CIO 设它不报错也不起作用。）
     *
     * 见 `tools/verify/stalled-client-check.mjs`。
     */
    val ioParallelism: Int = intIn("LEGADO_IO_PARALLELISM", 200, 8..1024)

    /** 多书源并发搜索的并发上下限（按 CPU 核数在此区间内取）。 */
    val searchConcurrencyMin: Int = int("LEGADO_SEARCH_CONCURRENCY_MIN", 16)
    val searchConcurrencyMax: Int = int("LEGADO_SEARCH_CONCURRENCY_MAX", 32)

    /** 每个书源的搜索超时（毫秒）。 */
    val searchTimeoutMs: Long = long("LEGADO_SEARCH_TIMEOUT_MS", 30_000L)

    /**
     * POST `/api/search` 与 WS `/api/search/stream` 的整批预算（毫秒）。
     * 单源超时管不住大量慢源分批执行的总耗时。到点保留部分结果：POST 用
     * X-Search-Truncated/Completed/Total 响应头，WS 用 done.truncated/message 明示。
     * 单源包装会发线程中断；WS 结构化收尾仍要求源实现响应取消或中断。
     *
     * 设为 0 表示不限制（回到旧行为，调用方自己兜超时）。
     */
    val searchTotalTimeoutMs: Long = long("LEGADO_SEARCH_TOTAL_TIMEOUT_MS", 60_000L)

    /**
     * 一次对话里最多让模型调几轮工具。
     *
     * 原来是 `Agent.MAX_TOOL_ROUNDS` 写死的 6。调到可配置不是为了"能改大"，
     * 而是为了**能改小**：接的模型很笨时会反复调同一个工具，把一次对话拖成十几次外呼；
     * 那时要能把它压到 2~3 轮，不必重新编译。
     */
    val aiMaxToolRounds: Int = intIn("LEGADO_AI_MAX_TOOL_ROUNDS", 6, 1..20)

    /** 单次工具结果塞回模型上下文的字符上限。默认 4000（约 2 KB 中文）。 */
    val aiMaxToolData: Int = intIn("LEGADO_AI_MAX_TOOL_DATA", 4000, 500..20000)

    /**
     * 整轮对话的字符预算（默认 24000，约 1.2 万汉字）。超过后从**最旧的整轮**开始丢，
     * system 段与最后一条用户消息永远保留。按字符而不是 token：这层不引分词器，
     * 中英混排下字符数已经足够稳定，且这个值只用来"别把整本书塞进去"。
     */
    val aiMaxContextChars: Int = intIn("LEGADO_AI_MAX_CONTEXT_CHARS", 24000, 4000..200000)

    /** 提示词预设每轮最多注入多少字符（默认 6000）。超出预算的预设整条不注入，不截半句。 */
    val aiMaxPromptChars: Int = intIn("LEGADO_AI_MAX_PROMPT_CHARS", 6000, 0..40000)

    /** 整书离线缓存的分片并发数。 */
    val cacheConcurrency: Int = int("LEGADO_CACHE_CONCURRENCY", 4)

    /** SQLite 只读连接池上限。 */
    val dbPoolSize: Int = int("LEGADO_DB_POOL_SIZE", 16)

    /**
     * 启动时给库做文件级快照（`VACUUM INTO`）保留几份，落在 `<库同目录>/backups/`。
     * 默认 5 份；`0` 关闭自动快照。大库每次启动都整库拷贝代价真实，所以下面用间隔再收一道。
     */
    val dbSnapshotKeep: Int = intIn("LEGADO_DB_SNAPSHOT_KEEP", 5, 0..50)

    /**
     * 两次自动快照的最小间隔（毫秒，默认 12 小时）。距上次快照不足这个点就跳过本次启动，
     * 避免"一天重启十次"反复 VACUUM 整库；也满足"每天至少有一份可回滚副本"。
     * `0` 表示不设间隔、每次启动都拍（此时只由 keep 决定保留几份）。
     */
    val dbSnapshotMinIntervalMs: Long = long("LEGADO_DB_SNAPSHOT_MIN_INTERVAL_MS", 12 * 60 * 60 * 1000L)

    /** Edge-TTS 结果缓存条目上限。 */
    val edgeTtsCacheMax: Int = int("LEGADO_EDGE_TTS_CACHE_MAX", 250)

    /**
     * Edge-TTS 握手用的完整 Chromium 版本号（Sec-MS-GEC-Version 与 UA 都据此派生）。
     * 微软改协议时改这里即可，不必重编译——旧值会导致合成静默返回 0 字节。
     */
    val edgeTtsChromiumVersion: String = str("LEGADO_EDGE_TTS_CHROMIUM_VERSION", "143.0.3650.75")

    /** 朗读会话空闲多久回收 / 单会话最长寿命（毫秒）。 */
    val ttsIdleTimeoutMs: Long = long("LEGADO_TTS_IDLE_TIMEOUT_MS", 10 * 60 * 1000L)
    val ttsMaxLifetimeMs: Long = long("LEGADO_TTS_MAX_LIFETIME_MS", 6 * 60 * 60 * 1000L)

    /** 书源订阅自动更新的周期（毫秒）。 */
    val subscriptionUpdateMs: Long = long("LEGADO_SUBSCRIPTION_UPDATE_MS", 6 * 60 * 60 * 1000L)

    /**
     * 单次书源 JS 执行的墙钟上限（毫秒，默 30000）。书源 mainJs/规则是不可信脚本，
     * 一条 `while(true)` 会占死一条工作线程；合法规则都是毫秒级，这个宽上限只砍失控循环。
     */
    val jsTimeoutMs: Long = long("LEGADO_JS_TIMEOUT_MS", 30_000L)

    /**
     * 每源并发率（书源 `concurrentRate`）这一次请求最多等多久（毫秒，默 10000；设 0 = 关闭限速）。
     *
     * 上游 `ConcurrentRateLimiter` 是**无限等**（等的人是正在看书的用户）；服务端这里等待者可能是
     * 批量体检的 16 路并行、缓存预取、或 JS 的 `ajaxAll` 线程池，无限等会把 IO 线程一起拖住。
     * 因此给一个预算：窗口短于此值就静静排过去（源的 `"1/500"` 之类几乎无感），
     * 只有源把间隔写得离谱（如 `"1/60000"`）才会在预算耗尽后**点名报错**，让人看出是源自己的配置。
     */
    val concurrentRateWaitMs: Long = long("LEGADO_CONCURRENT_RATE_WAIT_MS", 10_000L)

    /** 默认 64MB。抽成常量是为了判据能引用同一个数，而不是再抄一遍 `64 * 1024 * 1024`。 */
    internal const val DEFAULT_JS_HOST_BYTES = 64L * 1024 * 1024

    /**
     * 单次书源 JS 执行**累计**可分配的宿主字节数（默 64MB）。
     *
     * 单次上限（8MB / 16MB）挡不住"多次小额、脚本保留"：合法的一次 `copyOf` 乘以循环次数
     * 就是数百 MB，而这类开销不耗 Rhino 指令，墙钟守卫看不见。这条预算只记账在三个分配闸口
     * （`requireAllowedLength` / `requireStringBuilderWithinLimit` / `GzipLimits`），
     * 网络响应体不计入 —— 所以 64MB 对真实源是很宽的量。
     * 设 `0` 表示不设限（排障时可临时关掉）。
     */
    val jsHostBytes: Long = resolveJsHostBytes(env["LEGADO_JS_HOST_BYTES"])
        .also { record("LEGADO_JS_HOST_BYTES", it.toString()) }

    /**
     * `LEGADO_JS_HOST_BYTES` 的映射规则。
     *
     * 独立成纯函数才可判据：`System.getenv()` 在 JVM 里进程级只读，改不了 env 去驱动
     * [jsHostBytes] 的静态初始化，只能在类初始化前起新进程 —— 那不是一个单测该付的代价。
     *
     * - 未设 / 空白 / 非数字 → [default]（64MB）
     * - 正数 → 原值
     * - `0` 与负数 → [Long.MAX_VALUE]，即不设限。负数没有别的合理含义：若按"上限 -5 字节"
     *   去理解，第一条脚本就会被拒，等于把一次手误变成整个 JS 规则面不可用。
     */
    internal fun resolveJsHostBytes(raw: String?, default: Long = DEFAULT_JS_HOST_BYTES): Long {
        val parsed = raw?.trim()?.toLongOrNull() ?: default
        return if (parsed > 0) parsed else Long.MAX_VALUE
    }

    /** 目录 / 正文分页抓取的最大页数。 */
    val maxTocPages: Int = int("LEGADO_MAX_TOC_PAGES", 40)
    val maxContentPages: Int = int("LEGADO_MAX_CONTENT_PAGES", 30)

    // ———— AI 接入框架（io.legado.ai）————
    //
    // 从前这组能力只有一个开关：系统属性 `-Dai.debug`。想让"进程内 AI 连接"在正式部署里
    // 也能用（而不只是本地自检），就得改启动脚本加 JVM 参数 —— 对一个自托管程序来说太窄。
    // 现在补一条环境变量通道，两者**取或**：任一为真即启用。默认都关，行为与从前一致。

    /**
     * 是否启用 AI 接入框架的进程内自检与对外句柄。
     * `true` / `1` / `yes` / `on` 视为启用（大小写不敏感）；其它值或未设置 = 关闭。
     * 与系统属性 `-Dai.debug` 取或 —— 老用法照常有效。
     *
     * 注意这是 `get()` 计算属性而不是 val：环境变量在进程启动时就定了，但系统属性
     * 可以在运行期改（测试、嵌入式宿主、调试器都会这么干）。写成 val 的话，
     * `object` 初始化那一刻就把结果冻住，之后 `System.setProperty("ai.debug", …)` 完全无效 ——
     * 那会让"向后兼容 -Dai.debug"变成一句假话。
     */
    val aiEnabled: Boolean
        get() = flag("LEGADO_AI_ENABLED") || System.getProperty("ai.debug") != null

    /**
     * 是否允许外部注册的工具**注销内置工具**（默认 false）。
     * 保持 false：插件只能增删自己注册的工具，摘不掉 `source.delete` 这类核心能力。
     * 只有明确知道自己要干什么的部署才该打开。
     */
    val aiAllowRemovingBuiltinTools: Boolean = flag("LEGADO_AI_ALLOW_REMOVING_BUILTIN_TOOLS")

    /**
     * 是否允许把服务绑定到**非回环**地址（默认 false）。
     *
     * 默认拒绝的理由：这台服务不设身份 —— 没有账号、没有 token，写操作唯一的保护是
     * 「浏览器跨站会带 Origin」这一件事。一旦监听 `0.0.0.0`，局域网里任何能访问到这台机器的
     * 东西都能直接读写整库、读走 `agent-profiles.json` 里的明文密钥。
     *
     * 但容器部署又必须绑 `0.0.0.0`（容器内的 127.0.0.1 宿主访问不到），所以留这个显式开关：
     * `LEGADO_ALLOW_EXTERNAL_BIND=1`。打开时会打一条警告日志，把"安全边界已经交给部署方"
     * 这句话说出来，而不是静默放行。
     *
     * 写成 `get()` 而不是 `val`：测试与嵌入式宿主会改环境变量缓存，计算属性才不会被冻住。
     */
    val allowExternalBind: Boolean
        get() = flag("LEGADO_ALLOW_EXTERNAL_BIND")

    /**
     * 可选的对外访问 token（默认未设 = 服务完全不设身份，行为与历史版本逐字节一致）。
     *
     * 设了之后：来源不是回环的请求必须带 `Authorization: Bearer <token>` 或 `?token=<token>`；
     * 回环来源（本机界面、容器内自连）豁免。这是「不设身份」产品决策的增量补充而非推翻：
     * 单机用户永远无感，只有显式要对外提供服务的人才承担鉴权义务。
     *
     * 只从环境变量读，不自动生成、不落盘（负责人 2026-11-23 决策取"只认环境变量"）：
     * 与 `LEGADO_ALLOW_EXTERNAL_BIND` 并列，`AppConfigEnvWiringTest` 可断言这个键被读过。
     * 未设/空串都当作未设。token 值不写进任何日志（S1 的 LogRedaction 会擦 Authorization 与 ?token=）。
     */
    val accessToken: String?
        get() = record("LEGADO_ACCESS_TOKEN", env["LEGADO_ACCESS_TOKEN"]?.trim() ?: "")
            .takeIf { it.isNotEmpty() }

    /**
     * 意见收集中转的 Supabase 项目地址 / anon public key（2026-11-24）。
     *
     * 两者都必须显式配置才启用 `/api/feedback`：未设时端点回 409 feedback_not_configured，
     * 界面继续走既有的 GitHub Issue 反馈入口。anon key 只在服务端持有、不随前端 bundle 分发
     * （前端拿到的只是本地随机 token 的 SHA-256），且真正的安全边界是 Supabase 的 RLS，不是 key。
     * 与 accessToken 一样只认环境变量、不落盘、不进日志；AppConfigEnvWiringTest 可断言读过。
     */
    val supabaseUrl: String?
        get() = record("LEGADO_SUPABASE_URL", env["LEGADO_SUPABASE_URL"]?.trim() ?: "")
            .takeIf { it.isNotEmpty() }

    val supabaseAnonKey: String?
        get() = record("LEGADO_SUPABASE_ANON_KEY", env["LEGADO_SUPABASE_ANON_KEY"]?.trim() ?: "")
            .takeIf { it.isNotEmpty() }

    /**
     * 是否允许 AI 连接的 `baseUrl` 指向**回环地址**（默认 false）。
     *
     * 为什么需要这个口子：这台软件只跑在本机，而想接的模型也常常就在本机 ——
     * Ollama 默认 `127.0.0.1:11434`、LM Studio 默认 `127.0.0.1:1234/v1`，只有回环地址可填。
     * 闸门一刀切拒掉回环的实际后果是：本机模型接不进来，文档里"任何 openai-compatible 地址都行"
     * 与 provider 自述"支持 Ollama / LM Studio"都成了谎话（内置那 26 条 TXT 规则手工补全角空格
     * 是同一类事：约定只有作者知道，用户看不见）。
     *
     * 放开时守住两条，所以它不是"关掉闸门"：
     * 1. 只放回环（localhost / 127.x / ::1）—— 私网段、CGNAT、链路本地、云元数据照旧拒；
     * 2. 只认**字面**回环、不走 DNS，且**硬拒指向这台服务自己**（见 refusePointingAtSelf）：
     *    本服务对不带 Origin 的请求放行写操作，而 JDK HttpClient 不带 Origin，
     *    能打到自己的 AI 连接等于绕过它唯一的写保护。
     *
     * 设 `LEGADO_AI_ALLOW_LOOPBACK_BASEURL=1` 打开。
     */
    val aiAllowLoopbackBaseUrl: Boolean
        get() = flag("LEGADO_AI_ALLOW_LOOPBACK_BASEURL")

    /**
     * 强制走「文本回灌」协议（`LEGADO_AI_FORCE_TEXT_FALLBACK=1`）。
     *
     * 默认关闭：先用**原生 tool 协议**（tool_calls + role="tool" 消息），只在"本轮已经带 tool
     * 结果、上游说它不认这套"时才自动降级到文本回灌。这个开关是给"上游一开始就不接 tool_calls"
     * 的网关用的——例如某些实现有状态原生工具运行、客户端连 tool_calls 都不认的服务，
     * 让 Agent 从第一轮就跳过原生协议，省一次注定失败的往返。
     */
    val aiForceTextFallback: Boolean
        get() = flag("LEGADO_AI_FORCE_TEXT_FALLBACK")

    /**
     * 关掉自动降级（`LEGADO_AI_NEVER_DOWNGRADE_PROTOCOL=1`）。
     *
     * 默认关闭：原生协议这一跳失败 → 切文本回灌重试本轮（见 [io.legado.ai.Agent] 里
     * `useNativeToolProtocol`）。这是给 pipio.io 那类"tool run 过期"的上游兜底的。
     * 但有些部署宁愿让"上游不接工具回灌"直接显式报错、也不想让框架自作聪明改写历史；
     * 这个开关把选择权交回用户。开了之后，原生失败不再降级，`chat` 直接回 502 `upstream_unreachable`。
     */
    val aiNeverDowngradeProtocol: Boolean
        get() = flag("LEGADO_AI_NEVER_DOWNGRADE_PROTOCOL")

    /**
     * 正文缓存淘汰器的三态开关（`LEGADO_CONTENT_CACHE_EVICTION`）。
     *
     * `off` 不扫描；`dry-run`（默认）只统计候选、不删行，只把数字写进日志；
     * `on` 才真删。默认 dry-run 的理由：淘汰会丢正文缓存，第一次上线先让人看见
     * 「这本书有多少章会被清掉」再决定，比一上来就删安全；确认没问题后设 `on` 即可。
     */
    val contentCacheEviction: String
        get() = triState("LEGADO_CONTENT_CACHE_EVICTION", "dry-run")

    /**
     * 阅读进度写入三态（G1-03）：`off` 忽略 `If-Match`；`dry-run` 只记 would-conflict 仍写；
     * `on` 冲突返回 409。默认 dry-run，观察后再开。
     */
    val progressWriteMode: String
        get() = triState("LEGADO_PROGRESS_EPOCH", "dry-run")

    /** 三态解析；非法值回落到 [default]，账本记的是归一后的值（`off`/`dry-run`/`on`）。 */
    private fun triState(key: String, default: String): String {
        val value = when (env[key]?.trim()?.lowercase()) {
            "off", "0", "false", "no" -> "off"
            "on", "1", "true", "yes" -> "on"
            "dry-run", "dryrun", "dry_run" -> "dry-run"
            else -> default
        }
        record(key, value)
        return value
    }

    private fun flag(key: String): Boolean {
        val on = when (env[key]?.trim()?.lowercase()) {
            "1", "true", "yes", "on" -> true
            else -> false
        }
        record(key, on.toString())
        return on
    }
}
