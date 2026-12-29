# MIGRATION-MAP：旧资产 → 新基线映射（G3）

**时间：** 2026-12-29 | 旧 = `E:\legado`（只读）；新 = `D:\legado`（main@b5ad38ae 线）
**前提事实（PROJECT-AUDIT §1）：** D 的主干 tree 与 E 的 HEAD/工作树内容逐字节一致（E HEAD tree = D b5ad38ae tree = `38a21a24…`；10 个共享工作树文件 sha256 一致），D 还多出 v7 WIP。**因此「迁移」只剩：验证在位、补提交未跟踪件、重建文档与许可、隔离非产品物、按门槛决定上游引入。** E 保持只读不搬空。

## 1. 映射表

| 旧目录/文件（E） | 新目录/模块（D） | 处理方式 | 参考上游 | 风险 | 验收条件 |
|---|---|---|---|---|---|
| `product/app` `product/core/{model,data,ops}` | `product/`（同路径，已在位） | **已迁移**（tree 相同）。G4 只需从干净检出验证 | LegadoTeam 语义（04 清单） | 中：测试证据不足 | `product/gradlew`（wrapper Main 方式）`:app:test` 在干净副本跑通并落原始结果 |
| `product/web` | `product/web`（已在位） | **已迁移**；G4 重装依赖 | 无（上游无 React） | 高：npm 已装与 lock 漂移 | `npm ci` 后 `build` + 前端测试通过 |
| `product/tools`、`product/scripts`、根 `scripts/` | 同路径（已在位） | 已迁移；清理旧路径/硬编码 | — | 低 | doctor/verify 脚本可跑、非零退出 |
| `product/web/src/features/rss/rssSourceList.ts`、`product/web/test/RssSourceList.test.ts`（E 未跟踪，被 RssPanel.tsx:18 引用） | 同路径（D 工作树已有，未跟踪） | **必须提交进基线**（否则干净检出断构建） | — | 高 | `git ls-files` 可见；从 HEAD 检出后 `npm run build` 通过 |
| `docs/research/ecosystem/追踪-2026-12-28-…索引.md`（E 未跟踪） | 同路径（D 已在） | 提交或归入 docs 归档 | — | 低 | 不悬挂 |
| **D 的 v7 WIP**（26 改 + 新文件 BookIdentityMigration.kt、2 个新测试等；另一会话 15:00–16:34 仍在线） | `product/app/.../data/db/`、`core/data`、`core/model`、`product/web` | **待该会话收尾后作「v7 批次」提交**；统筹不与其并行写 | upstream `Book.durChapterPos` 语义；`bookUrl` 主键 | 高：迁移不可逆、唯一约束冲突 | 备份副本 v6→v7 迁移测试、行数核对、冲突中止行为（已设计 ConflictException）+ 该会话确认完成 |
| E 的 7 个「未推送提交」（95d1957e 等） | D 的 HEAD 线（b5ad38ae）已有同内容 | **无需搬运**（同 tree 不同 SHA） | — | 无 | 抽查一致（本次已核 tree 相等） |
| E 的 14 条 stash、2 个 worktree、`.worktrees/`、`E:\legado-out\` | 不搬 | 留 E 原位；bundle/patch 已备份 | — | 低 | 只读留档 |
| 旧 `docs/STATUS.md` `ARCHITECTURE.md` `DATA_ARCHITECTURE.md` `PROJECT_BASELINE.md` `docs/research/**` `docs/sessions/**` `docs/design/**` `docs/ai/plan/**`（E=D 339 文件） | `docs/` 重建最小集（08：README/architecture/compatibility/data-and-backup/development/decisions/upstream-lock/AGENTS） | **重新组织**：新写最小集；旧文归档不删 | — | 低 | 新 docs 中每条状态可追溯提交/测试；文档无自相矛盾 |
| `product/data/`（legado.sqlite 8.18MB + WAL+shm）、`product/build`、`dist`、`node_modules`、`tmp`、`product/tmp` | 不入库/不搬 | 留在各机；新环境重建 | — | 高：误用活库 | `.gitignore` 覆盖；`git status` 无这些路径 |
| `research/`（36,987 文件，含 upstream 快照/t1-0/最终研究报告）、`srv/`（main.zip 等 55MB）、`server_tree_head.txt` | 沙箱 `D:\_legado-restructure-sandbox`（已有副本）；research/final 01–08 为前夜成果 | **不入基线提交**（研究/临时物）；src 已备份（223MB tar） | — | 低 | `git ls-files` 不含 research/ srv/ server_tree_head.txt |
| 根 `LICENSE`（MIT）+ `NOTICE.md` + `product/LICENSE`（GPL-3.0） | 根许可统一为 **GPL-3.0-or-later 主声明**（+ 第三方/MIT 工具单独声明）+ `third_party/provenance/` | **重新组织**（改声明前留旧 NOTICE 备份） | GPL-3.0 义务 | 中 | NOTICE 与 LICENSE 层级自洽；无「根 MIT 覆盖衍生代码」 |
| 上游候选（规则 analyzeRule/Rhino、core-book） | G1/G2 通过才建 `product/core:rules` / `product/core:book`（否则不建） | **暂不确定→按门槛** | LegadoTeam@948e5409、StarGazer@8547b6e | 高 | G1/G2 冻结夹具对照通过 + upstream-lock.json + NOTICE |
| 现 `product/core:ops` 规则实现（RuleRunner/JsSandbox 等约 30 文件） | 原位 | **保留为现状基线**（G1 前不替换） | — | 中 | G1 对照报告 |
| `product/app/.../data`（26 业务表 + 13 devhub 遗留表） | `core:data`（原位） | 保留；13 遗留表不删（记录在案） | 上游 Room 仅语义 | 高 | data-and-backup 文档写清 39 表/版本/不变量 |
| `product/extensions`、`product/examples`、`product/plugins`（若存在） | 同路径 | 保留待查（本次未逐项核） | — | 低 | 修旧路径后命令可跑 |

## 2. 分批顺序（调整自任务书 §7.2，依据实际）

1. **批次 0（G4-前置）：** 协调「另一会话」停写 → 其 WIP 提交（或确认状态）→ 把未跟踪源码（rssSourceList.ts 等）纳入提交 → 排除 research/srv/server_tree_head.txt。
2. **批次 1：** 清洁检出验证 —— `npm ci`、前端 build+test、后端 wrapper 方式 test、打包冒烟；落原始结果（不通过则 G4 不过，不切生产）。
3. **批次 2：** 文档最小集（08）+ 许可/NOTICE/upstream-lock 框架。
4. **批次 3：** G1 规则/JS 对照（隔离分支 + 冻结夹具）；通过→建 core:rules；失败→保留现实现并记 ADR。
5. **批次 4：** G2 本地书（EPUB/TXT/UMD）对照（core-book 候选）；通过→建 core:book。
6. **批次 5：** G3 数据：Backup API 备份 → 副本 v6→v7 迁移验收（含冲突中止、行数、回读）。
7. **批次 6：** G4/G5 兼容矩阵与端到端（书源快照、备份往返、阅读位置）。
8. **G6：** 整体验收 + 新旧对照 + 技术债清单。

## 3. 回滚

- 新基线任何提交可 `git reset --hard b5ad38ae`（本地）；E 原位 + bundle（`E-full-main-20261229.bundle`）+ D 侧 diff/tar 备份可恢复全部 WIP。
- 上游模块只在隔离分支引入，失败即弃分支，不影响主路径。
- 数据迁移前有副本；失败即弃副本，活库不动。
