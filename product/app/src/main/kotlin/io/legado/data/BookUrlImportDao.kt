package io.legado.data

import io.legado.model.SourceRecord

/**
 * 按用户维护的书源顺序读取全部启用书源，供“粘贴书籍链接”匹配使用。
 *
 * 这里不改搜索的排序口径：搜索有自己的权重/体检顺序；书页链接匹配则与书源列表一致，
 * 尊重 `sort_order`，同序时再按名称稳定排序。
 */
fun Database.listBookUrlImportSourceRecords(): List<SourceRecord> = connect { db ->
    val sql = """
        select id, payload, version, updated_at, coalesce(json_extract(payload, '$.weight'), 0)
        from source
        where enabled = 1
        order by sort_order is null, sort_order, name collate nocase
    """.trimIndent()
    db.prepareStatement(sql).use { statement ->
        statement.executeQuery().use { rs ->
            buildList {
                while (rs.next()) {
                    add(
                        SourceRecord(
                            id = rs.getString(1),
                            json = rs.getString(2),
                            version = rs.getLong(3),
                            updatedAt = rs.getLong(4),
                            weight = rs.getInt(5),
                        ),
                    )
                }
            }
        }
    }
}
