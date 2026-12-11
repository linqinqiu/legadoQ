# G1-02-B 研究任务卡：内容身份与显示变换身份（v1.1 修订稿）

> 状态：**研究设计，未授权实施**（2026-12-11 评审：方向通过、范围通过、矩阵需补充、B-1/B-2 选型暂缓）。
> 基线：本地工作树（A-lite 已收口，未提交）；远端 HEAD `a043f06`。本文只读取证；不改产品代码、不改 schema、不提交 Git。
> 修订依据：2026-12-11 评审意见（三层分离、坐标系兼容、transform 版本、并发语义、B-T1–B-T12、B-1 兼容验证）。
> 相关文档：`G1-02-reading-state-protocol-2026-12-10.md`、`G1-02-A-implementation-2026-12-10.md`。

## 0. 范围（首轮不做）

- 做：识别“正文变没变”“显示变换变没变”，据此选择安全降级。
- 不做：跨版本段落定位、段落指纹实施、笔记重锚迁移、阅读状态控制器拆分、G2-01、多端冲突解决系统。

## 1. 三个身份必须分开

| 层次 | 回答的问题 | B 首轮 | 本文定义 |
| --- | --- | --- | --- |
| 正文身份 `contentChecksum` | 服务端**交付给阅读器、未经前端显示变换**的正文是否变了 | 负责 | 服务端清洗后的正文指纹，**不是**书籍原始来源的永久身份 |
| 显示变换身份 `transformChecksum` | 同一正文是否经过不同文本转换（模式/引擎/词表版本） | 负责 | 转换配置与词表版本的指纹 |
| 位置身份 `paragraphAnchor` | 正文变化后，原位置还能否找到 | **不负责** | 当前正文中的位置提示，不是跨版本稳定身份 |

关系：

```
书籍原始内容 ──服务端清洗(ContentProcessor)──▶ 交付正文 ──前端显示变换──▶ 渲染文本
                    │                              │                        │
               contentChecksum                transformChecksum        像素/分页
                    └────────────── 位置(charOffset) 只在“交付正文坐标系”内有意义 ──────────────┘
```

推论：清洗规则改变导致输出改变时，`contentChecksum` 变——这是**正确**的，不应被说成“显示变化”；清洗规则改变但输出逐字节相同，则无需区分（评审意见 §2.4）。

## 2. 现状数据流（实测，file:line）

```
GET 章节正文
  └─ useReaderChapterContent.ts（content = 服务端交付正文）
       └─ splitParagraphs(content)  content/paragraphs.ts:6
            ├─ 渲染：ReaderScreen.tsx:479 splitBody = splitParagraphs(content).map(convert)
            │        convert 来自 content/scriptConvert.ts:120-130（createConverter）
            └─ 位置：ReaderScreen.tsx:551-557 paragraphStarts（**交付正文**偏移，段间 1 换行）
                  ReaderScreen.tsx:563-566 positionChecksum = FNV-1a(`${scriptMode}\n` + 段落原文.join('\n'))
保存
  └─ reader.ts:163-184 PUT /api/reading-progress
       { charOffset?, paragraphAnchor?, positionVersion: 1, positionChecksum? }
  └─ ReadersRoutes.kt:36-43（校验后直接 saveProgress，**无 updatedAt/版本比较**）
     ReadingModels.kt:84-99；ReadingDao.kt:14-40（charOffset=null → 只更滚动位置，不碰 position 列；非 null → 整组覆盖）
恢复
  └─ content/restorePosition.ts planRestore（A-lite：checksum 不等且 pN 可解析 → anchorIndex）
       ├─ 滚动：ReaderScreen.tsx scrollToLogicalPosition（paragraphAnchor 优先，charOffset 兜底）
       └─ 分页：usePaginationMeasurement.ts（charOffset<0 → 当前 starts[idx] 解析）
```

关键事实：

1. checksum 输入是**交付正文原文 + 模式字符串**，不含转换后正文（`ReaderScreen.tsx:558-562`）。
2. `paragraphStarts` 用交付正文长度累计，渲染用转换后文本（`479`）。
3. A-lite 的 `charOffset:-1` 只在内存，不落库；写库仍只写有效偏移或无 position。
4. 笔记重锚 `notes/reanchor.ts:56-102` 有 `exact/relocated/stale` 三态，可借鉴思路，不迁移、不改造。

## 3. 变化分类

| 变化 | 例子 | 归属 | 旧偏移可信 |
| --- | --- | --- | --- |
| 原始正文/清洗输出修订 | 书源更新、替换规则增删 | content | 否 |
| 显示变换 | 简繁切换、词表升级、引擎升级 | transform | 段号可信；坐标需看 §4 |
| 分段规则变化 | `splitParagraphs` 改判定 | 段落身份失效 | 否（`pN` 漂移） |
| 排版 | 字号/字体/分页/窗口 | layout | 是（不参与 checksum） |
| 章节身份 | 换书/换章/换源 | identity | 不可跨章复用 |
| 阅读模式 | 滚动↔分页 | mode（AUDIT-R1） | 偏移语义同，落点需夹取 |

## 4. 显示变换身份：必须有版本，且 1:1 不能假设

### 4.1 现状

- `scriptConvert.ts` 只有 `off/s2t/t2s` 三档，**没有引擎/词表版本常量**；词表来自 `dict/openccData.ts`，头部注明源自 `opencc-js@1.4.2`，自动生成、无版本字段。
- 因此当前 `transformChecksum` 若只取 `scriptMode`，词表更新会被误判成“正文没变、显示没变”。

### 4.2 实测（2026-12-11，本机，`npx tsx` 直接读生成表，非抽样估算）

**判据必须是 UTF-16 code unit**（`String.length` 的口径）。上一版按 code point 数数，漏掉了代理对：

| 项（UTF-16 `.length`） | 数值 |
| --- | --- |
| S2T 词组映射长度不等 | **3 条**：`坛𬴃(3)→罈騞(2)`、`𣗊溪(3)→樠谿(2)`、`𣲘溪(3)→潕谿(2)` |
| T2S 词组映射长度不等 | **1 条** |
| 单字映射 | `㓆`(1) → `𠗣`(2)：字表也不是 UTF-16 1:1 |
| 常规样本（19 字，含“里面/头发/软件/为什么”） | 原 19 → 繁 19 → 简 19，长度一致 |

结论：**普通 CJK 文本在 UTF-16 下等长，但含代理对（扩展 B 区等）的词/字会变长**；`charOffset` 不能假设“字符数相等”，必须按 UTF-16 偏移比较，且遇到“词表内长度变化项命中”时视为坐标不兼容。三处坐标现已一致：正文 `line.length`、段落起点 `starts[i] = Σ(len+1)`、DOM Range 偏移均为 UTF-16 code unit。

B 必须用 `transformChecksum` 把这类变化显式化，并在坐标系未知/命中变长项时降级。

### 4.3 transform 身份的建议组成

```
transform identity = transformEngineVersion + transformAlgorithmVersion + scriptMode + vocabularyRevision
```

- 引擎版本：包版本或代码内常量（当前缺失，需新增）。
- 算法版本：LegadoQ 自己的转换/分段/偏移映射规则版本；**与引擎版本分开**——库升级不一定改偏移语义，改自己的处理逻辑也不一定升库。
- 词表版本：字典文件内容哈希（构建时生成）或显式 revision。
- 失败处理：任一未知 → 视为 `transformUnknown`，按“坐标不兼容”降级（见 §6）。

## 5. 兼容策略

| 情形 | 现状 | B 目标 |
| --- | --- | --- |
| 无 checksum | 比例恢复 | 不变，不推断 |
| 旧 `positionChecksum`（混合身份，8 位 hex） | A-lite：不等→段首/比例 | 识别为 `legacy`，行为不变 |
| 新格式未知版本 | 不存在 | 安全降级，**不得**当 legacy 或有效值解析 |
| A-lite `charOffset:-1` | 只在内存 | 写入口守卫：禁止落库 |
| 旧客户端不传 position | 服务端不碰 position 列 | 不变；新字段同样不得被“补写” |
| `positionVersion` | 固定 1 | 新语义升 v2；读侧分支，写侧不混写 |

## 6. 恢复决策矩阵（补“坐标系兼容”列）

| 正文身份 | 变换身份 | 坐标兼容 | 恢复策略 |
| --- | --- | --- | --- |
| 相同 | 相同 | 是 | 精确恢复 charOffset |
| 相同 | 不同 | 是（当前词表实测等长） | 保留 charOffset，段内近似 |
| 相同 | 不同 | 否 / 未知 | 同段段首，禁用字符偏移 |
| 不同 | 任意 | 锚点可确认（段号 + 边界校验） | 按已验证锚点恢复 |
| 不同 | 任意 | 只有段号（A-lite） | 仅当段号在范围内时恢复段首；**不宣称段身份可信** |
| 不同 | 任意 | 锚点无效 | 比例位置 |
| 缺旧版本信息 | 未知 | 未知 | 维持 legacy 行为 |

> 区分：`p20` 存在 ≠ `p20` 仍是用户读的那一段。A-lite 用的是前者；B 首轮不得把它升级成后者。

## 7. 多端写入与并发（需单独验证，不是 coalesce 能解决的）

现状：

- `ReadingDao.kt:16-33`：`charOffset=null` → 只更新滚动位置，position 列一个不碰（保护“旧客户端/旧标签页不传逻辑位置”）。
- `charOffset!=null` → 整组覆盖 `char_offset/paragraph_anchor/position_version/position_checksum`。
- `ReadersRoutes.kt:36-43`：**没有** `updatedAt`、`positionVersion` 或条件更新比较——最后写入者胜。

因此：

| 场景 | coalesce 是否保护 |
| --- | --- |
| 旧客户端不传逻辑位置 | 是 |
| 新客户端传 null（整段省略） | 是 |
| 两端先后写非 null 的不同位置 | **否**（后写覆盖） |
| 离线补发旧位置 | **否** |
| 同设备请求乱序完成 | **否** |

B 首轮：不新增冲突解决系统；但必须验证新字段与旧字段原子更新（同一条 upsert），并确认离线补发路径是否可能覆盖更新位置（`B-T11` 记录现状，不假称有保护）。

## 8. B-1 / B-2 比较（倾向 B-1，选型暂缓）

| 比较项 | B-1 复用 `positionChecksum` | B-2 新增列 |
| --- | --- | --- |
| Schema 迁移 | 不需要 | 需要 + 回滚 |
| 旧数据 | 识别 legacy 格式 | 双读 |
| 查询 | 单字段 | 可独立查询 |
| 编码演进 | 需版本化编码 | 字段语义直观 |
| 回滚成本 | 低 | 高 |
| 当前适配 | 高 | 暂无充分理由 |

### B-1 编码草案与兼容性验证（待评审，不冻结）

概念格式（F3 决定）：`v2:sha256-128:<content-hash>:<transform-hash>`。`content-hash`/`transform-hash` 各取 SHA-256 前 128 位（32 个 hex），v2 是协议版本、不是数据库版本；legacy 8 位 hex 原样保留，不迁移历史数据。碰撞无法数学排除：需要“确认正文相等”时必须比正文，不能把 checksum 当证明。

必须满足（逐条可测）：

1. 旧值 `^[0-9a-f]{8}$` 原样识别为 legacy，不误解析。
2. 新格式带版本前缀；未知版本（如 `v3:`）安全降级，不当有效值。
3. 内容/转换两段可无歧义解析（固定段数、固定分隔符、空值规则）。
4. 哈希算法与输入规范写进协议（内容 = 交付正文段落 join；转换 = §4.3 三元组）。
5. 解析失败不抛异常，回落 legacy/比例路径。
6. 旧客户端写入/离线补发不能破坏新格式（服务端不理解语义，但必须原样保存）。
7. `charOffset:-1` 永不写库（写入口守卫 + 服务端校验 `charOffset >= 0`，见 `ReadersRoutes.kt:38`）。
8. 列类型：SQLite `position_checksum` 为 TEXT，无长度约束（`Migration.kt` 建列语句）；B-1 不依赖长度假设。
9. 旧客户端覆盖（F4，实测风险）：`PUT /api/books/:id/reading-progress` 只做 coalesce(null)，没有版本/时间比较（`ReadersRoutes.kt:36-43`）。旧客户端带着 legacy checksum 后写，会**直接覆盖** v2 值；B-1 本身无法阻止，只能靠 B-T13 钉住现状，并把“防降级”留给 G1-03（服务端版本号/乐观锁）。

## 9. 测试矩阵（B-T1–B-T12）

| 编号 | 场景 | 核心判据 |
| --- | --- | --- |
| B-T1 | 同一正文、同一转换 | 保留原逻辑位置（精确） |
| B-T2 | 同一正文、不同简繁模式 | 不误判为正文变化；段号保留 |
| B-T3 | 同一模式、不同词表版本 | 识别 transform 变化；坐标未知→段首 |
| B-T4 | 正文前部插入段落 | 不把相同段号当稳定身份；回比例或提示 |
| B-T5 | 原文与转换文本长度不同 | 不使用错误坐标系 charOffset（用构造表注入） |
| B-T6 | 清洗规则变、输出不变 | 不产生不必要降级 |
| B-T7 | 清洗规则变、输出变 | 正确识别交付正文变化 |
| B-T8 | 旧 checksum | 维持 legacy 行为 |
| B-T9 | 无 checksum | 维持比例恢复 |
| B-T10 | 旧客户端写 null | 不破坏新逻辑位置（兼容） |
| B-T11 | 两端非 null 乱序写 | 记录现状（后写覆盖），不假称有保护（并发） |
| B-T12 | 非法/未知版本 checksum | 安全降级，不误解析 |
| B-T13 | 旧客户端在 v2 之后写入 legacy | 记录现状：v2 被覆盖降级；断言不崩溃、能按 legacy 恢复，不假装有保护 |

B-T5 可用 `createConverter` 注入长度可变的小表实现，不依赖线上词表；B-T10/B-T11 分离为兼容性与并发一致性两类。

## 10. 实施边界（若获批）

- 调用点：`restorePosition.ts`（决策）、`ReaderScreen.tsx`（保存/恢复各一处）、`usePaginationMeasurement.ts`（解析一处）、`scriptConvert.ts`（版本常量/词表哈希）。
- 首轮不新增段落指纹、不改笔记、不加控制器。
- 回滚：读侧按 `positionVersion` 分支；写侧保留旧字段；不删旧列。

## 11. 开放问题（评审前需回答）

1. 段落指纹（后续跨版本定位用）：整段 vs 段首 N 字？前后文/原文片段/距离如何组合？（首轮不实施）
2. ~~词表版本如何落地~~ → **F2 结论**：构建期对确定性序列化（固定键排序/编码）算 SHA-256，脚本导出 `vocabularyRevision`；暂以常量兜底，自动化列为后续项。
3. 清洗规则是否暴露指纹：评审倾向“不必”，仅在诊断/缓存审计时再做。
4. 并发一致性是否另立“阅读进度可靠性”专项（版本比较/更新时间/冲突策略）？
5. ~~B-1 哈希长度~~ → **F3 结论**：新格式 SHA-256 截断 128 位；legacy 8 位 hex 只读兼容。

## 12. 验收标准（研究阶段）

- 三层身份、坐标系兼容、并发语义均有实测/源码证据，未知项标“待实测”。
- B-T1–B-T12 与矩阵一一对应。
- B-1 八条兼容性逐条有验证方式（单测或浏览器判据）。
- 不改产品代码、不改 schema、不提交 Git。

## 13. F1–F4 收口结论（2026-12-11，研究阶段，不改代码）

| 编号 | 问题 | 结论 | 证据/落点 |
| --- | --- | --- | --- |
| F1 | UTF-16 坐标一致性 | 三处同用 UTF-16 code unit；判等必须用 `.length`，不得用 code point | §4.2 实测 3+1 条变长；`starts`/Range 同坐标 |
| F2 | 词表指纹生成 | 构建期对映射表确定性序列化后算 SHA-256，导出 `vocabularyRevision`；人工 bump 仅兜底 | `product/tools/gen-script-dict.mjs` 可承载；产物仍提交 |
| F3 | 新格式算法 | `v2:sha256-128:<content-hash>:<transform-hash>`，各 32 hex；legacy 8 hex 原样 | §8 编码草案 |
| F4 | 旧客户端覆盖 v2 | 现状会覆盖（无版本比较）；B-1 不承诺防护，B-T13 钉现状，防护归 G1-03 | `ReadersRoutes.kt:36-43`、`ReadingDao.kt:14-40` |

**冻结前仍需**：B-1 编码格式的正式技术决策记录（含示例值、解析正则、legacy 判定、未知版本降级），以及 B-T13 的预期行为签字。**不授权实施**：不改代码、不改 schema、不提交。

## 14. 后续独立事项

- **G1-03 阅读进度可靠性与多端写入一致性**：非 null 覆盖、同设备乱序、离线补发、`updatedAt` 可信度、服务端版本号/乐观锁、同位置 vs 不同位置冲突、旧客户端兼容。不得用客户端 `updatedAt` 作唯一冲突依据。
- **阅读锚点专项**（后续）：整段指纹 + 前后文指纹 + 相对距离的候选评分与置信等级；不取“段首 N 字”当身份。
- 清洗规则指纹：暂不做（`contentChecksum` 已覆盖“输出变了”的情况）。
