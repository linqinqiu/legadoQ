# legadoQ 生态兼容性专项审计（ECOSYSTEM_COMPATIBILITY_AUDIT）

> 审计日期：2026-11-14 ｜ legadoQ `main` @ `4291d30` + 当前未提交 WIP
> 性质：**只读**。未修改源码、配置、数据，未提交。
> 目的：回答四个问题，先建矩阵，不写整改代码。
>
> **2026-12-22 基准角色澄清（不改上文快照）**：唯一官方语义基线为 `LegadoTeam/legado` @ `330e606`；`CCSSNE/legado` @ `da17bb2`（Room v75）仅作历史兼容档案，`HapeLee/legado-with-MD3` @ `97893ac` 仅作独立扩展档案，均不计入官方兼容。§2 Q3 的「MD3 多出的 8 节」属扩展档案。
>
> **2026-12-22 当前修正**：`bookmark.json` 已有限映射到 `book_note`（按 `bookName + bookAuthor` 唯一匹配书架、用 `bookText` 在正文缓存重锚、核验不了标 `stale`、原包继续留档，边界见 `BACKUP_MATRIX.md`）。下文 Q3/Q4 中「书签只留档 / 没有导入路径」是 2026-11-14 历史结论，其余扩展书签样本仍只留档。

## 1. 审计基线

| 对象 | 版本 | 说明 |
| --- | --- | --- |
| legadoQ | `4291d30`（2026-11-13）+ WIP | 本仓 |
| LegadoTeam/legado | `330e606`（2026-11-01） | 原版 `gedoor/legado` 于 2026-05 下架（仓库只剩公告），这是仍在维护的延续仓，作为**语义基准** |
| HapeLee/legado-with-MD3 | `97893ac`（2026-11-14） | 用于确认字段与备份条目差异 |
| 真实书源语料 | `liufuyou/read` @ `b148fe2` | `yck-novel.json` 267 条 + `yiove-novel.json` 714 条，合计 **981 条** |
| 备份样本 | **无** | 本轮没有拿到真实备份 zip，字段级结论标 `NEEDS_SAMPLE` |

对照仓与语料克隆在 `docs/.scratch/compat-audit/`（gitignored），不入库。

## 2. 四个问题的答案

### Q1：当前究竟兼容多少 Legado 书源规则？

**实现面覆盖较好。** 高频写法基本都有执行点：`@` 属性（899 源）、`##` 替换（847）、`:` 正则列表（631）、`&&` 并集（439）、`{{}}` 表达式（309）、`@js:`/`<js>`（292/211）、`||`（285）、JSONPath（173）、XPath（63）。`&&`、`%%`、索引段、`@put` 多键这些容易漏的语义也已实现并有判据。

详见 [COMPATIBILITY_MATRIX.md](COMPATIBILITY_MATRIX.md)。

### Q2：哪些规则只实现了表面语法、实际执行有差异？

分两类，不能混：

**确定的零实现（脚本会直接失败）**：`java.t2s`/`s2t`（6+2 源）、`java.webView`（13 源）、`java.refreshTocUrl`/`refreshBookUrl`（9+2 源）、`concurrentRate`（14 源）、`ruleToc.preUpdateJs`（9 源），去重后 34 源（3.5%）。

**已实现但语义待逐条对照**：`@` 属性全集、`{{}}` 内 JS 数字语义、`##` 与 `@js:` 的先后、`&&` 的结果顺序、`:` 正则的空捕获、`-` 与 `[index]` 的叠加。这六项不能因为「有代码」就算兼容，需要构造同一输入与上游对比输出。

### Q3：当前能读哪些 Legado / MD3 备份格式？

**六个核心节能原生入库**：`bookSource.json`、`replaceRule.json`、`bookGroup.json`、`bookshelf.json`、`rssSources.json`、`cookies.json`。

**3 节可手动套用**：`txtTocRule.json`、`readConfig.json`、`httpTTS.json`。

**20+ 节只能留档**（书签、高亮、阅读记录、搜索历史、RSS 收藏、书源订阅、笔记等），MD3 多出的 8 节也在这一类。

**没有导出**：只能从 Legado 迁入，不能从 legadoQ 迁出。

详见 [BACKUP_MATRIX.md](BACKUP_MATRIX.md)。

### Q4：哪些数据导入后会丢失、转换错误或无法恢复？

按严重度排序：

1. **书架分组恢复大概率整体失效**：上游 `Book.group`，legadoQ 读 `groupId`；现有测试用的也是 `groupId`，所以没发现（`NEEDS_SAMPLE` 最终确认）。
2. **章内阅读位置丢失**：`durChapterPos` 不读，`scroll_position` 固定写 0。
3. **书签/高亮/阅读记录/搜索历史无法使用**：文件留档，但没有表或没有导入路径。
4. **书架元数据大面积丢失**：分类、简介、自定义封面、最新章、字数、音频类型、书级变量、单书阅读样式。
5. **替换规则 `scopeSource` 丢失**；书源 `customOrder` 丢失；分组封面/排序/行为设置丢失。
6. **带 `#` 注解的同域书源会被合并**。

## 3. 真正的短板（按「影响 × 成本」排序）

| 优先级 | 短板 | 为什么排这里 |
| --- | --- | --- |
| 1 | 书架 `group` 字段名 | 一个字段名，影响「分组是否恢复」；修起来最小，验证最直接 |
| 2 | `durChapterPos` → 章内位置 | 决定「换过来能不能接着读」；表已有 `char_offset`，只差映射 |
| 3 | 书签/历史/高亮没有表 | 决定「换软件不丢数据」是否成立；是数据模型缺口，不是导入器缺口 |
| 4 | 五个零实现 Java/字段能力 | 约 4% 的源直接受影响，且集中在用户会来反馈的那批 |
| 5 | 备份导出缺失 | 兼容单向，用户没有退路 |
| 6 | 语义对照（`@`/`{{}}`/`##` 等） | 影响面可能很大，但需要真实执行对照才能定性 |

## 4. 对路线图的影响

- **兼容性升为 P0 主线**：书源规则 + 备份格式，优先级高于阅读器体验与 AI。
- **AI 降为 P2**：只保留 P0-4 写闸；P1-7（34 处 DAO 直连）留在第四阶段；不新增 Agent 能力。
- **备份兼容必须先修原子性**：否则新 adapter 会继承 `BackupImporter.commit()` 的六步独立事务缺陷（见 `PHASE2_PREFLIGHT_REPORT.md` §3.1）。
- **兼容性实验室的瓶颈是样本**：现有 golden corpus 只有 15 文件 / 6 目录，且是构造样例；本轮 981 条真实语料只能做静态统计，不能证明跑通。

## 5. 建议的下一步（仍不改代码）

1. 用一份真实备份 zip 验证 `group` 字段与 `durChapterPos` 两项结论（`NEEDS_SAMPLE`）。
2. 把 981 条语料里「只用了已实现语法」的源筛出来，做一轮真实执行对照，得到**跑通率**而不是实现率。
3. 为六项「语义待验证」各写一条上游/本仓同输入对照用例，先看差异再谈修。
4. 兼容层设计（`BackupDocument` 中间模型 + adapter）等前两项有数据后再定，避免为未知差异过度设计。

## 6. 本轮限制

- 没有真实备份样本，没有执行任何书源，没有联网抓取站点。
- 语料偏向公开合集，失效源与私域源覆盖不足。
- 未覆盖登录流程、WebView 形态、RSS 规则、TXT 分章规则的兼容性。
- 上游原版仓库已下架，语义基准取 `LegadoTeam/legado`；若该仓与 2026-04 的原版有分歧，本审计无法分辨。

---

## 7. 勘误（2026-12-06 追加，不回改上文）

本文是 2026-11-14 的快照，下面两条在写作后被推翻，按本仓「快照不回改、勘误追加」的纪律记在这里：

1. **§1「备份样本：无」已过期。** 2026-11-27 23:28 已用一份 7,160,414 字节的真实备份跑完隔离验收，
   **81 项通过**（三空库、六域往返、含留档迁移、12 项留档逐字节哈希、原包 SHA-256 不变）；脚本
   `product/tools/verify/backup-real-sample-check.mjs`，结果 `product/tools/verify/out/backup-real-sample/result.json`，
   记录见 `product/docs/restructure/facts.md` §24 与 `docs/STATUS.md:142`。§5 第 1 项因此已完成。
2. **§1 基线表的 schema 口径不完整。** 本文只记 commit 不记 Room 版本。实测三档为：`CCSSNE/legado @ da17bb2`
   = **v75 / 21 表**，`LegadoTeam/legado @ 330e606` = **v113 / 26 表**，`HapeLee/legado-with-MD3 @ 97893ac`
   = **v135 / 65 表**。逐表逐列对照见 `UPSTREAM_SCHEMA_MAP.md`；据此，把 `da17bb2` 当兼容基线会把基线
   回退 38 个版本、少 5 张核心表（`highlights`/`highlightRules`/`book_memos`/`auto_task_rules`/`book_source_check_states`）。
3. **§5 第 1 项已完成，第 2 项仍未做**（981 条语料的真实执行跑通率），第 3、4 项状态不变。
4. **8 个社区仓里有 4 个在本仓任何文档中零提及**（2026-12-06 全仓 grep 实测）：`CCSSNE/legado`、
   `huajideshutiao/legado`、`hadc188/reader`、`Aminark/legado-ios`；`lukelzlz/legado-server` 只在
   `docs/archive/CHANGELOG-0.8.6及以前.md:741` 出现过，且那里记的是「本仓代码最初 clone 自 `lukelzlz/legado`」——
   即它是**祖先仓**而非第三方竞品，其后续演进应作为「同源代码对照」，不是竞品情报。
   8 仓在 2026-12-06 全部 HTTP 200，最后提交时间从 2026-08-01（`Luoyacheng/legado-E`）到 2026-12-06（`hadc188/reader`）不等。
