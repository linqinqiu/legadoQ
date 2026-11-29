# legadoQ 数据架构：统一内容身份落地设计

> 性质：设计 + 落地记录（DATA_ARCHITECTURE.md），对应规划 §5 与 P1。
> 状态：**v2 建表回填与 v3 自动归并修复均已产品化并注册进 `SchemaVersion.steps`，当前 `TARGET=3`**：新增 4 张表，现有 21 张表一行不改、一列不加；产品读写路径尚未接入，仍按 `(source_id, book_url)` 读写。
> 实测基线：`948eaf3`；schema 真源 `product/core/data/src/main/kotlin/io/legado/data/core/Schema.kt`。
> 实现：`product/app/src/main/kotlin/io/legado/data/ContentIdentityMigration.kt`。
> 迁移测试：`product/app/src/test/kotlin/io/legado/data/ContentIdentityMigrationTest.kt`（15 项）+ `product/app/src/test/kotlin/io/legado/data/SchemaVersionTest.kt`（8 项）。

---

## 1. 为什么要做、如何分两步落地

规划要求"统一内容身份"（Work / ContentItem / SourceEntry / LocalAsset 四层），并特别强调"不要把书名当全局唯一 ID"。这是最高风险改造：它触及所有书/章节/进度表。

按收敛方案的原则——**允许重写，但重写必须有证据；允许大改，但每次大改必须能验收**——P1 分两步落地：

1. 前置项：写设计（本文）+ 写迁移测试，先证明「旧数据能安全升级、能回滚、身份映射不丢」（已完成）。
2. 正式集成：把迁移提升为产品代码、注册 v2、提供 `work_id` 桥接与显式合并/拆分（已完成）。

**仍未做**：把产品读写路径切到新模型。切换必须在明确新模型如何与现有 DAO 共存之后进行；在此之前新表只是只读旁路，不改变任何现有行为。

## 2. 现状事实（实测，非假设）

### 2.1 身份锚点：复合主键，不是书名

现有 21 张表全部集中在 `Schema.kt:17-193`。凡是与"书"相关的表，身份锚点都是 **`(source_id, book_url)` 复合主键**：

| 表 | 主键 | 出处 |
| --- | --- | --- |
| `book_shelf` | `(source_id, book_url)` | `Schema.kt:53-59` |
| `reading_progress` | `(source_id, book_url)` | `Schema.kt:43-47` |
| `book_content_cache` | `(source_id, book_url, chapter_url)` | `Schema.kt:73-78` |
| `book_cache_status` | `(source_id, book_url)` | `Schema.kt:87-92` |
| `reading_log` | `(day, source_id, book_url)` | `Schema.kt:157-162` |
| `book_note` | `id` 自增，但按 `(source_id, book_url, ...)` 索引 | `Schema.kt:165-174` |
| `book_shelf_tombstone` | `(source_id, book_url)` | `Schema.kt:64-67` |

结论：**书名/作者不是标识**，只是 `book_shelf.name/author` 普通字段。这一点纠正了"当前以书名为核心标识"的常见误解。

### 2.2 现有"多来源"只是封面候选

`book_shelf.alternate_sources`（JSON）存的是搜索结果候选，**仅用于封面解析**（`cache/CoverResolution.kt:38-70`），不是内容载体关系。同一本书从 A/B 两个书源抓，在 `book_shelf` 里是两行独立记录，没有统一的"作品"实体把它们关联起来。

### 2.3 迁移框架（复用，不重造）

- `Schema.createTables(db)`：只建表/索引/触发器，幂等（`Schema.kt:14`）。
- `SchemaVersion`：`pragma user_version` 存版本号；`BASELINE=1`、`UNIFIED_IDENTITY=2`、`IDENTITY_REPAIR=3`、`TARGET=3`；`steps` 注册表依次为 `1 to ::baseline`、`2 to ContentIdentityMigration::migrate`、`3 to ContentIdentityMigration::repairAutomaticMerges`（`SchemaVersion.kt:29-50`）。
- `migrate(db, target, plan)`：逐级升级，版本与迁移动作同事务，失败回滚、库停在旧版可原地重试（`SchemaVersion.kt:68-90`）。
- 新增一步的做法（框架注释已写明）：`TARGET` 加一，在 `steps` 注册 `新版本号 to 动作`；动作必须能在旧库形状上跑（`SchemaVersion.kt:25-26`）。

## 3. 目标模型：四层身份

### 3.1 概念与现有数据的对应

| 概念 | 含义 | 现有对应 |
| --- | --- | --- |
| `Work` | 用户认为的同一作品 | **无**——当前缺失，需新建 |
| `ContentItem` | 一个具体内容载体（如某书源的在线版、某本地 EPUB） | 部分对应 `book_shelf` 的一行，但未抽象 |
| `SourceEntry` | 某书源提供的资源定位 | 对应 `(source_id, book_url)` 二元组 |
| `LocalAsset` | 用户本地拥有的文件 | 当前无统一表（本地书路径散在缓存/配置） |

关系（逻辑关系示意）：

```
Work (稳定 work_id)
 ├── ContentItem (content_id, 类型: online/local)
 │    ├── SourceEntry (source_id, book_url)     ← 映射现有在线书
 │    └── LocalAsset (file_path, hash)          ← 映射本地文件
 └── UserMetadata (标签/收藏/笔记，通过 work_id 关联)
```

### 3.2 设计决策（关键）

1. **不等价替换，采用叠加层**：新增 4 张表，不删不改现有 21 张表的任何列。现有 DAO 继续按 `(source_id, book_url)` 读写，零改动。
2. **`work_id` 是稳定 UUID**，不由书名生成。v2 曾把书名/作者作为回填时的**分组线索**（best-effort 种子）；v3 已把多内容作品拆回独立作品，后续只能由用户显式合并/拆分。
3. **回填是幂等的**：重复运行不产生重复 `work`/`content_item`（`source_entry` 主键预查 + `content_item` 唯一约束）。
4. **`SourceEntry` 保留原始 `(source_id, book_url)`**，作为新旧模型的桥：现有代码可按这个二元组找到对应的 `work_id`。
5. **专业类型数据不外移**：漫画页序、音频位置、EPUB CFI 仍留在各自专属结构，通用层只存身份与关系，不存内容。

### 3.3 新增表结构（DDL，已实现于 `ContentIdentityMigration.CREATE_SQL`）

```sql
-- v2 新增：统一作品
create table if not exists work (
  work_id      text primary key,          -- 稳定 UUID，不由书名派生
  title        text not null,             -- 展示用，非唯一键
  author       text,
  created_at   integer not null,
  updated_at   integer not null
);
create index if not exists idx_work_title on work(title collate nocase);

-- v2 新增：内容载体（一个作品的一个具体版本/来源形态）
create table if not exists content_item (
  content_id   text primary key,          -- 稳定 UUID
  work_id      text not null references work(work_id),
  kind         text not null,             -- 'online' | 'local'
  locator_key  text,                      -- online 取 source_id|book_url；local 取规范化 file_path
  created_at   integer not null,
  unique (work_id, kind, locator_key)     -- 与 source_entry 主键共同保证回填幂等
);
create index if not exists idx_content_work on content_item(work_id);

-- v2 新增：书源提供的资源定位（新旧桥）
create table if not exists source_entry (
  source_id    text not null,
  book_url     text not null,
  content_id   text not null references content_item(content_id),
  primary key (source_id, book_url)       -- 直接复用现有主键，天然一一对应
);

-- v2 新增：本地文件
create table if not exists local_asset (
  asset_id     text primary key,
  content_id   text not null references content_item(content_id),
  file_path    text not null,
  file_hash    text,
  size_bytes   integer,
  updated_at   integer not null
);
create index if not exists idx_asset_path on local_asset(file_path);
```

说明：`locator_key` 已物化为真实列（DDL 草案曾遗漏它却在 `unique` 中引用，那是无效 SQL，已按实现修正）。`unique (work_id, kind, locator_key)` 与 `source_entry` 主键共同保证回填幂等。显式拆分会把该行的 `locator_key` 置空，避免定位键冲突并标记该内容已由用户显式拆分。

## 4. 迁移步骤（v1 → v2 → v3）

1. **v2 建 4 张新表**（§3.3 DDL），全部 `if not exists`，在 `SchemaVersion.steps` 注册 `UNIFIED_IDENTITY to ContentIdentityMigration::migrate`。
2. **v2 回填 `work` + `content_item` + `source_entry`**：遍历 `book_shelf` 每一行 `(source_id, book_url, name, author)`：
   - 以 `(name, author)` 为分组线索，best-effort 归到同一 `work`；`author` 用 `coalesce` 处理 null。这是**已发布的 v2 历史语义，不再改写**。
   - 每个 `book_shelf` 行生成一个 `content_item(kind='online', locator_key=source_id|book_url)` 和一个 `source_entry(source_id, book_url)` 桥。
   - 先查 `source_entry` 是否已存在再回填，保证幂等；**不改动 `book_shelf` 一行**。
3. **v2 回填 `local_asset`**：当前本地书无统一表，v2 只建空表结构，待本地文件中心落地后由写入路径填充；迁移不臆造数据。
4. **v2 版本号落盘**：与现有框架一致，`setCurrent(db, 2)` 与建表/回填同事务。
5. **v3 修正自动归并**：把含多个 `content_item` 的 `work` 保留首项，其余内容新建 `work` 后只改 `work_id`；`content_id`、`source_entry`、`locator_key` 与 `book_shelf` 均不变。新作品标题/作者取关联书架行，缺失时用“未命名”。当前合并/拆分能力尚未接 UI/API，因此 v2 库中的多内容作品都来自历史自动归并；重跑不会再拆。
6. **版本号落盘**：`setCurrent(db, 3)` 与 v3 修复同事务；失败整批回滚到 v2，可原地重试。

## 5. 兼容判据（验收标准）

实测：`SchemaVersionTest` 8 项 + `ContentIdentityMigrationTest` 15 项，全部通过（Gradle `:app:test`，2026-11-29）。

| 类别 | 判据 |
| --- | --- |
| 幂等 | 同一库跑两次迁移，4 张表行数不变；重复运行不产生重复 work/content_item |
| 旧数据不丢 | 迁移前后 `book_shelf`/`reading_progress` 行数与各列值完全一致 |
| 桥接正确 | 每个 `(source_id, book_url)` 都能在 `source_entry` 找到唯一对应 `content_id` |
| v2 历史分组 | 同名同作者的多个来源曾归到同一 `work`；不同作者不错误合并 |
| v3 修复 | 多内容作品拆回独立作品；`content_id`/`source_entry`/`locator_key`/书架不变，重入不重复拆 |
| 空库 | 全新库建表后可迁移；v2 到 `user_version=2`，完整升级到 v3，均无异常 |
| 版本回退保护 | 库版本 > TARGET 时拒绝启动（复用框架既有语义） |
| 事务回滚 | 回填中途失败，4 张新表与版本号一起回滚，库停在 v1 可重试；v3 修复失败则拆分与版本一起回滚到 v2 |
| 本地表空 | `local_asset` 迁移后为空表（不臆造本地文件数据） |
| `workIdOf` | `(source_id, book_url)` → 稳定 `work_id`；未映射返回 `null` |
| `mergeWork` | 显式合并后桥接仍可达、源作品删除；目标不存在/自合并/重复合并均返回 `false` |
| `splitContent` | 显式拆分后内容移到新作品、桥接跟着走、旧作品保留；不存在的内容返回 `null` |

## 6. 已落地的边界

- **新增**：`docs/DATA_ARCHITECTURE.md`（本文）、`ContentIdentityMigration.kt`、`ContentIdentityMigrationTest.kt`。
- **修改**：`SchemaVersion.kt`（注册 v2/v3）、`SchemaVersionTest.kt`（旧测试钉回 `BASELINE` 语义）、`ContentIdentityMigrationTest.kt`（v3 修复、重入、回滚与完整升级判据）。
- **未改**：`Schema.kt`（21 张表）、`Migration.kt`、`build.gradle`、任何 DAO/ROUTE/UI。
- 迁移逻辑是**产品代码**，已由 `Database.kt:97` 的启动迁移实际调用；测试直接调用同一实现，不再有测试内参考实现。
- 显式合并/拆分是**数据层能力**，尚未接到任何 UI/API；不会自动触发。

## 7. 后续接入清单

1. ~~把 v2 迁移提升为产品代码并注册 `SchemaVersion.steps`~~（已完成）。
2. ~~修正 v2 按书名/作者自动归并，新增 v3 保守修复~~（已完成）。
3. ~~提供 `work_id` 查询接口~~（已完成：`ContentIdentityMigration.workIdOf`），但书架/阅读器尚未调用。
4. 本地文件中心落地后，填充 `local_asset` 与 `content_item(kind='local')`。
5. ~~数据层显式合并/拆分~~（已完成：`mergeWork`/`splitContent`）；**业务规则仍未接**：何时触发、权限、冲突提示、撤销，需在 UI/API 层定义。
6. 把书架/阅读器读路径切到 `work_id` 聚合，同时保持 `(source_id, book_url)` 写路径不变，验证双模型共存。
