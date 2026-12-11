# G1-03 阅读进度可靠性与多端写入一致性：研究卡 v0.1

> 状态：研究卡（未授权实施）。基线：本仓 `a043f06`（本地测试基线 `142598a` 之上，2026-12-11 复核）。
> 上游决策：G1-02-B ADR-01..08 已冻结；本卡只研究**进度写入的可靠性**，不改 `positionChecksum` 协议，不重复 B 轮。
> 边界：不实现离线队列、不做冲突 UI、不改 schema；先把"会丢什么、在什么顺序下丢"钉成可复现实验。

## 0. 一句话

当前实现是**单端串行、多端后写覆盖（LWW）**：同一页面内的保存被 `progressSaver` 串成一条链，不会自己乱序；
但两个设备/两个标签页/离线补发之间没有任何版本判据，**后到达服务器的旧位置会静默覆盖新位置**，且
旧客户端"只写滚动、不写逻辑位置"的更新会把 `chapter_index` 与 `char_offset` 拆成不一致的一对。

## 1. 已确认事实（源码，file:line）

| # | 事实 | 证据 |
| --- | --- | --- |
| P1 | 服务端 PUT 是整行 upsert，**无版本/条件写**，后到即覆盖 | `data/ReadingDao.kt:32-45`：`insert ... on conflict(source_id,book_url) do update set ...position_checksum=excluded...` |
| P2 | `updated_at` 由**服务端** `System.currentTimeMillis()` 写入，不是客户端时间 | `data/ReadingDao.kt:18`、`:45` |
| P3 | 旧客户端（`charOffset == null`）只更新 `chapter_url/chapter_index/scroll_position/updated_at`，**不碰** `char_offset/paragraph_anchor/position_checksum` | `data/ReadingDao.kt:19-25` |
| P4 | 因而旧客户端切章后，行内可能是"新 `chapter_index` + 旧 `char_offset/checksum`"的混合态 | P1+P3 的直接组合；读取方 `getProgress` 原样返回 `ReadingDao.kt:49-51` |
| P5 | PUT 校验只看形状，不看先后：`chapterIndex >= 0`、`0 <= scrollPosition <= 1`、`charOffset >= 0`，不校验与已存值的关系 | `http/ReadersRoutes.kt:40-47` |
| P6 | 前端保存是 1200ms 防抖 + 单链 drain：`pending` 只留最新快照，`while (pending !== null)` 串行 `await save` | `content/progressSaver.ts:15-63` |
| P7 | 页面隐藏/`pagehide`/`online` 会立即 `persist` 一次，组件卸载 `flush` | `features/reader/useReaderProgress.ts:34-46` |
| P8 | 备份导入按 `excluded.updated_at >= reading_progress.updated_at` 合并；`ImportDao` 的进度段只写 `char_offset` 等旧列集合 | `data/ImportDao.kt:186-193`；`data/LibraryRestoreDao.kt:88` |
| P9 | 表结构无 `revision/epoch/device_id` 列，主键即 `(source_id, book_url)` | `core/data/.../Schema.kt:43-48` + 后续迁移只加列不加版本 |

**结论**：单端内顺序有保证（P6）；跨端**没有**（P1/P2/P5）。`updated_at` 只能事后看"谁后到"，不能阻止覆盖，
也不能判断"这次写入携带的位置是否比库里旧"。

## 2. 会丢什么：四个可复现场景

| 场景 | 操作序列 | 预期（当前实现） | 用户可见后果 |
| --- | --- | --- | --- |
| S1 双端乱序 | A 读到第 10 章 → B 读到第 12 章 → A 的请求后到 | A 覆盖 B，回第 10 章 | "我在另一台读到 12 章，回来又变 10 章" |
| S2 离线补发 | 手机离线读到 15 章，排队；桌面在线读到 20 章；手机联网补发 | 队列里的 15 章覆盖 20 章 | 进度倒退，且无提示 |
| S3 时钟偏差 | 客户端自带 `updatedAt`（当前协议不传，但导入/第三方可能传） | 服务端忽略客户端时间，按到达顺序 | 若未来引入客户端时间会误判 |
| S4 新旧混合 | 旧客户端只写滚动并切到第 8 章；新客户端行内 `char_offset` 仍指第 7 章 | 混合态：`chapter=8`、`char_offset/checksum` 指 7 章 | 打开书可能落错章/触发 checksum 降级 |
| S5 同键并发 | 两端同时 PUT（毫秒级） | SQLite 串行化，最后提交者赢；无 409 | 随机一边的进度丢失 |

S1/S4 不需要模拟网络就能用两条 PUT 复现；S2 需要一个带延迟的队列（前端 `progressSaver` 已有 `failed → pending=snapshot` 的
重试位，但没有持久队列）。S3 目前只是**协议风险**，不是现存缺陷。

## 3. 与 G1-02-B 的分工

- G1-02-B 解决"**同一行里** `charOffset` 与正文/转换是否还对得上"（身份不匹配 → 段首/比例）。
- G1-03 解决"**哪一行版本应该赢**"（先后、离线、混合写）。两者正交：
  B 轮之后 S4 仍会发生（旧客户端不会写 v2 checksum），但 B 轮至少让"混合态的 checksum"被识别为旧格式并降级，
  不会把旧 `char_offset` 当成精确位置直接用。

## 4. 候选方向（只记录，不选型）

| 方案 | 做法 | 代价 | 主要风险 |
| --- | --- | --- | --- |
| A 现状 + 观测 | 记录每次覆盖的 `(before, after, updated_at)`，先量化发生率 | 低 | 不解决丢失 |
| B 条件写（乐观锁） | 加 `position_epoch`/`If-Match`，读时带 epoch，写时 `where epoch=?`，冲突 409 | 中（加列 + 协议字段） | 旧客户端不带 epoch → 需兼容分支 |
| C 单调规则 | 服务端只接受"更远"的进度（章号大 / 同章 charOffset 大），否则忽略 | 低-中 | "往回读"是合法行为，会误拒 |
| D 分设备行 + 读时合并 | 主键加 `device_id`，GET 返回最近若干条由客户端选 | 高（schema + 契约） | 合并规则本身又是一套协议 |

**倾向（待评审）**：先做 A（观测）+ S4 的读取侧防御（B 轮已覆盖大半），把 B 作为"真要修丢失"时的第一候选；
C 不建议作为默认（回读合法），D 留到有多端同步需求再评估。

## 5. 实验设计（若进入实施）

1. **S1/S4 复现**：直接对 `PUT /api/reading-progress` 发两条序列（新→旧、新→旧客户端体），`GET` 断言"后到赢"与混合态字段。
2. **S2 队列**：给 `progressSaver` 注入可控 `save`（先失败 N 次），确认重试只保留**最新**快照，不会补发中间态；
   再模拟"离线期间产生 3 个快照、联网只发最后一个"——当前 `pending` 覆盖语义是否足够。
3. **并发**：两个请求同时打同键，断言无 500、最终行完整（不出现半更新）。
4. **观测**（若做 A）：在 `saveProgress` 记录 `old.updated_at > new.updated_at` 或"章号回退"的计数与样本，先跑一周。

## 6. 明确排除

- 不做多端实时同步/冲突合并 UI。
- 不为此改 `positionChecksum` 格式（B 轮已定）。
- 不引入客户端时钟作为权威。
- 不在本卡内改 schema；若选 B/D，另立迁移卡。

## 7. 开放问题

- Q1：`chapter_index` 回退是否一定是"错"？重读前一章是合法操作，任何"只许前进"的规则都要先定义"显式回读"信号。
- Q2：旧客户端的混合态（P4）是否应该在服务端**拒绝**（400）而不是静默保存？拒绝会让旧客户端切章失败，需评估。
- Q3：备份导入的 `updated_at` 合并与在线 PUT 是两套顺序语义，是否需要统一？
- Q4：`progressSaver` 的 `failed` 重试位在页面关闭时是否可能丢最后一次（`pagehide` 的 fetch 是否 keepalive）？

> 本卡只做问题定义与实验设计；任何实现（尤其 schema/协议改动）需用户单独授权。

## 8. 观测 A 与 S4 设计草案（2026-12-11 用户批准 A+S4，未实施）

> 边界：本节只定义观测字段与读取侧防御，不改 schema、不加接口、不写产品代码；实施待 G1-02-B P3 之后。

### 8.1 观测 A：在写入口记“覆盖了什么”

**位置**：`ReadingDao.saveProgress`（`product/app/src/main/kotlin/io/legado/data/ReadingDao.kt:32-45`）在 upsert 前读一次旧行，只记分类结果，不改写行为。

| 字段 | 取值 | 用途 |
| --- | --- | --- |
| `client_kind` | `web` / `desktop` / `unknown`（由 UA/头分类，不存原始串） | 判断旧客户端占比 |
| `stored_identity` | `v2` / `legacy` / `unknown` / `invalid` / `absent` | 旧格式写入规模 |
| `has_char_offset` | `stored.charOffset >= 0` | 混合态是否真实存在 |
| `chapter_move` | `forward` / `backward` / `same` | 区分“正常回读”与“乱序覆盖” |
| `overwrote_newer` | `old.updated_at > now`（服务端时钟） | 后写覆盖的计数（不含时钟跳变样本） |
| `checksum_shape` | `v2` / `8hex` / `other` | 与 `stored_identity` 交叉校验 |

**隐私**：不记正文/笔记/书源请求；`client_kind` 是枚举；样本只留计数与 `chapter_move` 分布，日志保留 7 天。采样：全量计数 + ≤1% 明细（明细也只含上述枚举）。

**判据**：连续 7 天 `overwrote_newer / total < 0.1%` 且 `chapter_move=backward` 占多数 → 现协议足够，不上乐观锁；否则再评估 B。

### 8.2 S4：读取侧防御（与 G1-02-B 的 `restoreDecision` 共用纯函数）

| 存储状态 | 读取行为 |
| --- | --- |
| `v2` 精确相等 | 用 `charOffset`（沿用现守卫） |
| `v2` 仅 transform 变 / content 变 | 段首；无段号→比例 |
| `legacy` | A-lite 原逻辑（不等→段首） |
| `unknown` / `invalid` / 缺失 | 比例；**不猜测、不抛异常** |
| `charOffset < 0`（内存哨兵） | 按段首/比例，绝不回写 |

**硬规则**：S4 只影响“读到什么”，不改写库；若判定降级，`chapter_index` 保留，`charOffset` 视为不可用。单测直接复用 P1 的 `restoreDecision` 矩阵 + 新增 3 条读取降级用例（P2 一并落地）。
