package io.legado.model

import kotlinx.serialization.Serializable

@Serializable data class BookRequest(
    val sourceId: String,
    val bookUrl: String,
    /**
     * 强制回源重取并覆盖目录缓存。用户手动「刷新目录」时才带 ——
     * 平时命中缓存就直接回，省一次站点请求；这里必须能表达"我不要缓存、目录地址可能变了"。
     * 与 [ContentRequest.force] 同一约定，字段默认 false 保证老客户端零改动。
     */
    val force: Boolean = false,
)
@Serializable data class BookDetails(
    val sourceId: String,
    val name: String,
    val author: String? = null,
    val intro: String? = null,
    val coverUrl: String? = null,
    val tocUrl: String,
    val kind: String? = null,
    val wordCount: String? = null,
    val lastChapter: String? = null,
    /** 书源的 `bookSourceType`：0 文本 / 1 音频 / 2 图片(漫画) / 3 文件 / 4 视频。 */
    val sourceType: Int = 0,
    /** 书源 `ruleContent.imageStyle`：`FULL` 表示正文图片铺满阅读区；缺省为普通版心宽度。 */
    val imageStyle: String? = null,
)
@Serializable data class Chapter(
    val index: Int,
    val title: String,
    val url: String,
    val isVolume: Boolean = false,
    /** `ruleToc.isVip`：null / false / 0 / "" 都按非 VIP 处理（与上游一致）。 */
    val isVip: Boolean = false,
    /**
     * `ruleToc.isPay`：付费标记，布尔语义与 [isVip] 完全一致（上游 `isTrue()` 等价：
     * 取不到 / null / false / 0 / "" 都算非付费）。此前只实现了 isVip，两种付费标记只认了一种。
     */
    val isPay: Boolean = false,
    /** `ruleToc.updateTime` 的原文；源没配置或取不到时为 null。 */
    val updateTime: String? = null,
)
@Serializable data class TocRefreshResult(val chapters: List<Chapter>, val tocUrl: String)
@Serializable data class ContentRequest(
    val sourceId: String,
    val chapterUrl: String = "",
    val bookUrl: String? = null,
    /**
     * 强制回源重取并覆盖缓存。用户手动「刷新本章正文」时才带 ——
     * 平时阅读命中缓存就直接回，省一次站点请求；这里必须能表达"我不要缓存"。
     */
    val force: Boolean = false,
)
/** 批量刷新正文：只接受明确列出的章节地址，不在这里重取整本目录。 */
@Serializable data class ContentRefreshRequest(
    val sourceId: String,
    val bookUrl: String,
    val chapterUrls: List<String> = emptyList(),
)
@Serializable data class ContentRefreshFailure(val chapterUrl: String, val message: String)
@Serializable data class ContentRefreshResult(
    val refreshed: List<String> = emptyList(),
    val failed: List<ContentRefreshFailure> = emptyList(),
    /** 超过单次上限没处理的数量；前端按批再发，不把一次请求拖成整本爬取。 */
    val remaining: Int = 0,
)
@Serializable data class ChapterContent(
    val title: String? = null,
    val content: String,
    /**
     * 非文本章节（音频/EPUB 直链）的媒体地址。书源正文 JS 给 `yp_url` 赋值时填这个；
     * 前端据此渲染播放器，而不是把地址当正文排出来。
     */
    val mediaUrl: String? = null,
)
@Serializable data class ReadingProgress(
    val sourceId: String,
    val bookUrl: String,
    val chapterUrl: String,
    val chapterIndex: Int,
    val scrollPosition: Double = 0.0,
    /**
     * 逻辑位置模型（P1-T1）：章节内绝对字符偏移（0 起）。
     * 取代 `scrollPosition` 作为阅读恢复的唯一坐标；字号/分页都据此二段定位到当前行。
     *
     * `null` = 本次请求没有提交逻辑位置。落库时用 coalesce 保留旧值：
     * 旧标签页/旧客户端只传 scrollPosition 时，不能把别的客户端存下的语义位置清零。
     * 0 仍是有效值（章首），会正常覆盖。
     */
    val charOffset: Int? = null,
    /** 段落锚点：稳定定位用的段落标识（如段落索引或段首哈希），内容重排后辅助回退。可空。 */
    val paragraphAnchor: String? = null,
    /** 逻辑位置编码版本，便于后续格式迁移。 */
    val positionVersion: Int = 1,
    /** 保存时刻的章节内容校验值（前端提供，如内容哈希）。内容漂移时用于判断 charOffset 是否失效。 */
    val positionChecksum: String? = null,
    /** 服务端写入版本号（G1-03）：每次成功写入 +1；`If-Match` 用它做乐观锁。 */
    val positionEpoch: Int = 0,
    val updatedAt: Long = 0,
    /**
     * 上游 Legado 的章节内首行字符索引（Book.durChapterPos），原样保存，不等同于本机 [charOffset]。
     * 只由备份恢复等上游来源写入；本机阅读进度写接口不改它。
     */
    val durChapterPos: Int = 0,
)
/**
 * 阅读进度写入冲突（409）。
 *
 * - `progress_conflict`：`If-Match` 落后于服务端 `current.positionEpoch`；客户端可基于 `current` 重新提交。
 * - `progress_chapter_missing` / `progress_chapter_ambiguous`：提交的 `chapterUrl` 在当前目录中缺失或重复，
 *   服务端拒绝写入、不猜测章序；`current` 是未修改的当前行（可能不存在），`message` 给出原因。
 */
@Serializable data class ProgressConflict(
    val code: String = "progress_conflict",
    val current: ReadingProgress? = null,
    val message: String? = null,
)

/**
 * 阅读记录（PROPOSAL-019 D）。粒度「一天 · 一本书」一行，秒数只累加 ——
 * 不是为了留审计流水，而是为了「今天读了多久 / 这本书累计读了多久」这类时间轴。
 * `day` 是**本地日**（服务端与使用者同一台机器，用服务端本地日期即可）。
 */
@Serializable data class ReadingLogEntry(
    val day: String,
    val sourceId: String,
    val bookUrl: String,
    val bookName: String = "",
    val chapterIndex: Int = 0,
    val seconds: Long = 0,
    val updatedAt: Long = 0,
)
/** 前端上报一段停留（节流后按段上报，不是每秒一条）。 */
@Serializable data class ReadingLogRequest(
    val sourceId: String,
    val bookUrl: String,
    val bookName: String = "",
    val chapterIndex: Int = 0,
    val seconds: Int,
    /**
     * 上报时刻的当前章节地址。非空时服务端按目录缓存唯一匹配归一章序
     * （与 `saveProgressChecked` 同款语义），避免换章后旧闭包/节流段把旧章序拉回 `max`；
     * 缺省空串走旧路径，老客户端零影响。目录缺失或重复匹配时不猜测，保留提交的章序。
     * 放在 `seconds` 之后：JSON 按字段名反序列化，追加在尾不破坏既有位置传参的构造点。
     */
    val chapterUrl: String = "",
)
/**
 * 笔记 / 划线（PROPOSAL-019 E）。偏移是**章节内字符偏移**，不是像素 / 列号 ——
 * 字号、字体、分栏一改位置就跳。`excerpt` 同时留一份选中原文：偏移算错还能靠它找回，导出也可读。
 */
@Serializable data class BookNote(
    val id: Long = 0,
    val sourceId: String,
    val bookUrl: String,
    val bookName: String = "",
    val chapterUrl: String = "",
    val chapterIndex: Int = 0,
    val startOffset: Int,
    val endOffset: Int,
    val excerpt: String,
    val note: String = "",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    /** 书签：只标位置、不写想法（与「划线/笔记」区分）。前端从 GET /api/notes 里按此字段筛出书签。 */
    val bookmark: Boolean = false,
    /** 段落锚点（逻辑位置模型 P1-T1）：重排后辅助回退。可空。 */
    val paragraphAnchor: String? = null,
    /** 逻辑位置编码版本。 */
    val positionVersion: Int = 1,
    /** 保存时刻的章节内容校验值，用于锚点失效检测与模糊重定位。 */
    val positionChecksum: String? = null,
    /**
     * 换源迁移（P0-1）留下的位置不确定标记：1 = 这条笔记是跨源搬过来的，
     * 且匹配置信度低于 HIGH，偏移可能落在别的段落上。界面据此提示，不删数据。
     */
    val stale: Boolean = false,
)
@Serializable data class BookNoteWrite(
    val sourceId: String,
    val bookUrl: String,
    val bookName: String = "",
    val chapterUrl: String = "",
    val chapterIndex: Int = 0,
    val startOffset: Int,
    val endOffset: Int,
    val excerpt: String,
    val note: String = "",
    val bookmark: Boolean = false,
    /** 段落锚点（逻辑位置模型 P1-T1）。可空。 */
    val paragraphAnchor: String? = null,
    /** 逻辑位置编码版本。 */
    val positionVersion: Int = 1,
    /** 保存时刻的章节内容校验值。 */
    val positionChecksum: String? = null,
)
/** 改备注（只改 `note` 这一栏；划线的位置与原文不动）。 */
@Serializable data class BookNoteUpdate(val note: String = "")
/**
 * 本书正文检索命中（搜索本书 feature）：在已缓存的章节正文里按关键词找，
 * 回「哪一章 + 命中处前后截一段 + 命中处的章内字符偏移」。
 * 偏移是给「跳到那一段并高亮」用的：只有章号的话，跳过去还得自己找。
 * 只覆盖已离线缓存的章节（没缓存的搜不到）。
 */
@Serializable data class BookSearchHit(
    val chapterUrl: String,
    val chapterIndex: Int,
    val title: String,
    val snippet: String,
    /** 关键词在**这一章正文**里的字符偏移；正文与缓存不一致（AI 覆盖）时可能偏。 */
    val offset: Int,
)
/**
 * AI 闭环（阅读器 AI 闭环 feature，2026-10）：一本书某一章被 AI 净化/润色后的「覆盖正文」。
 * 读者选中/整章交给 AI，AI 返回干净正文，落这张表；`GET/POST /api/books/content` 读到覆盖就回它，
 * 正文实时重载（所见即所得）。`kind` 区分 `ai_clean`（净化）/ `ai_rewrite`（润色）。
 */
@Serializable data class ContentProcess(
    val sourceId: String,
    val bookUrl: String,
    val chapterUrl: String,
    val kind: String,
    val original: String,
    val processed: String,
    val updatedAt: Long,
)
/** 写覆盖正文的请求体（落库用）。 */
@Serializable data class ContentProcessRequest(
    val sourceId: String,
    val bookUrl: String,
    val chapterUrl: String,
    val kind: String,
    val original: String,
    val processed: String,
)
@Serializable data class BookshelfWriteRequest(
    val sourceId: String,
    val bookUrl: String,
    val name: String,
    val author: String? = null,
    val tocUrl: String,
    val coverUrl: String? = null,
    val alternateSources: List<SearchResult>? = null,
)
/** 粘贴详情页链接加书；`sourceId` 为空时由服务端按站点地址与 `bookUrlPattern` 自动匹配。 */
@Serializable data class BookshelfFromUrlRequest(
    val url: String,
    val sourceId: String? = null,
)
@Serializable data class BookshelfSourceSwitchRequest(
    val oldSourceId: String,
    val oldBookUrl: String,
    val book: BookshelfWriteRequest,
    val alternateSources: List<SearchResult>? = null,
    /**
     * 新目录提示（可选）：换源弹窗已经为候选抓过目录，把它带过来，服务端就不必依赖
     * `book_toc_cache` 是否还在缓存里。缺省时（老客户端）服务端回落到缓存。
     */
    val newChapters: List<SwitchTocHint>? = null,
)

/** 新目录里的一章：只要匹配与落点需要的三样，不带 VIP/更新时间那些展示字段。 */
@Serializable data class SwitchTocHint(val index: Int = 0, val title: String, val url: String)
@Serializable data class BookshelfStatusRequest(val sourceId: String, val bookUrl: String, val completed: Boolean)
@Serializable data class BookshelfInfoUpdateRequest(
    val sourceId: String,
    val bookUrl: String,
    val name: String,
    val author: String? = null,
    val coverUrl: String? = null,
)
data class CachedBookRequest(
    val sourceId: String,
    val bookUrl: String,
    val tocUrl: String,
    val startIndex: Int? = null,
    val endIndex: Int? = null,
    val count: Int? = null,
)
@Serializable data class BookCacheRangeRequest(
    val sourceId: String,
    val bookUrl: String,
    val startIndex: Int? = null,
    val endIndex: Int? = null,
    val count: Int? = null,
)
@Serializable data class CachedChaptersResponse(
    val sourceId: String,
    val bookUrl: String,
    val cachedChapterUrls: List<String>,
    val cachedCount: Int,
    val totalChapters: Int = 0,
    /**
     * 已缓存章节的字数（`chapter_url` → 正文字符数）。
     *
     * 用户要的「当获取到内容的时候，把章节字数显示在右边」就靠这份数据：只有正文真的
     * 落库（服务端缓存或读正文时顺手缓存）的章节才有字数 —— 没内容就没有字数可说。
     * 用 `length(content)` 现算，不另存一列：`book_content_cache` 的行就是内容本身，
     * 加列要么得维护双写一致性、要么回填历史行，都不如直接量。
     * SQLite 的 `length()` 对 TEXT 返回**字符数**（不是字节），中文一章 2000 字就报 2000，
     * 与阅读器里看到的排版字数一致。
     *
     * 与 [cachedChapterUrls] 同序同长，调用方也可以按 url 建表查。
     */
    val cachedWordCounts: List<Int> = emptyList(),
    /**
     * 已缓存但不在当前目录里的章节（书源改版后目录变短的历史正文）。
     * 只有 [tocKnown] 为真时才可信：没有目录缓存就无从判断，服务端不猜。
     */
    val orphanChapters: List<CachedChapterOrphan> = emptyList(),
    /** 这本书在服务端有没有可用的目录缓存（决定 [orphanChapters] 是否是判定结果）。 */
    val tocKnown: Boolean = false,
)
@Serializable data class CachedChapterText(
    val chapterUrl: String,
    val title: String,
    /** 缓存行里记的章序号；历史行可能为 0。 */
    val chapterIndex: Int = 0,
    val content: String = "",
)

/**
 * 目录之外缓存章的正文导出结果（清理缓存前先保存用）。
 *
 * 只读：既不删缓存，也不改目录。目录缓存缺失时 [tocKnown] 为 false、[chapters] 为空 ——
 * 与 `CachedChaptersResponse.orphanChapters` 同一口径，不把「这次没拿到目录」当成死章。
 */
@Serializable data class CachedChapterTextsResponse(
    val sourceId: String,
    val bookUrl: String,
    val tocKnown: Boolean = false,
    val chapters: List<CachedChapterText> = emptyList(),
    /** 命中 [chapters] 的条数上限被截断：还有更多孤立章没导出。 */
    val truncated: Boolean = false,
)
@Serializable data class BookshelfItem(
    val sourceId: String,
    val bookUrl: String,
    val name: String,
    val author: String? = null,
    val tocUrl: String,
    val coverKey: String? = null,
    val chapterIndex: Int? = null,
    val scrollPosition: Double? = null,
    val lastReadAt: Long,
    /** 目录/内容上次刷新时间（epoch 毫秒），派生自 `book_toc_cache.updated_at`；0 = 尚无目录缓存记录。 */
    val tocUpdatedAt: Long = 0,
    val cachedChapters: Int = 0,
    val totalChapters: Int = 0,
    val cacheState: String = "idle",
    val cacheError: String? = null,
    val completed: Boolean = false,
    val alternateSources: List<SearchResult> = emptyList(),
    /** 书架分组，0 = 未分组（见 [BookGroup]）。 */
    val groupId: Long = 0,
    /**
     * 这本本地书实际用的目录规则（`builtin` 或 `txtTocRule.json` 里的 id）；在线书为 null。
     * 存"实际生效的那条"而不是"用户选的那条"：选了 A 却因切不出第二章回落到 B 时，
     * 界面必须能说清现在是 B。
     */
    val tocRule: String? = null,
    /** 书源的 `bookSourceType`：0 文本 / 1 音频 / 2 图片(漫画) / 3 文件 / 4 视频。 */
    val sourceType: Int = 0,
    /**
     * 统一内容身份的稳定 id（见 docs/DATA_ARCHITECTURE.md）。由书架读路径经
     * `source_entry → content_item` 桥接得到；老库未回填或无映射时为 null。
     * 换源前后保持不变，是相对 (source_id, book_url) 的长期稳定标识。
     * 默认 null：调用方（老客户端/测试夹具）无需改动即可构造。
     */
    val workId: String? = null,
)

/**
 * 换源前的影响面：换源这一下会从旧书源删掉这只书在本源的哪些数据。
 *
 * 与 `Bookshelf.switchBookshelf` 的删除集合一一对应（书架、进度、笔记、书签、正文缓存、目录缓存），
 * 只读统计、不改库；用途是让界面在「切换」之前如实告诉用户要丢什么，而不是事后才发现。
 * 全部为 0 表示换源不会丢任何数据（比如只是改了个书源）。
 */
@Serializable data class SwitchImpact(
    val sourceId: String,
    val bookUrl: String,
    /** `book_note` 里 `bookmark = 0` 的条数（划线与笔记）。 */
    val notes: Int = 0,
    /** `book_note` 里 `bookmark = 1` 的条数（纯书签）。 */
    val bookmarks: Int = 0,
    /** 是否读过：`reading_progress` 是否有行（换源后进度会从头开始）。 */
    val hasProgress: Boolean = false,
    /** 正文缓存章数（`book_content_cache`）。 */
    val cachedChapters: Int = 0,
    /** 是否有目录缓存（`book_toc_cache`）。 */
    val tocCached: Boolean = false,
)

/**
 * 阅读成就（服务端口径）：七项指标各自的当前值、档位定义与解锁进度。
 *
 * 全时段聚合（不受 `/api/reading-log?days=` 的 365 天上限约束）；只读派生、不落表。
 * `tierIndex` 为已解锁到的档位下标（-1 表示一档未解锁），`nextTarget` 为下一档目标（全部达成为 null），
 * `tierProgress` 为当前档到下一档之间的进度 0..1。
 */
@Serializable data class AchievementView(
    val id: String,
    val group: String,
    val title: String,
    val description: String,
    /** seconds / days / books / notes / bookmarks。 */
    val unit: String,
    val value: Long,
    val tiers: List<Long>,
    val tierIndex: Int,
    val nextTarget: Long? = null,
    val tierProgress: Double,
    val unlocked: Boolean,
)
