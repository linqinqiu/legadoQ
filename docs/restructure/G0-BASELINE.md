# G0 基线记录：环境与历史保护

**时间：** 2026-12-29 ~15:50（Asia/Shanghai）
**执行：** 统筹 Agent（Hermes）。本记录只追加、不覆盖既有内容。

## 1. 目录状态核验（执行前检查）

| 目录 | 核验结果 | 处置 |
|---|---|---|
| `D:\legado` | **已存在**：Git 仓库（origin=`linqinqiu/legadoQ`），`main@b5ad38ae` == `origin/main`；20 个已修改 + 9 个未跟踪条目（共 37,473 个未跟踪文件，主体是 `research/upstream` 上游快照）；14 条 stash。今日 12:58–14:22 有另一会话写入 WIP（数据层 BookIdentityMigration 系列、`srv/`、`research/t1-0`） | 按任务书「已存在任何数据不得直接覆盖」：作为新基线载体保留现状，全部记录+备份，G4 基线建设在其上追加，不重置其 WIP |
| `E:\legado` | **存在**：`main@95d1957e`，领先 `origin/main`(b5ad38ae) **7 个提交、落后 0**；7 个已修改 + 3 个未跟踪；14 条 stash；worktree：`.worktrees/t0-baseline@95d1957e`、`E:\legado-out\wt-achv-v2@60d97621` | 只读参考基线：禁止任何写入、git 变异操作、构建 |
| `D:\_legado-restructure-sandbox` | 原本不存在，G0 新建（`backups/ audit/ upstream/ work/`） | 临时实验、备份、研究产物唯一写入区 |

> 与前夜调研的差异说明：`05-路线决策.md` 原定新目录 `E:\legadoq-next`；按 2026-12-29 任务书改定为 `D:\legado`，且其已有内容按上表处置，不推倒重建。

## 2. Git 状态记录

| 项 | E:\legado | D:\legado |
|---|---|---|
| 分支 / HEAD | main / `95d1957ecc2dd4f35fa762ba42e2b1d93e96dd8a` | main / `b5ad38ae345d94b96c117f284cc126b9f0463ca2` |
| origin | `https://github.com/linqinqiu/legadoQ.git`（ls-remote 可达，`origin/main=b5ad38ae`） | 同左 |
| 与 origin/main 关系 | 领先 7 / 落后 0 | 持平（b5ad38ae） |
| 已修改 | 7（docs/STATUS、ecosystem 研究 2 件、RssPanel.tsx、search.ts、styles.css、ui-v5.css） | 20（上述 7 件 + 数据层 13 件：BackupImport/BookContentCache/BookDao/LibraryRestore/SchemaVersion/BookshelfRoutes/BackupModels/core:Schema + 5 个测试） |
| 未跟踪 | 3（中文研究 md、`rssSourceList.ts`、`RssSourceList.test.ts`） | 9 条（含 `research/` 37k 文件、`srv/`、`server_tree_head.txt`、BookIdentityMigration.kt 及 2 个测试、RSS 2 件、研究 md） |
| stash | 14 条 | 14 条 |
| 跟踪文件数 | 1614 | 1614（文件集与 E 相同；D 与 E 的历史 SHA 不同，同消息提交被重放） |

**E 的 7 个未推送提交**（仅存在于 E 本地，bundle 已备份）：
`95d1957e` 成就 v2 补记 / `60d97621` 成就服务端化 / `338e087f` 成就区块 v1 / `26cae8aa` 实机库版本收编记录 / `ff455301` DevHub 库版本收编 / `ef0271b1` 多端方向研究 / `f9a59406` RSS 摘要兜底修复。

**未推送 ≠ 未保留**：远程与 D 均无这 7 个提交，bundle 是唯一独立副本（另在 E 原位）。是否推送远程属于需单独评估的决定，本次不执行。

## 3. 备份清单（均可恢复）

位于 `D:\_legado-restructure-sandbox\backups\`，哈希清单见 `..\audit\E-backup-hashes.txt` 与 `D-backup-hashes.txt`（随 G0 生成）：

| 备份 | 内容 | 状态 |
|---|---|---|
| `E-uncommitted-20261229.diff` | E 工作树 7 个已修改文件的完整 diff（526 行） | 完成 |
| `E-untracked-20261229.tar.gz` | E 3 个未跟踪文件（含被已跟踪面板引用的 `rssSourceList.ts`） | 完成 |
| `E-stash-0..13.patch` | E 全部 14 条 stash 的 `--include-untracked -p` 导出 | 完成 |
| `E-full-main-20261229.bundle` | E main 完整历史 bundle（verify=okay，含 7 个未推送提交） | 完成 |
| `D-uncommitted-20261229.diff` | D 工作树 20 个已修改文件的完整 diff（1094 行） | 完成 |
| `D-untracked-20261229.tar.gz` | D 37,473 个未跟踪文件（research/、srv/ 等），223MB，sha256 `20179f2d…` | 完成（12-29 16:42） |

恢复方法：`git bundle unbundle`（历史）→ `git apply/am`（diff、stash patch、未推送提交）→ 解包 tar（未跟踪文件）。E/D 原位数据未动，备份仅为冗余副本。

## 4. 数据与许可纪律（G0 起生效）

1. 生产数据（`product/data/legado.sqlite` 8.18MB + WAL）：新程序不指向真实数据目录；研究一律走 SQLite Backup API 或停机一致性副本，**禁止运行期单拷 `.sqlite` 冒充一致性备份**；副本放沙箱。
2. 远程仓库零改动：不 push、不强推、不删分支、不改历史；换/新建远程仓库需单独评估（未做）。
3. GPL-3.0-or-later 为主产品许可（05 红队决定）；任何上游文件进入新仓前必须登记 仓库+SHA+路径+许可+NOTICE（`upstream-lock.json` 机制）。
4. 研究 Agent 只读区：`E:\legado` 与 `D:\legado` 工作树；可写区：仅沙箱。核心代码单写者（执行负责人），并行研究不得同写一模块。

## 5. 上游研究材料现状（G0 盘点）

| 材料 | 位置 | SHA/说明 |
|---|---|---|
| LegadoTeam 历史基线全量 checkout | `D:\legado\research\upstream\baseline-330e606\` | @330e606（产品曾引用基线） |
| StarGazer114/legado-web-server checkout | `D:\legado\research\upstream\server-stargazer\legado-web-server-main\` | @8547b6e（JVM 候选） |
| 跨平台仓库许可/README 元数据 | `D:\legado\research\upstream\xplat-meta\` | 含 `_summary.json` |
| gedoor/legado main 新克隆 | 沙箱 `upstream\legado-main` | HEAD `9bb05692`（克隆中） |
| LegadoTeam master 新克隆 | 沙箱 `upstream\legado-team-master` | 2026-12-29 当前 HEAD（克隆中） |
| StarGazer 最新克隆 | 沙箱 `upstream\stargazer-latest` | 全历史（克隆中） |

前夜结论（03-生态索引 / 04-源码继承清单）的仓库清单与「未核验项」由研究 Agent 按证据标准复核更新，不直接采信。

## 6. 任务书门禁 ↔ 07 计划映射

| 任务书（本次） | 07 计划 | 状态 |
|---|---|---|
| G0 环境与历史保护 | G0 可信基线（备份部分） | **本记录即交付** |
| G1 上游源码研究 | 03/04 的复核与深化（Agent A/B） | 进行中 |
| G2 LegadoQ 现状审计 | 01 的复核 + 今天 WIP 审计（Agent C） | 进行中 |
| G3 新仓库蓝图 | 05/06 + 迁移映射表（统筹集成，G4 前冻结） | 待集成 |
| G4 新工作区建立 | 07-G0 的白名单搬迁+构建复现（执行负责人） | 待启动 |
| G5 分批重整 | 07-G1/G2/G3/G4/G5（规则/内容/数据/全栈/兼容） | 排队 |
| G6 整体验收 | 07-G4/G5/G6 + 新旧对照 | 排队 |
