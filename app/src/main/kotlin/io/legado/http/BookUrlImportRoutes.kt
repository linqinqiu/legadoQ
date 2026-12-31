package io.legado.http

import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.http.HttpRequestLifecycle
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.response.header
import io.ktor.server.routing.Route
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.legado.cache.BookCacheService
import io.legado.cache.CoverCache
import io.legado.data.BookshelfRepository
import io.legado.data.Database
import io.legado.data.listBookUrlImportSourceRecords
import io.legado.model.ApiError
import io.legado.model.BookshelfFromUrlRequest
import io.legado.rules.RuleRunner
import io.legado.shelf.AddBookToShelfOutcome
import io.legado.shelf.AddBookToShelfUseCase
import io.legado.shelf.BookUrlImportOutcome
import io.legado.shelf.BookUrlImportUseCase
import kotlinx.coroutines.CancellationException
import java.nio.file.Path

internal const val BOOKSHELF_IMPORT_OUTCOME_HEADER = "X-Legado-Bookshelf-Import"

internal fun bookshelfImportOutcomeHeader(outcome: BookUrlImportOutcome): String? = when (outcome) {
    is BookUrlImportOutcome.AlreadyOnShelf -> "existing"
    is BookUrlImportOutcome.Added -> "added"
    BookUrlImportOutcome.InvalidUrl,
    BookUrlImportOutcome.NoMatchingSource,
    is BookUrlImportOutcome.DetailsFailed
    -> null
}

/**
 * 粘贴书籍详情页链接后自动匹配启用书源、抓取详情并加入书架。
 *
 * 路由只负责同源写闸、请求解析和结果状态码；匹配顺序与重试语义都在
 * [BookUrlImportUseCase] / [io.legado.shelf.BookUrlSourceMatcher]。
 */
fun Route.bookUrlImportRoutes(
    database: Database,
    bookCache: BookCacheService,
    coverCache: CoverCache,
    localBooksDirectory: Path,
    runner: RuleRunner,
) {
    val repository = BookshelfRepository(database, bookCache, coverCache, localBooksDirectory)

    route("/bookshelf/from-url") {
        install(HttpRequestLifecycle) {
            cancelCallOnClose = true
        }
        post {
            if (!call.requireSameOriginWrite()) return@post
            val request = try {
                call.receive<BookshelfFromUrlRequest>()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                call.respond(HttpStatusCode.BadRequest, ApiError("invalid_request", "请求体不是合法的 JSON"))
                return@post
            }

            val addUseCase = AddBookToShelfUseCase(repository, coverCache, call.application)
            val importUseCase = BookUrlImportUseCase.fromRuleRunner(
                runner = runner,
                listSources = database::listBookUrlImportSourceRecords,
                addBook = addUseCase::executeIfAbsent,
                findExistingBook = repository::getBook,
            )
            val outcome = importUseCase.execute(request.url, request.sourceId)
            bookshelfImportOutcomeHeader(outcome)?.let { result ->
                call.response.header(BOOKSHELF_IMPORT_OUTCOME_HEADER, result)
            }
            when (outcome) {
                BookUrlImportOutcome.InvalidUrl ->
                    call.respond(HttpStatusCode.BadRequest, ApiError("invalid_bookshelf_url", "请输入有效的 HTTP(S) 书籍详情页链接"))
                BookUrlImportOutcome.NoMatchingSource ->
                    call.respond(HttpStatusCode.NotFound, ApiError("no_matching_source", "没有匹配该链接的启用书源"))
                is BookUrlImportOutcome.DetailsFailed ->
                    call.respond(
                        HttpStatusCode.BadGateway,
                        ApiError("source_details_failed", "已匹配到 ${outcome.attempted} 个书源，但都未能抓取到书籍详情"),
                    )
                is BookUrlImportOutcome.AlreadyOnShelf ->
                    call.respond(outcome.item)
                is BookUrlImportOutcome.Added ->
                    call.respond(outcome.item)
            }
        }
    }
}
