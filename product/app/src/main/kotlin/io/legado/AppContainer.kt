package io.legado

import io.legado.backup.BackupStore
import io.legado.cache.BookCacheService
import io.legado.cache.CoverCache
import io.legado.data.Database
import io.legado.data.DevHubRepository
import io.legado.data.MentionsWarmer
import io.legado.data.deleteExpiredScriptCache
import io.legado.data.getCookieForUrl
import io.legado.feedback.FeedbackService
import io.legado.localbook.TocRules
import io.legado.ops.LocalControlClient
import io.legado.ops.UiPrefsStore
import io.legado.rules.RuleRunner
import io.legado.source.ExternalBrowserLogin
import io.legado.source.SourceDebugger
import io.legado.source.WebViewProxy
import io.legado.subscription.SubscriptionService
import io.legado.tts.EdgeTtsService
import io.legado.tts.TtsSessionService
import java.util.concurrent.atomic.AtomicBoolean

class AppContainer private constructor(
    val config: ServerConfig,
    val database: Database,
    val runner: RuleRunner,
    val coverCache: CoverCache,
    val subscriptions: SubscriptionService,
    val bookCache: BookCacheService,
    val edgeTts: EdgeTtsService,
    val ttsSessions: TtsSessionService,
    val webView: WebViewProxy,
    val backupKeep: BackupStore,
    val uiPrefs: UiPrefsStore,
    val externalLogin: ExternalBrowserLogin,
    val debugger: SourceDebugger,
    val feedbackService: FeedbackService,
    /** DevHub 研发管理独立域（D2 起）：只经 HTTP 层使用，不参与阅读/书源任何路径。 */
    val devHub: DevHubRepository,
    private val log: (String) -> Unit,
) {
    private val started = AtomicBoolean(false)
    private val closed = AtomicBoolean(false)

    fun start() {
        if (closed.get() || !started.compareAndSet(false, true)) return
        MentionsWarmer.schedule(database, delayMs = 0)
        subscriptions.start()
        bookCache.start()
        database.scheduleReclaimFragmentation()
        val purgedCovers = coverCache.purgeGeneratedLocalCovers(database)
        if (purgedCovers > 0) log("已回收 $purgedCovers 张自动生成的本地书封面")
        // 封面缓存卫生（R12）：先 dry-run 报孤儿，再摘「登记了但文件没了」的行。
        // 未登记的文件一律不删 —— 这个目录与正文配图共用。
        runCatching { coverCache.scanOrphans(database) }.getOrNull()?.let { report ->
            if (!report.isEmpty) {
                log(
                    "封面缓存：${report.unreferencedFiles} 个未登记文件（${report.unreferencedBytes / 1024} KB）、" +
                        "${report.danglingRows} 条无文件登记（dry-run，仅摘登记）",
                )
            }
        }
        val danglingRows = runCatching { coverCache.purgeDanglingRows(database) }.getOrDefault(0)
        if (danglingRows > 0) log("已摘掉 $danglingRows 条无文件的封面登记")
        // 脚本缓存只在读路径判过期、从不删行；这里补一次回收，否则表只增不减。
        val purgedScriptCache = runCatching { database.deleteExpiredScriptCache() }.getOrDefault(0)
        if (purgedScriptCache > 0) log("已清理 $purgedScriptCache 条过期的脚本缓存")
    }

    fun close() {
        if (!closed.compareAndSet(false, true)) return
        subscriptions.stop()
        bookCache.stop()
        ttsSessions.close()
        database.close()
    }

    companion object {
        fun create(
            config: ServerConfig,
            feedbackService: FeedbackService,
            log: (String) -> Unit = {},
        ): AppContainer {
            var database: Database? = null
            var subscriptions: SubscriptionService? = null
            var bookCache: BookCacheService? = null
            var ttsSessions: TtsSessionService? = null
            try {
                val db = Database(config.databasePath).also { database = it }
                db.initialize()

                val subs = SubscriptionService(db) { message -> log(message) }.also { subscriptions = it }
                val runner = RuleRunner(database = db)
                val coverCache = CoverCache(config.coverCacheDirectory, cookieFor = { db.getCookieForUrl(it) })
                val cache = BookCacheService(db, runner, coverCache) { message -> log(message) }.also { bookCache = it }
                val edgeTts = EdgeTtsService()
                val tts = TtsSessionService(edgeTts).also { ttsSessions = it }
                val webView = WebViewProxy(db)
                val backupKeep = BackupStore(config.localBooksDirectory.resolveSibling("backup_kept"))
                val uiPrefs = UiPrefsStore(config.localBooksDirectory.resolveSibling(UiPrefsStore.FILE_NAME))
                val externalLogin = ExternalBrowserLogin(
                    db,
                    config.localBooksDirectory.resolveSibling("external-browser-profile"),
                    LocalControlClient,
                )
                val debugger = SourceDebugger(runner)
                TocRules.useStore(config.localBooksDirectory.resolveSibling("txt_toc_rules.json"))

                return AppContainer(
                    config = config,
                    database = db,
                    runner = runner,
                    coverCache = coverCache,
                    subscriptions = subs,
                    bookCache = cache,
                    edgeTts = edgeTts,
                    ttsSessions = tts,
                    webView = webView,
                    backupKeep = backupKeep,
                    uiPrefs = uiPrefs,
                    externalLogin = externalLogin,
                    debugger = debugger,
                    feedbackService = feedbackService,
                    devHub = DevHubRepository(db),
                    log = log,
                )
            } catch (error: Throwable) {
                runCatching { ttsSessions?.close() }
                runCatching { bookCache?.stop() }
                runCatching { subscriptions?.stop() }
                runCatching { database?.close() }
                throw error
            }
        }
    }
}
