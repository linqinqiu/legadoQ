package io.legado.cache

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import io.legado.AppConfig
import io.legado.data.Database
import io.legado.data.beginBookCache
import io.legado.data.cacheBookContent
import io.legado.data.cacheRequests
import io.legado.data.cachedChapterUrls
import io.legado.data.finishBookCache
import io.legado.data.evictBookContentCache
import io.legado.data.getProgress
import io.legado.data.getSource
import io.legado.data.listBookshelf
import io.legado.data.saveTocCacheIfUnchanged
import io.legado.data.tocChapters
import io.legado.data.tocCacheVersion
import io.legado.data.TocRefreshLocks
import io.legado.data.updateBookCacheProgress
import io.legado.localbook.LocalBookParser
import io.legado.model.CachedBookRequest
import io.legado.rules.RuleExecutionException
import io.legado.rules.RuleRunner

class BookCacheService internal constructor(
    private val database: Database,
    private val runner: RuleRunner,
    private val coverCache: CoverCache,
    private val log: (String) -> Unit,
    private val workerObserver: (String, Throwable?) -> Unit,
) {
    constructor(database: Database, runner: RuleRunner, coverCache: CoverCache, log: (String) -> Unit) :
        this(database, runner, coverCache, log, { _, _ -> })

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val jobs = ConcurrentHashMap<String, kotlinx.coroutines.Job>()
    private val sourceVersionLock = Any()

    private fun observeWorker(stage: String, error: Throwable? = null) {
        try {
            workerObserver(stage, error)
        } catch (_: Exception) {
        }
    }

    /** Block new background cache jobs while a source version and its book keys are replaced. */
    internal fun <T> withSourcesIdle(sourceIds: Set<String>, action: () -> T): T = synchronized(sourceVersionLock) {
        if (jobs.any { (key, job) -> key.substringBefore('\u0000') in sourceIds && !job.isCompleted })
            throw io.legado.data.SourceVersionBusy()
        action()
    }

    fun start() { database.cacheRequests().forEach(::enqueue) }
    fun stop() {
        scope.cancel()
        // 等所有在途缓存 worker 把数据库连接归还/关闭，避免外部紧接着 database.close() 时连接仍被占用（Windows 下删不掉文件）
        runCatching { runBlocking { scope.coroutineContext[Job]?.join() } }
    }

    fun enqueue(book: CachedBookRequest) = synchronized(sourceVersionLock) {
        val key = "${book.sourceId}\u0000${book.bookUrl}"
        if (jobs[key]?.isCompleted == false) return@synchronized
        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                observeWorker("worker_started")
                cache(book)
                observeWorker("worker_returned")
            } catch (error: Throwable) {
                if (error is CancellationException) observeWorker("worker_cancelled", error)
                else observeWorker("worker_failed", error)
                throw error
            } finally {
                jobs.remove(key, coroutineContext[Job]!!)
            }
        }
        jobs[key] = job
        observeWorker("queued")
        job.start()
    }

    fun cancel(sourceId: String, bookUrl: String) {
        val job = jobs["$sourceId\u0000$bookUrl"]
        job?.cancel()
        database.finishBookCache(sourceId, bookUrl, "已取消缓存")
    }

    private suspend fun cache(book: CachedBookRequest) {
        try {
            if (book.sourceId == LocalBookParser.LOC_BOOK_SOURCE_ID) {
                // 本地书导入时目录与正文已直接入库，没有可回源的书源记录，按已就绪收尾即可
                database.finishBookCache(book.sourceId, book.bookUrl)
                log("book cache completed: ${book.bookUrl}, local book already cached")
                return
            }
            observeWorker("loading_source")
            val source = database.getSource(book.sourceId) ?: throw IllegalArgumentException("书源不存在")
            observeWorker("source_loaded")
            observeWorker("reading_initial_toc_version")
            val initialVersion = database.tocCacheVersion(book.sourceId, book.bookUrl)
            observeWorker("initial_toc_version_read")
            observeWorker("waiting_toc_lock")
            val chapters = TocRefreshLocks.withLock(book.sourceId, book.bookUrl) {
                observeWorker("toc_lock_acquired")
                observeWorker("reading_locked_toc_version")
                val lockedVersion = database.tocCacheVersion(book.sourceId, book.bookUrl)
                observeWorker("locked_toc_version_read")
                if ((initialVersion.bookshelfTocUrl == null) != (lockedVersion.bookshelfTocUrl == null)) {
                    observeWorker("toc_save_skipped")
                    log("book cache skipped: ${book.bookUrl}, reason=shelf changed")
                    return@withLock null
                }
                // 等锁期间目录地址被别的刷新换过才改用它；否则沿用入队请求自带的地址。
                val tocUrl = lockedVersion.bookshelfTocUrl?.takeIf { it != initialVersion.bookshelfTocUrl } ?: book.tocUrl
                observeWorker("fetching_toc")
                val fetched = withContext(Dispatchers.IO) { runner.chapters(source.json, tocUrl) }
                observeWorker("toc_fetched")
                if (fetched.isEmpty()) throw RuleExecutionException("目录规则未提取到章节")
                observeWorker("saving_toc")
                if (!database.saveTocCacheIfUnchanged(
                        book.sourceId,
                        book.bookUrl,
                        listOf(tocUrl, book.bookUrl),
                        fetched,
                        lockedVersion,
                    )
                ) {
                    observeWorker("toc_save_skipped")
                    log("book cache skipped: ${book.bookUrl}, reason=toc changed")
                    return@withLock null
                }
                observeWorker("toc_saved")
                fetched
            } ?: return

            // Slice chapters by range if specified
            val startIdx = book.startIndex
            val endIdx = book.endIndex
            val chapterCount = book.count
            val targetChapters = if (startIdx != null || endIdx != null || chapterCount != null) {
                val start = (startIdx ?: 0).coerceIn(0, chapters.size)
                val end = if (endIdx != null) {
                    (endIdx + 1).coerceIn(start, chapters.size)
                } else if (chapterCount != null) {
                    (start + chapterCount).coerceIn(start, chapters.size)
                } else {
                    chapters.size
                }
                if (start < end) chapters.subList(start, end) else emptyList()
            } else {
                chapters
            }

            // 同一目录里两章共用一串地址（有的源把"翻页"也记成一条目录项），正文缓存的主键是
            // (source_id, book_url, chapter_url)：两章并行写会互相覆盖，后写的把前一章的正文挤掉，
            // 进度却按两章加，最后显示"已缓存 2/2"而库里只有一行。这里按地址去重：
            // 一章地址只缓存一次，其余的在完成日志里报出来，不混进"未缓存"失败数。
            val cacheableChapters = targetChapters.distinctBy { it.url }
            val sharedUrlChapters = targetChapters.size - cacheableChapters.size

            // Breakpoint resume: skip already-cached chapter URLs
            val alreadyCached = database.cachedChapterUrls(book.sourceId, book.bookUrl)
            val remaining = cacheableChapters.filter { it.url !in alreadyCached }

            // 总章数按"可缓存章"算：共用地址的章没有独立缓存位，算进去只会让进度永远差几章。
            database.beginBookCache(book.sourceId, book.bookUrl, cacheableChapters.size)

            // 正文批写前重读当前目录：锁只在目录阶段持有，批写期间并发刷新可能已重排目录。
            // 用"写时当前目录"的下标给每章定位，避免把锁内目录快照里的旧 index 写进正文缓存
            // （旧 index 要等下一次目录刷新 remap 才被校正，期间离线读会落到旧章位）。
            val currentIndexByUrl = database.tocChapters(book.sourceId, book.bookUrl)
                ?.distinctBy { it.url }
                ?.associateBy({ it.url }, { it.index })
                .orEmpty()

            val failures = AtomicInteger(0)
            val cachedCount = AtomicInteger(alreadyCached.size)
            val lastProgressUpdate = AtomicLong(0L)
            val semaphore = Semaphore(CACHE_CONCURRENCY)
            /*
             * 连续失败计数：书源失效（站点改版、被墙、域名没了）时每一章都会失败，
             * 1891 章的书要白跑几分钟、打几千次请求，最后只换来一句"1891 章未缓存"。
             * 成功一次就清零，所以中间偶发几章失败不影响；只有"一直没成功过"才熔断。
             */
            val consecutiveFailures = AtomicInteger(0)
            val aborted = AtomicBoolean(false)

            val bookName = database.listBookshelf().firstOrNull { it.sourceId == book.sourceId && it.bookUrl == book.bookUrl }?.name
            coroutineScope {
                val batches = remaining.chunked(CACHE_CONCURRENCY)
                for ((index, batch) in batches.withIndex()) {
                    if (!isActive || aborted.get()) break
                    batch.map { chapter ->
                        async {
                            if (aborted.get()) return@async
                            semaphore.withPermit {
                                if (aborted.get()) return@withPermit
                                try {
                                    val fetched = withContext(Dispatchers.IO) { runner.contentFetch(source.json, chapter.url, bookName, book.bookUrl) }
                                    if (fetched.content.content.toByteArray().size <= MAX_CHAPTER_BYTES) {
                                        database.cacheBookContent(
                                            book.sourceId, book.bookUrl, chapter.url,
                                            fetched.content.copy(title = fetched.content.title ?: chapter.title),
                                            currentIndexByUrl[chapter.url],
                                            raw = fetched.raw,
                                            version = fetched.version,
                                        )
                                        // 漫画/图文书：正文是 `![图片](url)` 占位行 —— 把图也抓进磁盘缓存，
                                        // 离线打开才有图（阅读器那边点图也走同一个缓存，不会重复抓）。
                                        cacheChapterImages(fetched.content.content, chapter.url)
                                        consecutiveFailures.set(0)
                                        reportProgress(book, cachedCount.incrementAndGet(), lastProgressUpdate)
                                    } else {
                                        countFailure(failures, consecutiveFailures, aborted)
                                    }
                                } catch (error: Throwable) {
                                    if (error is CancellationException) throw error
                                    countFailure(failures, consecutiveFailures, aborted)
                                }
                            }
                        }
                    }.awaitAll()
                    if (index < batches.size - 1 && BATCH_THROTTLE_DELAY_MS > 0 && isActive) {
                        delay(BATCH_THROTTLE_DELAY_MS)
                    }
                }
            }

            // 熔断不是"这一本缓存完了"：留下已完成的部分，并把原因写清楚，让界面能直接告诉人。
            if (aborted.get()) {
                database.finishBookCache(book.sourceId, book.bookUrl, ABORT_MESSAGE)
                log("book cache aborted: ${book.bookUrl}, cached=${cachedCount.get()}/${chapters.size}, 连续 $MAX_CONSECUTIVE_FAILURES 章失败")
                return
            }
            val totalFailures = failures.get()
            val error = if (totalFailures == 0) null else "$totalFailures 章未缓存"
            database.finishBookCache(book.sourceId, book.bookUrl, error)
            evictContentCache(book)
            log("book cache completed: ${book.bookUrl}, chapters=${chapters.size}, cacheable=${cacheableChapters.size}, sharedUrl=$sharedUrlChapters, skipped=${alreadyCached.size}, failures=$totalFailures")
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            observeWorker("worker_failed", error)
            database.finishBookCache(book.sourceId, book.bookUrl, error.message ?: "缓存失败")
            log("book cache failed: ${book.bookUrl}, error=${error.message}")
        }
    }

    /**
     * 缓存完一本后跑一次淘汰扫描：正文缓存没有 TTL，只增不减。
     *
     * 三态由 `AppConfig.contentCacheEviction` 决定（默认 `dry-run` 只统计）。
     * 保留窗口以**当前阅读章**为中心；读不到进度就退化为 0（只保护开头几章），
     * 因为这时没有「正在读哪里」的可靠依据，宁可少保护也不误删。
     * 失败只写日志：淘汰是维护动作，不该让一本已缓存好的书变成失败。
     */
    private fun evictContentCache(book: CachedBookRequest) {
        val mode = AppConfig.contentCacheEviction
        if (mode == "off") return
        val keepIndex = runCatching { database.getProgress(book.sourceId, book.bookUrl)?.chapterIndex }
            .getOrNull() ?: 0
        val result = runCatching {
            database.evictBookContentCache(
                sourceId = book.sourceId,
                bookUrl = book.bookUrl,
                keepChapterIndex = keepIndex,
                dryRun = mode != "on",
            )
        }.getOrElse {
            log("content cache eviction failed: ${book.bookUrl}, error=${it.message}")
            return
        }
        if (result.candidates > 0) {
            log("content cache eviction($mode): ${book.bookUrl}, candidates=${result.candidates}, deleted=${result.deleted}, keepAround=$keepIndex")
        }
    }

    /**
     * Writes fine-grained cache progress to the database at most once per
     * [PROGRESS_UPDATE_INTERVAL_MS]. The final `finishBookCache` call remains the
     * authoritative sync point, so a throttled update failure never corrupts progress.
     */
    private fun reportProgress(book: CachedBookRequest, cachedCount: Int, lastProgressUpdate: AtomicLong) {
        val now = System.currentTimeMillis()
        while (true) {
            val last = lastProgressUpdate.get()
            if (now - last < PROGRESS_UPDATE_INTERVAL_MS) return
            if (!lastProgressUpdate.compareAndSet(last, now)) continue
            runCatching {
                database.updateBookCacheProgress(book.sourceId, book.bookUrl, cachedCount)
            }
            return
        }
    }

    /**
     * 把一话正文里的图片抓进 `CoverCache` 的磁盘缓存（离线看漫画用）。
     *
     * 正文里的图是 `![图片](绝对地址)` 占位行（`cleanContent()` 生成的）。Referer 用**这一章的地址** ——
     * 图站按来源放行防盗链，阅读器那边 `api.bookImage(url, chapter.url)` 也是这么传的，两边命中同一份缓存。
     * 单话图片数封顶，坏规则不至于把整本书的缓存拖成图片爬虫。
     */
    private suspend fun cacheChapterImages(content: String, chapterUrl: String) {
        if (!content.contains("![图片](")) return
        val urls = IMAGE_PLACEHOLDER.findAll(content).map { it.groupValues[1] }.take(MAX_IMAGES_PER_CHAPTER).toList()
        if (urls.isEmpty()) return
        withContext(Dispatchers.IO) {
            urls.forEach { url -> runCatching { coverCache.cacheContentImage(url, chapterUrl) } }
        }
    }

    /**
     * 记一次失败：达到连续上限就把整本标记为中止（后续批次不再派发）。
     * 失败总数照常累计 —— 中止时 [Database.finishBookCache] 拿到的是中止原因，不是"N 章未缓存"。
     */
    private fun countFailure(failures: AtomicInteger, consecutive: AtomicInteger, aborted: AtomicBoolean) {
        failures.incrementAndGet()
        if (consecutive.incrementAndGet() >= MAX_CONSECUTIVE_FAILURES) aborted.set(true)
    }

    private companion object {
        const val MAX_CHAPTER_BYTES = 2 * 1024 * 1024
        const val MAX_IMAGES_PER_CHAPTER = 80
        val IMAGE_PLACEHOLDER = Regex("""!\[图片\]\((https?://[^)\s]+)\)""")
        val CACHE_CONCURRENCY = AppConfig.cacheConcurrency
        const val BATCH_THROTTLE_DELAY_MS = 25L
        const val PROGRESS_UPDATE_INTERVAL_MS = 1_000L

        /**
         * 连续多少章取不到就熔断整本。
         *
         * 取 20 是因为它明显超出"偶发"的量级：并发窗口是 4–8，20 意味着至少三轮批次全灭；
         * 而正常书源偶发失败通常是零散的几章。熔断后已缓存的章节照常保留，续传从断点接着走。
         */
        const val MAX_CONSECUTIVE_FAILURES = 20
        const val ABORT_MESSAGE = "连续 $MAX_CONSECUTIVE_FAILURES 章取不到正文，已中止（书源或网络异常）"
    }
}
