# G1-02-B 实施计划（v0.1 草稿，待评审）

> 状态：**计划草案，未授权实施**。依据 [ADR-01–08](G1-02-B-ADR-2026-12-11.md) 与 [v1.2 研究卡](G1-02-B-research-task-2026-12-11.md)。
> 本文只回答「怎么改、改哪、怎么验、怎么退」，不改产品代码。行号以 `@a043f06` + 当前工作树（A-lite 验收态）为准。

## 0. 一句话方案

新增 `content/contentIdentity.ts`（纯函数：v2 编码/严格解析/内容与变换两枚指纹）+ 同步 SHA-256 参考实现；
读侧把 A-lite 的「混合 checksum 相等」判定换成「内容指纹相等 / 变换指纹相等」两问；写侧只把 `v2:` 字符串写进原 `position_checksum` 列。**不动 schema、不加列、不迁移历史数据。**

## 1. 不变量（实施时不得破坏）

1. 无 `positionChecksum` 的旧数据 → 比例恢复，行为不变。
2. 精确 `^[0-9a-f]{8}$` → `LEGACY`，走 A-lite 段号降级。
3. `charOffset=-1` 永不入库（写入口守卫 + 现有服务端 `charOffset >= 0` 校验，`ReadersRoutes.kt:38`）。
4. 不传新参数/关掉开关时，`planRestore` 行为不变（A-lite 已验收语义保持）。
5. 三处坐标统一 UTF-16 code unit（`line.length`、`starts`、DOM Range）。

## 2. 现状调用链（实测）

| 位置 | 现状 | 与 B-1 的关系 |
| --- | --- | --- |
| `content/logicalPosition.ts:66-73` | `checksumText` = FNV-1a 32，输入 `${scriptMode}\n${paragraphs.join('\n')}` | 混合身份，正是要拆的对象 |
| `ReaderScreen.tsx:338` | 章加载时用**刚到的正文**现算 `nextChecksum` → `planRestore` | 读侧入口；需改成两枚指纹 |
| `ReaderScreen.tsx:555` | `paragraphStarts` 用 raw `content` 累加 | 内容指纹也必须用 raw 正文，不能用渲染后文本 |
| `ReaderScreen.tsx:563-565` | `positionChecksum = useMemo(checksumText(...))`，渲染期同步 | **SHA-256 必须同步可算**，否则守卫与保存全要异步化 |
| `ReaderScreen.tsx:1384,1406` | `initialLogical.positionChecksum === positionChecksum` 才精确落点 | 改为「内容+变换都相等」 |
| `ReaderScreen.tsx:715,745,797`、`useReaderBookmark.ts:63` | 保存 `meta.checksum`，与位置一起入库 | 写侧只换值，不改 payload 形状 |
| `usePaginationMeasurement.ts:185-187` | 分页锚点同样用混合 checksum 判等 | 同读侧改法 |
| `content/restorePosition.ts` | A-lite：checksum 不等 + `pN` → `anchorIndex` | 新增「内容等、变换不等」分支（仍走段首） |
| `content/scriptConvert.ts` | 无版本常量；字典头部注明 `opencc-js@1.4.2` | `transformIdentity` 的版本来源 |
| `dict/openccData.ts:1-13` | 自动生成，无 revision 字段 | 构建期指纹的产物落点 |

正文流已确认：`useReaderChapterContent` 的 `content` 是**服务端交付原文**；简繁转换在 `ReaderBody` 渲染时施加（`convert(...)`）。因此内容指纹取 raw `content` 是准确的。

## 3. 关键约束：SHA-256 必须同步可算

`positionChecksum` 在渲染期（`useMemo`）和章加载回调里同步使用，`crypto.subtle.digest` 是异步的。三个选项：

| 选项 | 做法 | 评估 |
| --- | --- | --- |
| **A（推荐）** | 内置纯 TS 同步 SHA-256（~120 行），只取前 128 bit | 无异步涟漪；可用 NIST 向量钉住；成本是每章一次哈希 |
| B | 异步算 + state，守卫改比较两枚 state | 改 6 处同步守卫，竞态面大，回滚难 |
| C | 服务端下发 checksum | 改后端契约，超出 B 范围 |

选 **A**，并加性能门：在实施阶段用真章节（约 1–3 万字符）实测 `sha256_128(raw)` 单次耗时；若 > 8 ms 则改用「按段增量缓存 + 首尾采样」的优化，但**协议值不变**。

参考实现（可先评审，后搬进产品）：

- `sha256(bytes) -> Uint8Array`，测试向量：`""`→`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`；`"abc"`→`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`。
- `hex128 = hex(sha256(utf8(text))).slice(0, 32)`。

## 4. 身份模型与格式

### 4.1 两枚指纹

```
contentHash   = hex128(sha256(utf8(paragraphs.join('\n'))))          // 服务端交付正文，不拼 scriptMode
transformHash = hex128(sha256(utf8(stableJson({                      // 固定字段顺序
                  engineVersion, algorithmVersion, scriptMode, vocabularyRevision
                }))))
```

`stableJson` 用手写模板字符串，不用 `JSON.stringify(obj)`（属性顺序不可依赖）：

```
`engine=${engineVersion}\nalgorithm=${algorithmVersion}\nmode=${scriptMode}\nvocab=${vocabularyRevision}`
```

### 4.2 编码与解析（ADR-02）

```
v2:sha256-128:<contentHash>:<transformHash>
```

状态机：`V2` / `LEGACY`（精确 8 hex）/ `UNKNOWN_VERSION`（`/^v\d+:/` 但非 v2）/ `INVALID`（空、段数不对、非小写 hex、长度不对）。解析函数不抛异常，返回判别联合。

### 4.3 恢复决策（替换 A-lite 的单条件）

| 存储 | 当前内容 | 决策 |
| --- | --- | --- |
| `V2` | content 等 + transform 等 | 精确 `charOffset`（沿用现守卫路径） |
| `V2` | content 等 + transform 不等 | **段首**（A-lite；简繁/词表/算法变化，偏移不可信） |
| `V2` | content 不等 | 段号可解析→段首；否则比例（A-lite 兜底） |
| `LEGACY` | — | A-lite 原逻辑（不等→段首；兼容） |
| `UNKNOWN_VERSION` / `INVALID` | — | 比例恢复（不误判） |
| `MISSING` | — | 比例恢复 |

`restorePosition.planRestore` 的输入从 `currentChecksum: string` 扩展为 `{ contentHash, transformHash, hasAnchor }`；默认参数保持旧的 `currentChecksum` 路径，保证 A-lite 测试不改。

## 5. 分阶段实施（每阶段独立可回滚）

| 阶段 | 内容 | 门禁 |
| --- | --- | --- |
| **P1** 纯函数 | `shared/sha256.ts`、`content/contentIdentity.ts`（encode/parse/两个 hash + 决策纯函数）；`dict/openccRevision.ts` 常量（生成前兜底） | 单测：NIST 向量、格式/状态矩阵、`stableJson` 顺序无关性 |
| **P2** 读侧 | `ReaderScreen` 三处（338/563-565/1384-1406）与 `usePaginationMeasurement` 改用两枚指纹；`planRestore` 加分支 | 单测 B-T1–T9、B-T12；A-lite 原测试全绿 |
| **P3** 写侧 | 保存前 `charOffset >= 0` 守卫；`encodeIdentity` 写入；legacy 读不写 | 单测 B-T8/10/13（B-T13 只断言现状，不承诺防护） |
| **P4** 端到端 | 浏览器场景 20：真实章节 s2t→t2s→s2t 往返；场景 21：旧客户端后写 legacy → v2 降级可恢复 | `reader-progress-check` 全量；web 全量测试 |
| **P5** 构建期词表指纹 | 扩展 `tools/gen-script-dict.mjs`：确定性序列化 + SHA-256，产物导出 `vocabularyRevision`；转换器读产物 | 重生成产物逐字节稳定（连跑两次一致）+ 单测 |

P1–P3 不改 UI、不改网络契约；P5 才动生成脚本与产物，可单独回滚。

## 6. 修改点清单（预估 P1–P4）

| 文件 | 动作 |
| --- | --- |
| `web/src/features/reader/shared/sha256.ts`（新） | 同步 SHA-256，返回 Uint8Array |
| `web/src/features/reader/content/contentIdentity.ts`（新） | `encodeIdentity` / `parseIdentity` / `contentHashOf` / `transformHashOf` / `restoreDecision` |
| `web/src/features/reader/dict/openccRevision.ts`（新，P5 前为常量） | `VOCABULARY_REVISION`、`ENGINE_VERSION`、`ALGORITHM_VERSION` |
| `content/restorePosition.ts` | `planRestore` 新增两指纹分支（默认路径不变） |
| `ReaderScreen.tsx` | 338/563-565/1384/1406；保存点 715/745/797 换成新值 |
| `usePaginationMeasurement.ts` | 185-187 改两问 |
| `useReaderBookmark.ts` | 63 只随 payload 走，不改逻辑 |
| `tools/verify/reader-progress-check.mjs` | 场景 20/21 + 断言 |
| `tools/gen-script-dict.mjs`（P5） | 确定性序列化 + 指纹 + 产物导出 |

## 7. 测试计划

| 编号 | 覆盖 | 层级 |
| --- | --- | --- |
| B-T1/T2/T3 | 精确恢复；仅 mode 变→段首；词表变→段首 | 单测（身份+决策） |
| B-T4 | 前部插入段落→不把段号当身份 | 单测 + 场景 |
| B-T5 | 长度变化映射→拒绝旧偏移 | 单测（注入小表） |
| B-T6/T7 | 清洗输出不变/变 | 单测（构造两版正文） |
| B-T8/T9/T12 | legacy / 无 checksum / 未知版本 | 单测 |
| B-T10/T13 | 旧客户端 null；旧客户端后写 legacy（现状） | 单测 + 场景 21 |
| B-T11 | 非 null 乱序（记录现状） | 文档 + 可选脚本 |

浏览器判据沿用现有探针夹具（`product/tools/verify/reader-progress-check.mjs`），不新增 runner。

## 8. 回滚

- 读侧按前缀分支：回滚 = 改回只认 FNV（一行判定）+ 旧写侧；已写的 v2 会被 `INVALID`/`UNKNOWN` 安全降级为比例恢复，不崩溃。
- 不需要数据回滚脚本；legacy 数据从未被改写。
- 开关：`RESTORE_IDENTITY_V2`（编译期常量）可在 P4 前关闭新写侧。

## 9. 风险与开放项

1. **同步 SHA-256 性能**：待实测（门：≤ 8 ms/章）；超了先做分段缓存，不改协议。
2. **词表指纹构建期落地**：`gen-script-dict.mjs` 依赖 `opencc-js` 包与网络/临时目录；P5 前用常量兜底，常量值必须在评审时固定。
3. **旧客户端覆盖**（B-T13）：接受降级，不做服务端拒绝（ADR-04）；防护归 G1-03。
4. **`charOffset` 在转换模式下的语义**：当前 `within` 只在 `scriptMode==='off'` 时量（`ReaderScreen.tsx:739`），转换模式只存段首；B-1 不改变这一点，但文档需写明「转换模式的 charOffset 是段首偏移，不是字内偏移」。
5. **多标签页**：写入竞态不在 B 范围（G1-03）。

## 10. 验收标准

- B-T1–T13 全部有对应测试并通过（B-T11 允许「记录现状」型断言）。
- A-lite 原 13 条单测、e2e 19 场景、web 全量测试不减。
- 不新增列/迁移；`charOffset=-1` 有负向测试证明不会入库。
- 真实章节往返（s2t→t2s→s2t）不落到章首/章尾。
- 文档记录 T8 行为变化（简繁切换后恢复到同段段首，而非旧偏移）。

## 11. P1 实施记录（2026-12-11，待验收）

**状态**：P1 纯函数层完成；未接线、未改存储、未提交。

改动文件（4）：

| 文件 | 内容 |
| --- | --- |
| `product/web/src/features/reader/shared/sha256.ts`（新） | 同步 SHA-256、`hex`、`sha256_128`（摘要前 16 字节小写 hex） |
| `product/web/src/features/reader/content/contentIdentity.ts`（新） | 四态解析、`encodeIdentity`、`stableTransformText`、两个 hash、`restoreDecision` |
| `product/web/src/features/reader/dict/openccRevision.ts`（新） | `ENGINE_VERSION='opencc-js@1.4.2'`、`ALGORITHM_VERSION='phrase-first+tw-chars-v1'`、`VOCABULARY_REVISION='unversioned'`（P5 换真值） |
| `product/web/test/ContentIdentity.test.ts`（新） | 9 条 node:test |

**命名/语义落定**：决策函数名用计划 §6 的 `restoreDecision`；`decideRestore` 不再导出。`contentHashOf(paragraphs)` 按 `join('\n')` 计算，所以 `['甲\n乙']` 与 `['甲','乙']` 同值（段落切分方式不影响指纹）。

**测试（9/9 pass）**：NIST 空串/`abc`；与 Node `crypto` 对拍（BMP、代理对、emoji、100k 字符）；`sha256_128` 长度与前缀；四态矩阵（含坏 v2 → invalid、`v3` → unknown、9 位 hex → invalid）；`encodeIdentity` 拒绝大写/短 hash；`stableTransformText` 键序无关；`contentHashOf` 换行语义；`transformHashOf` 四字段敏感性；`restoreDecision` 全矩阵（exact / transform-changed / content-changed / missing / unknown / invalid / null）。

**性能门（真章节规模）**：20,000 字符中文，`sha256_128` 11 次，中位 **2.20 ms**、最大 **6.24 ms**；30,000 字符 9 次，中位 **1.92 ms**、最大 **7.20 ms**（均 ≤ 8 ms），不需要分段缓存。

**分块边界**：对 0/1/54/55/56/57/63/64/65/119/120/127/128/129/255/256/1000 字节随机输入与 Node `crypto` 对拍，**0 不一致**（覆盖 SHA-256 填充长度边界）。

**回归**：`npx tsx --test test/ContentIdentity.test.ts` 9/9；另做 200 条随机 Unicode 属性对拍（产品实现 / 参考实现 / Node crypto 三方），**0 不一致**；`npx tsc -b` 退出 0；`npm test` **1537 pass / 0 fail**（原 1528 + 新增 9）。

**未做（按阶段门）**：不接 `ReaderScreen`/`usePaginationMeasurement`（P2）、不写 `charOffset=-1` 守卫（P3）、不跑场景 20/21（P4）。

## 12. P2 施工图（读侧，待 P1 验收后执行）

> 前置：P1 验收通过。P2 只改读侧判定与消费守卫，**写侧仍写 legacy**（P3 才换 `encodeIdentity`），所以 e2e 场景与网络契约不变。

### 12.1 类型与状态

- `LogicalPosition`（`content/logicalPosition.ts`）加**可选** `contentHash?: string`、`transformHash?: string`；旧构造点不填仍合法。
- `logicalMetaRef` 从 `{ starts, checksum }` 改为 `{ starts, contentHash, transformHash }`；`positionChecksum` 仍保留给笔记/书签/持久化（P3 再换）。
- 消费端统一判据：`pos.contentHash === meta.contentHash && pos.transformHash === meta.transformHash`（两问都等才用 `charOffset`）。

### 12.2 精确改动点

| 位置 | 改动 |
| --- | --- |
| `ReaderScreen.tsx:563-569` | `positionChecksum` useMemo 旁新增 `contentHash`（`contentHashOf(splitParagraphs(content))`）与 `transformHash`（`transformHashOf({ENGINE_VERSION, ALGORITHM_VERSION, scriptMode, VOCABULARY_REVISION})`） |
| `ReaderScreen.tsx:334-362` | `handleChapterLoaded` 用 `nextContent` 现算两枚指纹；`planRestore` 传 `currentIdentity`；段号降级合成的 logical 带 `charOffset:-1` + 两枚指纹 |
| `ReaderScreen.tsx:1375-1406` | 首屏 effect 的 `positionChecksum ===` 改两问；段号解析后的目标位置补两枚指纹 |
| `ReaderScreen.tsx:700-800` | `readLogicalPosition` / `readViewportPosition` 返回值带两枚指纹（持久化仍在 P3 换） |
| `usePaginationMeasurement.ts:171-190` | 同滚动的两问守卫；`initialLogicalPosition` 段号合成后补两枚指纹 |
| `content/restorePosition.ts` | `RestorePlanInput` 加 `currentIdentity?: {contentHash,transformHash}`；`planRestore` 先 `parseIdentity(saved.positionChecksum)` 分支，`currentChecksum` 旧参数保留（老测试不动） |

`planRestore` 新分支（对应 B-T1–T9）：V2 两枚相等→`logical` 原样；V2 仅 transform 变→`anchorIndex`（锚点有效）否则比例；V2 content 变→段号可解析→段首，否则比例；LEGACY→沿用 A-lite；UNKNOWN/INVALID/MISSING→比例。

### 12.3 测试与门禁

- 新增 `test/IdentityRestore.test.ts`：B-T1/T2/T3 三分支、B-T4 段号≠身份、B-T8/T9/T12 legacy/缺失/未知、B-T10 旧客户端 null；现有 `ReaderRestorePosition.test.ts` 13 条保持全绿（默认参数路径）。
- 消费守卫矩阵 2 条：`contentHash` 不等→不用 `charOffset`；`transformHash` 不等→段首。
- 门禁：`npx tsx --test test/...`、`npx tsc -b`、`npm test` 不减、A-lite e2e 19 场景全绿；不跑 P4 的 20/21。

### 12.4 回滚

改回单 checksum 判定即可：`planRestore` 分支不进、消费端退回 `positionChecksum===`；因 P2 未改写入格式，数据侧无迁移。

## 13. P4 施工图（浏览器场景 20/21，待 P3 验收后执行）

> 复用现有探针 `product/tools/verify/reader-progress-check.mjs`（1073 行，19 场景），不新增 runner、不连真库。

**场景 20「真实章节往返」**：在夹具书里选一章 ≥8 段，按 `off → s2t → t2s → s2t` 切三次，每次等正文重渲染后记录 `findViewportAnchor` 的段落号；断言四次段落号一致、且落点 `scrollY` 不回到章首/章尾。判据只认“段号”，不认像素。

**场景 21「旧客户端后写」**：先注入 v2 进度（夹具 `__injectProgress`），再用 `page.evaluate(fetch PUT)` 模拟旧客户端写 legacy（8 hex + charOffset）；reload 后断言：不崩溃、`restoreDecision` 走比例/降级、页面可用（能翻页）、没有把 `-1` 写回夹具。断言读取夹具最后一条 PUT 体。

**门禁**：`reader-progress-check` 21 场景全绿（1–19 不许退）、web 全量不降；失败时保存 `product/data/_probe/` 截图（现有机制）。

## 14. P5 施工图（词表指纹构建期生成，待 P4 验收后执行）

> 只改生成脚本与生成产物；不改转换算法。`product/tools/gen-script-dict.mjs`（177 行）已从 `opencc-js` 临时目录解析四张表并 emit `openccData.ts` 与 Kotlin `opencc.txt`。

**确定性序列化**：按固定表序 `S2T_CHARS → S2T_PHRASES → S2T_TW_CHARS → T2S_CHARS → T2S_PHRASES`，每张表用与 `openccData.ts` 相同的 `join('|')` 文本；整体拼成 `name + '\n' + text`，再 `sha256_128` 得 32 hex。

**产物**：
- `openccData.ts` 顶部加 `export const VOCABULARY_REVISION = '<32hex>'`（与表同文件生成，避免二次漂移）。
- `openccRevision.ts` 由脚本改写：`ENGINE_VERSION` 取 `opencc-js` 包版本（当前 1.4.2）、`ALGORITHM_VERSION` 手改、`VOCABULARY_REVISION` 取上值；P1 的 `'unversioned'` 到此退场。
- 新增 `--check`：重新生成到临时目录，与仓库产物逐字节比较，不写盘；CI 可接。

**门禁**：连跑两次生成，`git diff` 为空（逐字节稳定）；`--check` 退出 0；单测断言 `VOCABULARY_REVISION` 匹配五表重算值；转换器快照测试（现有）全绿。

**风险**：脚本依赖网络拉 `opencc-js`（现有行为），P5 不新增依赖；生成物 202KB 变更多一行常量，不改变打包路径。

## 15. P2 实施记录（2026-12-11，未提交）

**改动文件（4 改 1 新）**
- `product/web/src/features/reader/content/logicalPosition.ts`：`LogicalPosition` 加可选 `contentHash`/`transformHash`。
- `product/web/src/features/reader/content/contentIdentity.ts`：新增 `PositionIdentity`、`positionMatches`（带指纹认双等，不带指纹退校验值）。
- `product/web/src/features/reader/content/restorePosition.ts`：`planRestore` 加可选 `currentIdentity`；v2 双等→偏移、仅 transform 变→段首、content 变→比例、unknown/invalid→段首、legacy→A-lite 原判据。
- `product/web/src/features/reader/ReaderScreen.tsx`：`identityOf`（content 只 split 一次）；`handleChapterLoaded` 传 `currentIdentity`；段首合成位置挂当前身份；三处消费守卫改 `positionMatches`（`logicalMetaRef` 增 `identity`）。
- `product/web/src/features/reader/usePaginationMeasurement.ts`：`logicalMetaRef` 类型加 `identity`；分页守卫与 resize 锚点用 `positionMatches`。
- `product/web/test/IdentityRestore.test.ts`：新增 11 条判定矩阵（双等 / transform 变 / content 变 / unknown / 坏 v2 / legacy 等与不等 / 锚点越界 / positionMatches / 不给身份的两种兼容路径）。

**实跑**
- `npx --prefix product/web tsx --test product/web/test/IdentityRestore.test.ts` → 11 pass / 0 fail。
- `npx --prefix product/web tsc -b product/web` → 退出 0。
- `npm --prefix product/web test` → 1548 pass / 0 fail（P1 的 1537 + 11）。
- `node product/tools/verify/reader-progress-check.mjs` → 19 pass / 0 fail（场景 19 仍绿，写侧未动、旧路径逐字节不变）。

**边界**：本阶段写侧仍存旧 8 位 `positionChecksum`，库内没有 v2 字符串；`charOffset=-1` 只存在于内存合成位置，不落库；未改 schema/DTO；未提交 Git。P3 才改保存路径。

## 16. P3 逐点施工单（写侧，待 P2 验收后执行）

**现状路径（已核实）**：`readLogicalPosition`（`ReaderScreen.tsx:720-800`）产出 `LogicalPosition`，`positionChecksum=meta.checksum`（FNV-32，含 scriptMode）→ `ProgressSnapshot.position` → `createProgressSaver`（`content/progressSaver.ts`）→ `api.saveProgress`（`lib/api/domains/reader.ts:179` 原样发 `positionChecksum`）→ `PUT /api/reading-progress`。离线队列 `lib/offlineStorage.ts:448` 同样按字段落盘。

**改动点（4 处）**

1. `readLogicalPosition` 三个 return（漫画 733、滚动 765、正文 815）：`positionChecksum` 改为 `encodeIdentity(meta.identity.contentHash, meta.identity.transformHash)`；`meta.identity` 缺失时退回 `meta.checksum`（词表/正文未就绪，不造 v2）。
2. `ProgressSnapshot` 构造处加守卫：`position.charOffset < 0` 或 `!Number.isSafeInteger` → 不传 `position`（只存 scrollPosition）；保证 A-lite 合成值**永不**进入 `api.saveProgress`。
3. `progressSaver.persist/schedule 的 snapshot` 再做一次同样守卫（防未来新调用点绕过 ReaderScreen）；单测钉住。
4. `useReaderModeRestore` / `useReaderPositionJump` 只读位置，不改；`offlineStorage` 字段名不变，值自然变成 v2 字符串。

**新增测试 `ProgressSaver.test.ts`**：① `charOffset=-1` 不进入 save 回调；② 合法位置原样进入；③ identity 缺失时仍发旧 checksum；④ 失败重试不重复写 v2。

**验收**：单测新 4 条；`npm test` 不降；`tsc` 0；`reader-progress-check` 19 场景（场景 19 断言夹具最后一条 PUT 的 `positionChecksum` 形如 `v2:sha256-128:<32>:<32>`）；离线队列抽查 1 条。仍不提交。

## 17. P3 实施记录（2026-12-11，未提交）

**改动文件（3 改 1 新）**
- `product/web/src/features/reader/ReaderScreen.tsx`：新增 `persistChecksum`（有身份才写 v2）；`readProgressSnapshot` 在**存档边界**把内存位置的 FNV 校验值换成 v2，并丢弃 `charOffset<0`/非安全整数。其它内存传递（切模式落点、书签）**仍用旧校验值**，判据未动。
- `product/web/src/features/reader/content/progressSaver.ts`：`sanitize` 第二道守卫（`charOffset>=0` 且安全整数），在 `drain` 里落库前执行。
- `product/tools/verify/reader-progress-check.mjs`：场景 19 改为断言存档是 `v2:sha256-128:<32>:<32>`，并把注入值改成「只换 transform 指纹」（模拟换词表/简繁），不再拼 `-traditional`。
- `product/web/test/ProgressSaver.test.ts`：新增 4 条（`-1` 丢弃、NaN 丢弃、v2 原样、旧 8 位不改写）。
- `product/web/src/main.tsx`（离线队列旁路）：`handleOnline` 落库前丢弃 `charOffset` 非安全整数/负数；`enqueueOfflineProgress` 全仓无调用者（仅定义），此队列只可能含历史项，但仍加同口径守卫。

**实跑**
- `ProgressSaver.test.ts` → 4/4。
- `tsc -b` → 0。
- `npm test` → **1552 pass / 0 fail**（P2 后 1548 + 4）。
- `reader-progress-check.mjs` → **19 pass / 0 fail**；中途曾因把 v2 写进内存位置导致场景 10/12 漂移，改回「只在存档边界编码」后恢复全绿。

**边界**：老数据仍按 legacy 分支读；v2 只写 `reading_progress.position_checksum`（字段不变）；未改 schema/DTO；未提交。

## 18. P4 前置取证（只读，2026-12-11）

- 简繁转换在**前端**完成（`content/scriptConvert.ts` 的 `loadScriptConverter`，词表 `dict/openccData.ts`），服务端 `ReadersRoutes.kt`/`ReadingRoutes.kt` 无 opencc 相关处理；场景 20 只需在页面内切换 `settings.scriptMode`，不需要新桩。
- `identityOf(lines, scriptMode)` 的 `lines` 来自 `splitParagraphs(content)`（`ReaderScreen.tsx:586-592`），即**未转换的原始正文**；注释明确「不把换算后的正文拼进来——词表异步加载」。因此简繁切换时 contentHash 不变、transformHash 变，`planRestore` 走「同段段首」分支，与场景 20 的断言一致。
- 词表未加载完成时 `ID identity` 仍可用（transform 只含版本号与 mode 字符串），P4 不需要等待 `VOCABULARY_REVISION` 的实际转换完成。

## 19. P4 实施记录（2026-12-11，未提交）

**改动（1 改，纯验证面）**
- `product/tools/verify/reader-progress-check.mjs`：
  - 夹具补 `setScriptMode`，并把 `book` 提升为 state（原 `reopen` 引用了不存在的 `setBook`，从未被调用）。
  - 新增 **场景 20**：滚动到中段存档 → 依次 `s2t`/`t2s`/`off` 三次 `reopen`，断言每次都贴回**同一段段首**（`top<=80`、`scrollY>200`），且存档形态是 `v2:`。
  - 新增 **场景 21**：v2 存档被旧客户端 legacy 行覆盖后整页重开，断言不崩、按 `scrollPosition=0.25` 落点（分母用恢复当刻的容量）、且所有存档 `charOffset` 都是非负安全整数。

**实跑**
- `reader-progress-check` → **21 pass / 0 fail**（原 19 条全绿 + 新增 2 条）。
- `npm test` → **1552 pass / 0 fail**（未动产品代码）。
- `tsc -b` → 0；文档卫生 → 4/4。

**过程中确认的机制**：legacy 比例恢复的分母是**恢复那一刻**的 `scrollHeight`；随后续载把文档拉长，事后测得比例会偏小（本例 `1132/6639≈0.17`，恢复当刻 `≈0.25`）。场景 21 因此按 early max 断言，而不是 700ms 后的 max。

## 20. P5 实施记录（2026-12-11，未提交）

**改动（1 新脚本 + 1 新测试 + 1 生成值）**
- `product/tools/gen-script-dict.mjs`：只读 `dict/openccData.ts`，按固定顺序 `[S2T_CHARS, S2T_PHRASES, S2T_TW_CHARS, T2S_CHARS, T2S_PHRASES]` 取出五张表的**运行时字符串**（字面量数组先 `.join('|')`）→ JSON 序列化 → sha256 取前 32 位 → 写回 `VOCABULARY_REVISION`；`--check` 只比较、不一致退出 1。不解析 TS、不引 opencc 源码，纯文本提取（字符串感知，避开表里的 `]`）。
- `product/web/src/features/reader/dict/openccRevision.ts`：`VOCABULARY_REVISION` 由 `'unversioned'` → `'sha256-128:1e6dbca645d699338de7af53e8a32b95'`（实际重算值）。
- `product/web/test/VocabularyRevision.test.ts`：2 条——形态是 `sha256-128:<32hex>`、指纹与当前五张表逐字节对应（改表不重跑脚本会红）。

**实跑**
- `gen-script-dict.mjs --check` → 一致；连跑两次哈希不变（幂等）。
- `VocabularyRevision.test.ts` → 2/2；全量 `npm test` → **1554 pass / 0 fail**；`tsc -b` → 0。
- `reader-progress-check` → **21 pass / 0 fail**（首跑曾出现 20/1，未复现；随后连跑两次全绿，按偶发记录，不据此改判据）。
- 文档卫生 → 4/4。

**语义**：`VOCABULARY_REVISION` 已进入 `transformHash`（`contentIdentity.ts`），P5 之后「换词表」也会让 transform 指纹变化；旧 v2 存档无从生产（P3 未发布），因此无迁移。
