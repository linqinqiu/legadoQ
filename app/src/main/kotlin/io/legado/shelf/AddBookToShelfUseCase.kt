package io.legado.shelf

import io.legado.cache.CachedCover
import io.legado.cache.CoverCache
import io.legado.cache.tryCacheCover
import io.legado.cache.tryFindCachedCover
import io.legado.data.BookshelfRepository
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * 「加入书架」用例的结果。用 **sealed** 而不是 `BookshelfItem?`：
 * 调用方必须显式处理参数不合法、真正新建和仅新建模式下命中已有条目三种结果，
 * 避免以后继续加入新结局时被路由静默按成功响应。
 */
sealed interface AddBookToShelfOutcome {
    data class Added(val item: BookshelfItem) : AddBookToShelfOutcome
    data class Existing(val item: BookshelfItem) : AddBookToShelfOutcome
    data object Invalid : AddBookToShelfOutcome
}

/**
 * 书架域第一个用例：把「写书架」的策略从路由层搬出来。
 *
 * ## 为什么需要这一层（而不是 Route 直接调 Repository）
 *
 * 路由里原先混着三件事：**参数校验**、**封面补全策略**、**响应组装**。
 * 前两件与 HTTP 无关，却只能在启动一个 Ktor 服务之后才测得到；
 * 而「立即返回、封面后台补」这个取舍一旦被误改（比如在写路径上同步抓图），
 * 表现是「加书偶尔卡几秒」，静态测试与静态阅读都看不出来。
 *
 * ## 行为契约（改动前必须同时满足，对应 `ApiRoutesHttpTest` 两条判据）
 *
 * 1. 写书架**立即返回**：缓存里有封面就顺手带上（[BookshelfRepository.addOrUpdateBook] 内部完成），
 *    没有就先空着，绝不因抓封面阻塞这次请求。
 * 2. 缓存未命中且存在候选封面时，才在后台补；抓到后回填书架记录。
 *    候选为空（没有 coverUrl 也没有备用源）时不发起任何任务。
 * 3. 校验口径保持原样：四个必填字段任一为空白 → [AddBookToShelfOutcome.Invalid]，且**不落库**。
 */
class AddBookToShelfUseCase(
    private val repository: BookshelfRepository,
    private val coverCache: CoverCache,
    private val scope: CoroutineScope,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {

    fun execute(request: BookshelfWriteRequest): AddBookToShelfOutcome {
        if (!isValid(request)) return AddBookToShelfOutcome.Invalid

        val item = repository.addOrUpdateBook(request)
        backfillCoverIfMissing(request)
        return AddBookToShelfOutcome.Added(item)
    }

    /**
     * 与 [execute] 并行存在的导入语义：只在目标条目不存在时新建。
     * 抓取详情期间若被其他请求抢先加入，返回已有条目，且不覆盖元数据、不补封面、不重排缓存。
     */
    fun executeIfAbsent(request: BookshelfWriteRequest): AddBookToShelfOutcome {
        if (!isValid(request)) return AddBookToShelfOutcome.Invalid

        val saved = repository.addIfAbsent(request)
        if (!saved.inserted) return AddBookToShelfOutcome.Existing(saved.item)
        backfillCoverIfMissing(request)
        return AddBookToShelfOutcome.Added(saved.item)
    }

    /** 与路由原先的内联判断完全等价（含空白串判定）。 */
    private fun isValid(request: BookshelfWriteRequest): Boolean =
        request.sourceId.isNotBlank() &&
            request.bookUrl.isNotBlank() &&
            request.name.isNotBlank() &&
            request.tocUrl.isNotBlank()

    /**
     * 缓存命中就不动；没命中且有候选，才后台抓。
     *
     * [tryFindCachedCover] **只看缓存、不发网络**，所以放在写路径上是安全的；
     * 真正会发请求的 [tryCacheCover] 只在 IO 协程里调用。
     */
    private fun backfillCoverIfMissing(request: BookshelfWriteRequest) {
        if (tryFindCachedCover(coverCache, request.coverUrl, request.alternateSources) != null) return
        if (request.coverUrl.isNullOrBlank() && request.alternateSources.isNullOrEmpty()) return

        scope.launch(ioDispatcher) {
            val cached: CachedCover = runCatching {
                tryCacheCover(
                    coverCache,
                    request.coverUrl,
                    request.alternateSources,
                    referer = request.sourceId,
                )
            }.getOrNull() ?: return@launch
            runCatching { repository.backfillCover(request.sourceId, request.bookUrl, cached) }
        }
    }
}
