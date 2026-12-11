# G1-02 阅读状态协议（设计基线 v0.1）

> 基线：本地 `a043f06` + 工作树（2026-12-10）。**只读取证，未改产品代码、未提交。**
> 证据行号以 2026-12-10 工作树为准；工作树有并行改动，行号会漂。
> 本文是**协议草案**，不是已实现类型；「目标」与「现状」分列，未实现的一律标注。

---

## 0. 结论先行：现有实现已有什么、缺什么

**已有**：逻辑位置模型（`charOffset + paragraphAnchor + checksum`）、段落起点二分、
排版变化锚定、窗口**宽度**变化锚定、延迟保存/失败保留/`pagehide` 落盘、后端进度 DTO 与兼容写库。

**缺的不是模型，是协议**。本轮源码核对发现 5 个协议级缺口：

| # | 缺口 | 证据 |
| --- | --- | --- |
| F1 | `paragraphAnchor` 是**序号**（`p{index}`），且恢复时**优先于 charOffset** | `content/logicalPosition.ts:55-57`；`ReaderScreen.tsx:791-800` 用 `/^p(\d+)$/` 先按锚点滚 |
| F2 | 保存了 `positionChecksum`，但恢复时**只判存在、不判相等** | `content/restorePosition.ts:44-50` 的 `usableLogical` 不接收当前 checksum |
| F3 | `charOffset` 的分页/滚动两套 `starts` 语义不同，跨模式并不天然等价 | `ReaderScreen.tsx:790` 注释「分页与滚动是两套 starts」 |
| F4 | 正文请求**没有代际/中止**，旧章响应晚到无判据 | `useReaderChapterContent.ts` 无 `AbortController`/gen 字样 |
| F5 | 备份导入会把 `paragraph_anchor/position_checksum` 置空，静默降级 | `ImportDao.kt:186-191`；`LibraryRestoreDao.kt:88-93` |

另有：`schemaVersion` 实际是 `positionVersion=1`（写死）、`capturedAt` 被服务端 `updatedAt` 覆盖
（保存时刻 ≠ 采样时刻）、书目身份没有独立对象（靠 `(sourceId, bookUrl)` 两列）。

---

## 1. 当前实现事实与源码证据

### 1.1 前端

| 能力 | 位置 | 事实 |
| --- | --- | --- |
| 逻辑位置类型 | `content/logicalPosition.ts:13-17` | `{charOffset, paragraphAnchor, positionChecksum}` |
| 段起点表 | `logicalPosition.ts:23-34` | `sum(len+1)`，空段不参与，下标 = `data-paragraph-index` |
| 偏移→段 | `logicalPosition.ts:37-53` | 二分；越界夹到最后一段，不返回负 |
| 锚点生成 | `logicalPosition.ts:55-57` | `` `p${index}` ``（序号，非内容指纹） |
| 校验值 | `logicalPosition.ts:60-67` | FNV-1a 32；输入是 `scriptMode + 段落 join`（`ReaderScreen.tsx:546`），**脚本模式变化也会改 checksum** |
| 首屏恢复 | `content/restorePosition.ts:52-75` | `planRestore`：`advancing`/已恢复/非起始章 → 不定位；否则逻辑位置优先，缺 checksum 退比例 |
| 取位 | `ReaderScreen.tsx:683-731` | 视口首段 → 段起点 + 段内 caret 偏移（仅 `scriptMode=off` 求段内） |
| 回位 | `ReaderScreen.tsx:782-800` | 锚点段优先；失败再按 charOffset 二分 |
| 排版锚定 | `hooks/useTypographyAnchor.ts:30-57` | 渲染期旧 DOM 读锚点 → layoutEffect 交给分页/滚动；模式同变让位 |
| 宽度锚定 | `hooks/useWindowResizeAnchor.ts:29-52` | 仅 `scroll` 模式，停稳 120ms 采样，resize 停 180ms 还原；**高度变化不覆盖** |
| 保存 | `content/progressSaver.ts:15-75` | 排队 + 去重；`schedule` 1200ms 防抖；失败保留最后快照 |
| 生命周期 | `useReaderProgress.ts:31-38` | `pagehide` / `visibilitychange` / `online` / unmount 落盘 |

### 1.2 后端

| 层 | 位置 | 事实 |
| --- | --- | --- |
| DTO | `core/model/.../ReadingModels.kt:78-101` | `charOffset: Int?`；`null=没提交`，`0=有效`；`positionVersion=1`；`positionChecksum: String?` |
| 建表 | `core/data/.../Schema.kt:43-48` | 基础表只有 `scroll_position`；position 列由迁移追加 |
| 迁移 | `app/.../data/db/Migration.kt:65-77` | `char_offset default 0`、`paragraph_anchor`、`position_version default 1`、`position_checksum` |
| 写库 | `app/.../data/ReadingDao.kt:15-45` | `charOffset==null`：只更新章/比例，**position 列一个不碰**；`0` 走整组覆盖 |
| 读库 | `ReadingDao.kt:47-49` | 一次 select 十列 |
| 域入口 | `reading/ReadingRepository.kt:37-38` | 进度读写统一入口；仅 `ReadersRoutes` 走它 |
| API 写入 | `web/src/lib/api/domains/reader.ts:150-190` | 总是 `positionVersion: 1`；`keepalive: true` |

测试现状（未重跑，文件存在）：`LogicalPosition.test.ts`、`ReaderProgressSave.test.ts`、
`ReaderProgressSaver.test.ts`、`ReaderRestorePosition.test.ts`、`TypographyAnchor.test.ts`。

---

## 2. 术语与目标数据模型

四个位置概念必须分开命名（现状把它们压在一个 `LogicalPosition` + 组件内 `FramePosition` 里）：

| 概念 | 作用 | 现状 |
| --- | --- | --- |
| `ChapterIdentity` | 章节身份：`(sourceId, bookUrl, chapterUrl)`，`chapterIndex` 只作提示 | 分散在 DTO/组件；索引来自远端目录，会漂 |
| `LogicalPosition` | 章节内字符位置 + 锚点 + 校验 | 已有 |
| `ViewportPosition` | 视口首段采样（`FramePosition` = Logical + chapterIndex） | 组件内局部类型 |
| `DisplayProgress` | 页码/百分比/滚动比例 | `scrollPosition` 仍双写 |

目标快照（**草案，未实现**）：

```ts
type ReadingPositionSnapshot = {
  schemaVersion: 1
  bookIdentity: { sourceId: string; bookUrl: string }
  chapter: { chapterUrl: string; chapterIndex: number }   // index 仅提示
  position: { charOffset: number; paragraphAnchor: string; positionChecksum: string }
  capturedAt: number                                      // 客户端采样时刻
}
```

落库建议：现有 `reading_progress` 十列**足够表达**，不急着加表/加列；
缺的只是把 `capturedAt` 与 `schemaVersion` 的语义写进协议（现 `updatedAt` 是服务端落库时刻）。

---

## 3. 前后端字段映射与兼容策略

| 语义 | DB 列 | Kotlin DTO | HTTP JSON | 前端类型 |
| --- | --- | --- | --- | --- |
| 书 | `source_id, book_url` | `sourceId, bookUrl` | 同名 | `ReadingProgress` |
| 章 | `chapter_url, chapter_index` | `chapterUrl, chapterIndex` | 同名 | 同名 |
| 显示 | `scroll_position` | `scrollPosition` | 同名 | 同名 |
| 逻辑 | `char_offset` | `charOffset: Int?` | 可缺省 | `charOffset?: number` |
| 锚点 | `paragraph_anchor` | `paragraphAnchor: String?` | 可 null | `string \| null` |
| 版本 | `position_version` | `positionVersion` | 固定 1 | 固定 1 |
| 校验 | `position_checksum` | `positionChecksum: String?` | 可 null | `string \| null` |
| 时刻 | `updated_at` | `updatedAt` | 服务端覆盖 | 服务端值 |

**必须保留的兼容规则**（已实现，不能回退）：

1. `charOffset == null` → 只更新章与比例，position 列不动（旧标签页/旧客户端）。
2. `charOffset == 0` 是有效值，必须整组覆盖（章首）。
3. 旧数据有 `charOffset` 无 `checksum` → 视为不可用，退 `scrollPosition`（`restorePosition.ts:44-46`）。
4. 导入/恢复：`paragraph_anchor/position_checksum` 置空、`char_offset` 保留；这是**有意降级**，
   但协议要写明「导入后首次打开允许按字符偏移恢复，锚点回退能力丢失」。

**目标新增规则（未实现）**：

5. 恢复时若 `saved.positionChecksum !== currentChecksum` → 不直接按 `charOffset` 跳，
   先按 `paragraphAnchor` 邻近找段，再按段内比例落点，最后才退 `scrollPosition`。
6. `schemaVersion` 不等于 1 → 走旧路径，不猜字段。

---

## 4. 阅读位置恢复状态机

```
S0 打开书
  └─ GET /api/reading-progress
S1 有进度
  ├─ chapterUrl 命中目录 → 目标章
  ├─ 未命中 → chapterIndex 邻近 → 仍失败 → 起始章（并提示）
  └─ 无进度 → 起始章
S2 正文加载完成 → 生成 starts + currentChecksum
S3 判定
  ├─ advancing（续接推进）→ 不定位（S6）
  ├─ 已恢复过 / 非起始章 → 不定位
  ├─ 有 charOffset 且 checksum 匹配 → 按 charOffset 落点
  ├─ 有 charOffset 且 checksum 不匹配 →（目标）锚点邻近 + 段内比例
  └─ 无逻辑位置 → scrollPosition
S4 采样：视口首段 → LogicalPosition(current checksum)
S5 保存：schedule(1200ms) / persist(pagehide 等)
S6 布局变化：typographySignature 变化 → 旧排版锚点 → 新排版落点
S7 窗口变化：宽度 → 停稳采样/停拖还原；高度 →（目标）另行定义
S8 切章：新章不恢复；旧请求晚到必须丢弃
```

**冲突优先级（目标，需评审）**：

1. 章节身份 > 逻辑位置 > 显示比例。
2. 同一拍里「切章」与「排版变化」同时发生 → 切章优先，排版锚点作废（现状 `useTypographyAnchor.ts:74-76` 已让位）。
3. 内容不一致时「锚点邻近」>「charOffset 直跳」>「比例」。
4. 采样只认当前章；跨章视口（分页横跨 head/current/tail）只在切模式时用 `readViewportPosition`。

---

## 5. 异步代际与竞态规则

现状：正文请求无中止、无代际校验（F4）；保存器只保证「最后快照不丢」，不判断快照是否属于当前会话。

目标规则（按优先级）：

| 规则 | 内容 |
| --- | --- |
| R1 请求代际 | 每次「切章/换书/重载」自增 `sessionGen`；响应落地前 `gen === currentGen` 才写状态 |
| R2 章节身份 | 响应必须带 `chapterUrl`，与当前目标不一致即丢弃（不能只比 index） |
| R3 保存快照 | 快照携带 `bookIdentity + chapterUrl + capturedAt`；落库前丢弃过期章快照 |
| R4 布局还原 | 锚点记录 `gen`；gen 变化后不得用旧锚点抢新章落点 |
| R5 分页测量 | 测量结果带 `signature`，签名变化即作废 |
| R6 取消 | 优先 `AbortController`；不能中止时至少用 gen 丢弃（现状只能做到丢弃） |

---

## 6. 验收矩阵（第一版，状态如实标注）

| # | 场景 | 必须满足 | 优先级 | 现有判据 |
| --- | --- | --- | --- | --- |
| 1 | 首次打开 | 从指定章起点进入 | P0 | 未单测 |
| 2 | 重新打开 | 恢复正确章 + 逻辑位置 | P0 | `ReaderRestorePosition.test.ts`（部分） |
| 3 | 字号/字体/行距变化 | 保持原段与字符位置 | P0 | `TypographyAnchor.test.ts` |
| 4 | 分页↔滚动切换 | 按逻辑位置恢复，不复用页码 | P0 | 未覆盖（F3 风险） |
| 5 | 连续拖窗宽 | 停拖后回原位 | P0 | 未覆盖（无浏览器判据） |
| 6 | 窗口高度变化 | 不错误跳章；分页有策略 | P1 | **未覆盖**（`useWindowResizeAnchor` 只认宽度） |
| 7 | 正文重取 | 内容同→原位置；变→降级定位 | P1 | 未覆盖（F2：checksum 不比较） |
| 8 | 目录刷新 | 按 chapterUrl 恢复，不靠旧下标 | P1 | 未覆盖 |
| 9 | 快速连续换章 | 旧响应不覆盖新章 | P1 | **未覆盖**（F4：无 gen） |
| 10 | 保存失败重试 | 不丢最后有效进度 | P1 | `ReaderProgressSaver.test.ts` |
| 11 | 关页/切标签 | 尽量保存最后快照 | P1 | `ReaderProgressSave.test.ts` |
| 12 | TTS | 独立记录句/段锚点，不污染手动位置 | P2 | 未覆盖 |

> 状态列只表示「本轮是否找到对应判据」，不代表这些场景已通过；P0 的 3/4/5 需要真实浏览器判据。

---

## 7. 后续迁移边界与风险

### 7.1 建议边界（先协议，后代码）

- `ReaderSession`：书/章身份 + `sessionGen`；不碰像素。
- `ReaderPositionController`：采样/恢复/锚点有效性/checksum 比较；**本专项唯一值得先抽的边界**。
- `ReaderLayoutController`：排版签名、分页测量、resize（含高度策略）。
- `ReaderProgressRepository`：读写 + 兼容规则 1–6；不碰 DOM。
- `ReaderContentController`：请求/缓存/取消/代际；不决定位置。

### 7.2 暂不动

- 不拆 `ReaderScreen`（先让 `ReaderPositionController` 有测试再搬）。
- 不改 DB 表结构（十列够用）；`positionVersion` 保持 1。
- 不做「段落内容指纹」替换（先补 F2/F4，再评估）。

### 7.3 风险登记

| 风险 | 处理原则 |
| --- | --- |
| 锚点序号失效（插段/删段） | charOffset 为主 + checksum 相等才直跳；否则邻近回退 |
| 锚点优先级与目标相反（F1） | 先在协议里定「checksum 匹配时 charOffset 优先」，再改代码 |
| 两套 `starts` 不等价（F3） | 跨模式恢复只用「章 + 段 + 段内比例」，不用像素/页码 |
| 旧客户端覆盖新位置 | 保留 `charOffset==null` 不覆盖规则 |
| 导入丢锚点（F5） | 文档写明降级；恢复路径必须容忍空锚点 |
| 高度变化 | 单列 P1，不把宽度能力当完整 resize |
| 采样时刻丢失 | 协议加 `capturedAt`；落库可继续用 `updatedAt`，但 UI 不当作采样时间 |

---

## 附：复现命令

```bash
grep -n 'paragraphAnchor\|charOffset\|positionChecksum' product/web/src/features/reader/content/logicalPosition.ts
sed -n '44,75p' product/web/src/features/reader/content/restorePosition.ts
sed -n '782,800p' product/web/src/features/reader/ReaderScreen.tsx
sed -n '15,49p' product/app/src/main/kotlin/io/legado/data/ReadingDao.kt
sed -n '65,77p' product/app/src/main/kotlin/io/legado/data/db/Migration.kt
grep -n 'AbortController\|signal\|gen' product/web/src/features/reader/useReaderChapterContent.ts
```
