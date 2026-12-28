package io.legado.data

import io.legado.model.AchievementView
import java.time.LocalDate

/**
 * 阅读成就（服务端口径，v1）。
 *
 * 全时段从现有表聚合，不建表、不写库：
 * - `reading_log`：累计秒数、有记录的天数、最长连续天数（本地日 `YYYY-MM-DD`）；
 * - `book_shelf`：书架本数、`completed = 1` 的读完本数；
 * - `book_note`：`bookmark = 0` 为划线与笔记，`bookmark = 1` 为纯书签（与 `SwitchImpact` 同口径）。
 *
 * 定义与阈值写在这里（单一事实源），前端只负责展示；以后接同步/解锁时间时，鉴权与解锁记录挂在服务端。
 */
private data class AchievementDef(
    val id: String,
    val group: String,
    val title: String,
    val description: String,
    val unit: String,
    val tiers: List<Long>,
)

private const val HOUR = 3600L

private val ACHIEVEMENT_DEFS: List<AchievementDef> = listOf(
    AchievementDef(
        id = "reading-time", group = "阅读", title = "阅读时光", description = "累计阅读时长",
        unit = "seconds", tiers = listOf(1 * HOUR, 10 * HOUR, 100 * HOUR, 1000 * HOUR),
    ),
    AchievementDef(
        id = "reading-days", group = "习惯", title = "开卷日常", description = "有阅读记录的天数",
        unit = "days", tiers = listOf(7, 30, 100, 365),
    ),
    AchievementDef(
        id = "reading-streak", group = "习惯", title = "手不释卷", description = "最长连续阅读天数",
        unit = "days", tiers = listOf(3, 7, 30, 100),
    ),
    AchievementDef(
        id = "finished-books", group = "书架", title = "完读一本", description = "书架上标记为「读完」的书",
        unit = "books", tiers = listOf(1, 10, 50),
    ),
    AchievementDef(
        id = "shelf-books", group = "书架", title = "藏书渐丰", description = "书架上的书",
        unit = "books", tiers = listOf(10, 50, 200),
    ),
    AchievementDef(
        id = "notes", group = "笔记", title = "不动笔墨", description = "划线与笔记的条数",
        unit = "notes", tiers = listOf(10, 50, 200),
    ),
    AchievementDef(
        id = "bookmarks", group = "笔记", title = "书签常客", description = "书签的个数",
        unit = "bookmarks", tiers = listOf(3, 10, 30),
    ),
)

/** 最长连续天数：去重、升序、只认能解析的本地日；相邻差 1 天接着数。 */
internal fun longestReadingStreak(days: Collection<String>): Int {
    val dates = days.mapNotNull { runCatching { LocalDate.parse(it) }.getOrNull() }.distinct().sorted()
    var best = 0
    var run = 0
    var previous: LocalDate? = null
    for (date in dates) {
        run = if (previous != null && date.toEpochDay() - previous.toEpochDay() == 1L) run + 1 else 1
        if (run > best) best = run
        previous = date
    }
    return best
}

private fun evaluateAchievement(def: AchievementDef, value: Long): AchievementView {
    var tierIndex = -1
    for (index in def.tiers.indices) {
        if (value >= def.tiers[index]) tierIndex = index else break
    }
    val base = if (tierIndex >= 0) def.tiers[tierIndex] else 0L
    val nextTarget = def.tiers.getOrNull(tierIndex + 1)
    val rawProgress = if (nextTarget == null) 1.0
    else ((value - base).toDouble() / (nextTarget - base).coerceAtLeast(1L)).coerceIn(0.0, 1.0)
    val progress = kotlin.math.round(rawProgress * 10_000.0) / 10_000.0
    return AchievementView(
        id = def.id,
        group = def.group,
        title = def.title,
        description = def.description,
        unit = def.unit,
        value = value,
        tiers = def.tiers,
        tierIndex = tierIndex,
        nextTarget = nextTarget,
        tierProgress = progress,
        unlocked = tierIndex >= 0,
    )
}

/** 全时段聚合各指标并按定义顺序评估七项成就（只读）。 */
fun Database.achievementStatuses(): List<AchievementView> = connect { db ->
    fun count(sql: String): Long = db.createStatement().use { st ->
        st.executeQuery(sql).use { rs -> if (rs.next()) rs.getLong(1) else 0L }
    }
    val totalSeconds = count("select coalesce(sum(seconds), 0) from reading_log")
    val readingDays = mutableListOf<String>()
    db.createStatement().use { st ->
        st.executeQuery("select distinct day from reading_log").use { rs ->
            while (rs.next()) rs.getString(1)?.let { readingDays += it }
        }
    }
    val values = mapOf(
        "reading-time" to totalSeconds,
        "reading-days" to readingDays.size.toLong(),
        "reading-streak" to longestReadingStreak(readingDays).toLong(),
        "finished-books" to count("select count(*) from book_shelf where completed = 1"),
        "shelf-books" to count("select count(*) from book_shelf"),
        "notes" to count("select count(*) from book_note where bookmark = 0"),
        "bookmarks" to count("select count(*) from book_note where bookmark = 1"),
    )
    ACHIEVEMENT_DEFS.map { def -> evaluateAchievement(def, values[def.id] ?: 0L) }
}
