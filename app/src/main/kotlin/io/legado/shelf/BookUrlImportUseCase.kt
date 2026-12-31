package io.legado.shelf

import io.legado.model.BookDetails
import io.legado.model.BookshelfItem
import io.legado.model.BookshelfWriteRequest
import io.legado.model.SourceRecord
import io.legado.rules.RuleIoCancellation
import io.legado.rules.RuleRunner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

sealed interface BookUrlImportOutcome {
    data object InvalidUrl : BookUrlImportOutcome
    data object NoMatchingSource : BookUrlImportOutcome
    data class DetailsFailed(val attempted: Int) : BookUrlImportOutcome
    data class AlreadyOnShelf(val item: BookshelfItem) : BookUrlImportOutcome
    data class Added(
        val item: BookshelfItem,
        val sourceId: String,
        val attempted: Int,
    ) : BookUrlImportOutcome
}

/**
 * 从书籍详情页链接导入：匹配启用书源，按顺序抓取详情，首个成功结果复用现有加书用例落库。
 *
 * 单个书源的规则/网络失败只推进到下一个候选；协程取消、数据库写入异常必须原样上抛，
 * 不能被当成“这个源不行”而继续请求后面的源。
 */
class BookUrlImportUseCase(
    private val listSources: () -> List<SourceRecord>,
    private val fetchDetails: suspend (BookUrlSourceCandidate, String) -> BookDetails,
    private val addBook: (BookshelfWriteRequest) -> AddBookToShelfOutcome,
    private val findExistingBook: suspend (sourceId: String, bookUrl: String) -> BookshelfItem? =
        { _, _ -> null },
) {
    suspend fun execute(rawBookUrl: String, sourceId: String? = null): BookUrlImportOutcome {
        val candidates = listSources().mapNotNull(BookUrlSourceMatcher::fromRecord)
        val bookUrl = rawBookUrl.trim()
        val matched = when (val outcome = BookUrlSourceMatcher.match(bookUrl, candidates, sourceId)) {
            BookUrlMatchOutcome.InvalidUrl -> return BookUrlImportOutcome.InvalidUrl
            BookUrlMatchOutcome.NoMatch -> return BookUrlImportOutcome.NoMatchingSource
            is BookUrlMatchOutcome.Matched -> outcome.candidates
        }

        // 先按 LegadoQ 的复合书架身份逐候选查重，再发任何网络请求。
        // 同一 bookUrl 挂在另一个书源下是合法条目，不能照搬上游按 URL 全局唯一的语义。
        val existing = matched.firstNotNullOfOrNull { candidate ->
            findExistingBook(candidate.id, bookUrl)
        }
        if (existing != null) return BookUrlImportOutcome.AlreadyOnShelf(existing)

        var attempted = 0
        for (candidate in matched) {
            attempted += 1
            val details = try {
                fetchDetails(candidate, bookUrl)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                currentCoroutineContext().ensureActive()
                null
            } ?: continue
            currentCoroutineContext().ensureActive()

            if (!hasResolvedTitle(details.name)) continue

            val request = BookshelfWriteRequest(
                sourceId = candidate.id,
                bookUrl = bookUrl,
                name = details.name,
                author = details.author,
                tocUrl = details.tocUrl,
                coverUrl = details.coverUrl,
            )
            when (val added = addBook(request)) {
                AddBookToShelfOutcome.Invalid -> continue
                is AddBookToShelfOutcome.Existing -> return BookUrlImportOutcome.AlreadyOnShelf(added.item)
                is AddBookToShelfOutcome.Added -> return BookUrlImportOutcome.Added(
                    item = added.item,
                    sourceId = candidate.id,
                    attempted = attempted,
                )
            }
        }
        return BookUrlImportOutcome.DetailsFailed(attempted)
    }

    private fun hasResolvedTitle(name: String): Boolean {
        val value = name.trim()
        return value.isNotEmpty() && value != PLACEHOLDER_BOOK_NAME
    }

    companion object {
        private const val PLACEHOLDER_BOOK_NAME = "未命名书籍"

        /**
         * 生产装配：详情抓取走规则取消域，阻塞 HTTP/JS 在 IO 线程执行；
         * 取消会关闭响应流并原样传播，不会触发下一候选。
         */
        fun fromRuleRunner(
            runner: RuleRunner,
            listSources: () -> List<SourceRecord>,
            addBook: (BookshelfWriteRequest) -> AddBookToShelfOutcome,
            findExistingBook: (sourceId: String, bookUrl: String) -> BookshelfItem?,
        ): BookUrlImportUseCase = BookUrlImportUseCase(
            listSources = listSources,
            fetchDetails = { candidate, bookUrl ->
                withContext(Dispatchers.IO) {
                    RuleIoCancellation.run {
                        runner.details(candidate.json, bookUrl)
                    }
                }
            },
            addBook = addBook,
            findExistingBook = { sourceId, bookUrl ->
                withContext(Dispatchers.IO) {
                    findExistingBook(sourceId, bookUrl)
                }
            },
        )
    }
}
