# Legado 生态研究总档案 V1.1（2026-12-09，2026-12-10 增补 §1.1）

> **定位**：LegadoQ（本仓）做外部技术取舍时的**证据库**，不是产品规格。
> 产品规格的权威源仍是 [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md)、[`docs/STATUS.md`](../../STATUS.md) 与 `product/docs/`。
> 本目录只回答三个问题：**谁是什么（T1 考古）→ 谁强在哪（T2 横向）→ 我们采不采、怎么验（T3 转化）**。

## 0. 口径（引用任何一行前先看这里）

| 维度 | 取值 | 含义 |
| --- | --- | --- |
| 证据等级 `grade` | `E1` | 源码 / GitHub API / 本地实测 |
| | `E2` | 官方文档、发行说明 |
| | `E3` | 项目自述（README、宣传页） |
| | `E4` | 二手转述（报告、博客、AI 总结） |
| | `E5` | 待验证（只在清单里出现） |
| 功能成熟度 `maturity` | `M1` / `M2` / `M3` / `M4` | 正式实现 / 实验实现 / 仅有设计 / 已废弃 |
| 本仓适用性 `fit` | `A1` / `A2` / `A3` / `A4` | 直接借鉴 / 重新实现 / 暂不采用 / 不适用 |
| 时效 | `as_of` | 每条外部数据必须带采集日期；**超过 30 天视为过期**，引用前重取 |

**不采信清单**：README 的功能列表当实现证据；第三方报告里的数字；没有对应 commit 的"已支持"；star/issue 数当活跃度结论。

## 1. R01–R08 覆盖状态（用户方案的分层，现状如实标注）

| 编号 | 报告 | 状态 | 当前承载文件 | 缺口 |
| --- | --- | --- | --- | --- |
| R01 | 原版 Legado 档案 | 🟢 有（2026-12-09） | [`研究-R01-原版档案与源码地图-2026-12-09.md`](研究-R01-原版档案与源码地图-2026-12-09.md)、[`repositories.csv`](repositories.csv) | 2024–2025 零 tag 原因、2026-07 前 release 已删（见该文 §7） |
| R02 | 全生态项目数据库 | 🟢 有（2026-12-09） | [`projects.csv`](projects.csv)（48 行）、[`追踪-2026-12-09-生态扩充与血缘核验.md`](追踪-2026-12-09-生态扩充与血缘核验.md) | ReadCat 主仓未定位；包名/签名兼容需 APK；同构服务端 `lukelzlz/legado-server` 与其 Rust 重写已入库（[研究-生态最新动态](../研究-生态最新动态与同构服务端对照-2026-12-09.md)） |
| R03 | 分支血缘与演进 | 🟢 有（2026-12-09） | [`lineage.csv`](lineage.csv)（15 条边） | `Mupceet ← MD3` 已用文件树比对升 E1；hbxs0571 鸿蒙移植的两条来源边为 E2/E1 |
| R04 | 功能差异研究 | 🟢 有（2026-12-09） | [`features.csv`](features.csv)（39 项 × 4 仓）、[`研究-R04-分支功能矩阵-2026-12-09.md`](研究-R04-分支功能矩阵-2026-12-09.md) | 四仓未编译（M1≠可构建）；6 条不确定项见该文 §5；能力边界与 LegadoQ 对照见 [R04B](研究-R04B-三项能力对照与判据-2026-12-09.md) |
| R05 | 技术架构研究 | 🟢 有（2026-12-09） | [`technologies.csv`](technologies.csv)（14 仓 × 13 列）、[`研究-R05-技术栈与许可证矩阵-2026-12-09.md`](研究-R05-技术栈与许可证矩阵-2026-12-09.md) | 三个鸿蒙移植的存储层未核（引擎已定位：QuickJS） |
| R06 | 阅读器专项 | 🟢 已有 | [`研究-上游阅读器交互实现-2026-12-08.md`](../研究-上游阅读器交互实现-2026-12-08.md) | 只覆盖上游 `330e606` 的 `read/` |
| R07 | 书源兼容专项 | 🟢 已有 | `docs/engineering/audit/COMPATIBILITY_MATRIX.md`、[`研究-书源字段全量对账-2026-12-08.md`](../研究-书源字段全量对账-2026-12-08.md) | 矩阵是 2026-11-14 快照，3 条 ✅/❌ 已过期 |
| R08 | LegadoQ 转化 | 🟡 有台账（2026-12-09） | [`compatibility.csv`](compatibility.csv)（45 条模块级）、[`研究-R08A-备份兼容台账-2026-12-09.md`](研究-R08A-备份兼容台账-2026-12-09.md)、`docs/engineering/audit/ECOSYSTEM_COMPATIBILITY_AUDIT.md` | 备份模块级台账已建（样本：`product/data/backup_kept` 10 个真实上游模块件）；字段级仍看 `product/docs/compatibility.md` §6；书源/书架/Cookie/RSS 五个核心模块样本未单列（E5）；转化结论仍散落在 13 份文件 |

## 1.1 R1 深度层（2026-12-10 起）

横向盘点（R01–R08）之后，**机制层**研究单独成轨：[`00-master/README.md`](00-master/README.md)。
那一层管口径（`E1–E5` × `F/I/H/R` 双轴）、基线绑定、七份专项契约与看板；**外部事实仍只落本目录与七张 CSV**，不搬进那一层。

| 关注 | 去哪 |
| --- | --- |
| 专项怎么排、依赖谁 | [`00-master/roadmap.md`](00-master/roadmap.md) |
| 某问题已被哪份报告回答过 | [`00-master/evidence-index.md`](00-master/evidence-index.md) |
| 口径为什么这么定 | [`00-master/decisions.md`](00-master/decisions.md) |
| 七份之间有没有互相打架 | [`00-master/cross-audit-2026-12-11.md`](00-master/cross-audit-2026-12-11.md) |
| 现在停在哪 | [`00-master/progress.md`](00-master/progress.md) |

### 1.1.1 R1 事实地图（2026-12-10 落盘，索引补登）

| 层 | 文件 |
| --- | --- |
| 官方架构 | [`01-architecture/研究-R1-01-官方架构事实地图-2026-12-10.md`](01-architecture/研究-R1-01-官方架构事实地图-2026-12-10.md) |
| 阅读器 | [`02-reader/研究-R1-02-阅读器事实地图-2026-12-10.md`](02-reader/研究-R1-02-阅读器事实地图-2026-12-10.md) |
| 规则引擎 | [`03-rules/研究-R1-03-规则引擎事实地图-2026-12-10.md`](03-rules/研究-R1-03-规则引擎事实地图-2026-12-10.md) |
| 网络层 | [`04-network/研究-R1-04-网络层事实地图-2026-12-10.md`](04-network/研究-R1-04-网络层事实地图-2026-12-10.md) |
| 数据与缓存 | [`05-data/研究-R1-05-数据与缓存事实地图-2026-12-10.md`](05-data/研究-R1-05-数据与缓存事实地图-2026-12-10.md) |
| 机制对照 | [`06-ecosystem/研究-R1-06-机制对照-2026-12-10.md`](06-ecosystem/研究-R1-06-机制对照-2026-12-10.md) |
| 重构清单 | [`07-legadoq/研究-R1-07-双向映射与重构清单-2026-12-10.md`](07-legadoq/研究-R1-07-双向映射与重构清单-2026-12-10.md) |
| 位置优先级实测 | [`07-legadoq/附-位置优先级实测-2026-12-11.md`](07-legadoq/附-位置优先级实测-2026-12-11.md) |
| R14 段落指纹研究卡 | [`design/g1-reading-state/附-R14-段落指纹研究卡-2026-12-11.md`](../../design/g1-reading-state/附-R14-段落指纹研究卡-2026-12-11.md) |

| 段落指纹 v2 schema 评审 | [`07-legadoq/附-段落指纹-v2-schema评审-2026-12-11.md`](07-legadoq/附-段落指纹-v2-schema评审-2026-12-11.md) |
| R03 切 on 判据 | [`07-legadoq/附-R03-切on判据-2026-12-11.md`](07-legadoq/附-R03-切on判据-2026-12-11.md) |
> 这七份是 R1 轨的**逐层源码事实地图 + 重构清单**，按 `E1`（源码/实测）取数；本表只补登记，不改写其内容。

当前状态（2026-12-11 20:45）：00 总控已建立；14 张重构卡中 12 张已落地并推送、R09 已撤销、R03 由并行会话实现中；**R1-01–R1-07 七份全部交付并通过验收**，其中 06 的机制对照已按四仓 HEAD 落 `文件:行`，07 给出 12 张带验收命令与回滚方式的任务卡与 P0–P3 排序。2026-12-10 已核：上游 `330e606c` 本地副本与基线重合、工作区干净；在线远端不可达，活跃度数据仍用 2026-12-09 快照。
注意 V1.1 的 R06/R07 只覆盖上游 `read/` 与字段级对账，**不等于** R1-02/R1-03 已完成，两者是深度不同的两件事。

> **纪律**：本目录只放**外部事实**。本仓现状一律指回 `docs/` 与 `product/docs/`，不在这里复述会变的数字。



## 2. 数据表

| 文件 | 一行是什么 | 主键 | 当前行数 |
| --- | --- | --- | --- |
| [`repositories.csv`](repositories.csv) | 一个仓库在某一天的元数据快照 | `repo` + `as_of` | 39（含表头 40 行） |
| [`projects.csv`](projects.csv) | 一个项目/仓库在生态里的角色 | `project_id` | 43 |
| [`lineage.csv`](lineage.csv) | 一条继承/借鉴边 | `child` + `parent` | 13 |
| [`evidence.csv`](evidence.csv) | 一条结论对应的证据指针 | `claim_id` | 54（C01–C132） |
| [`features.csv`](features.csv) | 一项能力在四个仓的成熟度 | `feature_id` + `as_of` | 39 × 4 仓 |
| [`technologies.csv`](technologies.csv) | 一个仓的技术栈与许可证 | `repo` + `as_of` | 14 |
| [`compatibility.csv`](compatibility.csv) | 一个上游备份模块条目 → LegadoQ 导入行为 | `entry` | 45 |

> `repositories.csv` 行数是 2026-12-28 的实测值（25 旧 + 14 新）；其余表行数仍为 2026-12-09 的快照。改表后同步本表，别让两处对不上。

## 2.1 追踪记录（按日期，不回改）

- [追踪-2026-12-28-仓库元数据与PDF资源索引](追踪-2026-12-28-仓库元数据与PDF资源索引.md) — 重取 7 个仍可达 Legado 身份 + Max 404；官方主线 Release 3.26122721、HEAD `0474e7f`，Sigma HEAD `e5df4aa`（12-24，旧“停更在 08-01”作废），NG/MD3 仍活跃，Archive/R 无新 HEAD。新增 Readest/KOReader/Thorium/PDF.js/MuPDF/PDFium 官方源 6 个外部参考；纠正 PDFium 旧镜像身份（`PDFium/PDFium` 是 2014 镜像，`chromium/pdfium` 已归档，官方在 `pdfium.googlesource.com`）。
- [追踪-2026-12-09-六仓元数据复核](追踪-2026-12-09-六仓元数据复核.md) — 重取六仓 HEAD/star/issue：只有 MD3 还在动（e4e2580→86d69ca，+8 提交，全部 UI/CI/testfield，`model/` 0 提交，11-14 基线起共 +121 提交）；`330e606` 语义基线仍有效；顺手把 `gedoor/legado` 从「已清空」升级为「留壳公告（末提交 9bb0569 2026-05-27，README 为侵权公告）」。
- [追踪-2026-12-09-候选仓核验与生态扩充](追踪-2026-12-09-候选仓核验与生态扩充.md) — GitHub search 12 候选命中 5（Tlegado/legado-Harmony/Jingshiro/iyuedu/ColorTxt/Max/Legado-Tauri/reader），未命中 7；意外收获 `lukelzlz/legado-server`（Headless 服务端+Web，与 LegadoQ 同形态）。
- [追踪-2026-12-09-生态扩充与血缘核验](追踪-2026-12-09-生态扩充与血缘核验.md) — 7 个 E5 候选全部闭环（墨本=`Mupceet/EssentialReader`；ReadCat 只剩生态痕迹；亦搜/Books 排除；开元/PP/X 未找到）；API 301 证两处**改名**（`Luoyacheng/legado`→`legado-E`、`Rimchars/legado`→`rimvoid/legado`），并推翻「Archive 独立自 gedoor」（实为 legado-E 的 fork）；新发现 9 个实现类仓（reader-legado / legado-web / EssentialReader 最值得注意）。
- [追踪-2026-12-09-鸿蒙端与二轮补齐](追踪-2026-12-09-鸿蒙端与二轮补齐.md) — 墨本血缘升 E1（文件树 Jaccard 0.944）；鸿蒙端定格：`mgz0227` 为文档壳（0 个 .ets），实现是 `hbxs0571`（1,075 .ets，内嵌 `wip3l/harmony-book-source-engine`，QuickJS 而非 Rhino）；ReadCat 主仓关闭为「无公开源码」；Tlegado/NG/Jingshiro 体量补齐；CSV 共 +3 血缘边 / +3 项目 / +3 技术栈 / +4 证据。
- [研究-R08A-备份兼容台账-2026-12-09](研究-R08A-备份兼容台账-2026-12-09.md) — 在 `product/data/backup_kept/` 找到 10 个真实上游模块件（readRecord 254 条 / txtTocRule 34 / keyboardAssists 32 / dictRule 30 / rssStar 16 / httpTTS 10 / themeConfig 9 / searchHistory 6 / readConfig 5 / theme 1），据此建 `compatibility.csv` 45 条：native 10 / kept 27（其中 3 项可套用）/ 上报不收 3 / 只报不落盘 5；并记下 `theme.json` 是单对象、界面按数组计数会显示 0 的口径差异。
- [研究-R04B-三项能力对照与判据-2026-12-09](研究-R04B-三项能力对照与判据-2026-12-09.md) — 更正 R04 两处：①三项能力是上游 2026-07-18/07-21/09-07 才引入（jsSource #208、段评 #298、contentBatch #1184），Sigma HEAD(08-01) 早于 R11，故「三分支同时删」改成「未跟进」；②`ruleReview` 字段在 Sigma/Archive/MD3 仍在（BookSource.kt:98/99），只是执行层移除 → V3 判 M2 不是 NA。LegadoQ 对照：mainJs 运行时已实现（`RuleRunner.kt:1752`）、`.js` 导入明确拒绝（`SourceCodec.kt:290`）、contentBatch 仅字段透传（`JsSandbox.kt:865`）、段评只读已实现（`ReadingRoutes.kt:83`）。
- [研究-R04-分支功能矩阵-2026-12-09](研究-R04-分支功能矩阵-2026-12-09.md) — 四仓 × 39 项（R13+V8+S5+D5+F5+U3）：**规则引擎语义四仓无分化**，分化全在阅读器/应用层；三项能力（单文件 JS 源、contentBatch、段评）在三个分支无执行层——但那是「上游 2026-07/09 才加入、分支未跟进」，不是「同删」（更正见 R04B）；AI 只在 MD3/Archive 且形态不同；MD3 是整体架构重写而非主题 fork。
- [研究-R05-技术栈与许可证矩阵-2026-12-09](研究-R05-技术栈与许可证矩阵-2026-12-09.md) — 11 仓矩阵：GPL-3.0 ×8 / MIT ×2 / MPL-2.0 ×1；原版自带 Vue 3.5 `modules/web`（「Web 控制台」非 LegadoQ 首创）；`legado-server` 用 `ClassShutter { false }` 全禁 JS 反射，与 LegadoQ 的 `JavaPackages` 全量桥策略相反。
- [研究-R01-原版档案与源码地图-2026-12-09](研究-R01-原版档案与源码地图-2026-12-09.md) — 版本史（358 tag / 44 release，2020-01→2026-10）、源码地图（1,575 kt / 267,588 行、模块与包职责、top5 大文件）、接棒证据升 E1（`9bb0569` 在 LegadoTeam 仓历史中出现，与 gedoor 末次提交同 sha）。

**本轮抽检**：`verify-eco` 子代理启动后失败、无产出；lead 手工复核了下述锚点——Vue `^3.5.44`（`modules/web/package.json`）、`JsSandbox.kt:105` 的 `ClassShutter { false }`（legado-server）、`commits/9bb0569` 返回 200、六张 CSV 的列宽/主键唯一性。其余数字以各报告内 `source` 为准，未逐格重算。

`features.csv` / `technologies.csv` 已于 2026-12-09 建成（触发条件达成：R04 有 4 仓、R05 有 11 仓的逐项对照）；`compatibility.csv` 同日建成（45 条模块级，样本为 `product/data/backup_kept` 里 10 个真实上游模块件，见 [R08A](研究-R08A-备份兼容台账-2026-12-09.md)）——此前「故意不建」的理由（无样本）已消除；字段级对账仍只在 `product/docs/compatibility.md` §6，不在本表重复。

## 3. 与既有文档的关系（防重复写）

| 想要什么 | 看哪里 | 本目录怎么配合 |
| --- | --- | --- |
| 上游今天还在动吗 | [`研究-上游生态最新进展-2026-12-08.md`](../研究-上游生态最新进展-2026-12-08.md) | 只把结论落成 `repositories.csv` 的一行，不复制正文 |
| 某个能力我们采不采 | [`ECOSYSTEM_COMPATIBILITY_AUDIT.md`](../../engineering/audit/ECOSYSTEM_COMPATIBILITY_AUDIT.md) | 本目录记"上游有什么"，取舍仍写在审计/研究里 |
| 书源字段兼容到哪 | `docs/engineering/audit/COMPATIBILITY_MATRIX.md` | 本目录不重抄矩阵，只登记它的过期项 |
| 某分支的设计能不能搬 | [`研究-十二仓借鉴-2026-11-12.md`](../研究-十二仓借鉴-2026-11-12.md) | 台账已在，本目录只补血缘与状态 |

## 4. 待核验清单（当前全部未闭合项）

1. **用户提供的《新建 文本文档.txt》（6,347 行）原文不在仓库内**：未落盘、无副本，其项目清单与结论无法逐条复核。本档案当前**只覆盖仓库内 13 份既有资料**（2,444 行，见[盘点](整理-2026-12-09-现有资料盘点.md)）。补齐前，R08 不得宣称完整。
2. `gedoor/legado` → `LegadoTeam/legado` 的**代码承接已升 E1**（`commits/9bb0569` 在两侧都存在、历史连续、非改名）；仍缺「谁在何时把仓交出去」与公告发布时点，只有公告提交时间 `2026-05-27T08:30Z` 这一个锚。
3. 7 个候选仓已闭环（见[追踪-生态扩充](追踪-2026-12-09-生态扩充与血缘核验.md) §2）：墨本→`Mupceet/EssentialReader`；亦搜、Books 排除；开元、PP、X 未找到。**ReadCat 主仓已于二轮关闭**：search repositories 无主应用仓（仅书源插件/非官方二开/无关同名），结论为「无公开源码」（E1，见[二轮补齐](追踪-2026-12-09-鸿蒙端与二轮补齐.md) §3）。
4. ~~star / open issue 是 2026-12-03 快照~~ → 2026-12-09 已重取并写入 `repositories.csv`（下个到期日 2027-01-08）。
5. `COMPATIBILITY_MATRIX` 的 `t2s` / `s2t`、`concurrentRate` 已实现，`refreshTocUrl` 仍缺——矩阵本身未改（快照纪律），引用时按[最新进展 §6](../研究-上游生态最新进展-2026-12-08.md)纠偏。
6. **原版版本史两处异常**：2024–2025 零 tag（3.24=0、3.25 只有裸 tag `3.25`）；3.26 起 tag 命名从 `3.26.071308` 变为 `3.26101819`。原因未证（E5）。
7. ~~墨本血统 E3~~ → **已升 E1**（[二轮补齐](追踪-2026-12-09-鸿蒙端与二轮补齐.md) §1）：文件树递归比对 MD3 3,780 vs Mupceet 3,719 blob，共享 3,642、Jaccard 0.944，独有 77 文件集中在 `app/.../eink/`；`fork=false` 故不能用 API 定父。
8. **R04/R05 残留**：四仓均未编译（M1 只代表源码可追到实现）；原版 `modules/rhino` 接口面只到 build.gradle；**鸿蒙端二轮已定位**（[二轮补齐](追踪-2026-12-09-鸿蒙端与二轮补齐.md) §2）——`mgz0227/legado-Harmony` 是文档壳（147 文件/0 .ets），真正实现是 `hbxs0571/legado-with-md3-harmonyos`（1,075 .ets，内嵌 `wip3l/harmony-book-source-engine`，QuickJS 运行时）；Tlegado/NG/Jingshiro 体量已实测，剩余缺口是三个鸿蒙移植的**存储层**未核（E5）。R04 三项能力边界已更正（见 [R04B](研究-R04B-三项能力对照与判据-2026-12-09.md)）：上游 2026-07/09 才引入，分支是「未跟进」不是「同删」；LegadoQ 侧 mainJs 有运行时、contentBatch 只透传、段评只读已实现。
9. **备份兼容样本缺口**：[R08A](研究-R08A-备份兼容台账-2026-12-09.md) 的 5 个核心模块（`bookSource/bookshelf/replaceRule/cookies/rssSources`）只有代码判据、没有单列样本；要升「样本实测」需要一份完整的上游备份包（含书源与书架），当前仓库内没有。

## 5. 更新规则

- 新增外部事实 → 先写进对应 CSV 行（带 `grade` + `as_of` + `source`），再在研究报告里引用；不要反过来。
- 旧快照不改数字；结论变了新开 `研究-<主题>-<日期>.md`，并在 CSV 里同时保留新旧两行（`as_of` 区分）。
- 每个季度或每次大改前，重取 `repositories.csv` 的活跃度列；过期数据不删除，标 `stale`。

## 6. 追踪记录（新增）

- [追踪-2026-12-23-活跃分支索引复核](追踪-2026-12-23-活跃分支索引复核.md)
- [追踪-2026-12-26-四轮外部深度报告对照](追踪-2026-12-26-四轮外部深度报告对照.md)
