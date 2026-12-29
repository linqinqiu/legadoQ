# NEXT-STEPS：后续任务、依赖与优先级（G3 → G6）

**时间：** 2026-12-29 | 状态：G0 ✅、G1/G2 研究初版 ✅（复核版在 `docs/restructure/`）、G3 ✅（本目录）、**G4 待启动**

## P0 — G4 新基线（阻塞后续一切）

1. **⚠️ 先处理并发：** `D:\legado` 正被另一会话编辑（15:00–16:34 仍有新写：BookDao.kt、Reading.kt、RealBackupV7MigrationProbeTest.kt 等，36 改）。按「单写者」：
   - 与该会话协调收尾并提交 v7 批次（书 url 主键 + (name,author) 唯一 + dur_chapter_pos）；或
   - 由用户明确指定执行负责人后，统一下令停写再做批次 0。
   - **验收：** `git status` 干净或仅剩明确登记项。
2. **纳入未跟踪源码**：`product/web/src/features/rss/rssSourceList.ts`、`product/web/test/RssSourceList.test.ts`、`docs/research/ecosystem/追踪-2026-12-28-…md`、`product/app/src/main/kotlin/io/legado/data/db/BookIdentityMigration.kt` + 新测试 → 提交进基线（被 RssPanel.tsx:18 引用，不提交则干净检出断构）。
3. **排除研究物**：`research/`、`srv/`、`server_tree_head.txt` 不入库（沙箱已有副本）。
4. **干净检出构建复现**：`git worktree add`/新克隆 → `cd product/web && npm ci && npm run build` → 前端测试 → 后端 `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :app:test`（回避 `./gradlew` ClassNotFoundException 坑）→ 记录原始输出。**通过才算 G4 过**；不通过保持旧目录运行。
5. **文档最小集**（08）：README / docs/architecture.md / docs/compatibility.md / docs/data-and-backup.md / docs/development.md / docs/decisions/ / docs/upstream/legado-lock.md / AGENTS.md。旧 docs 归档不删。
6. **许可整理**：根许可改 GPL-3.0-or-later 主声明 + 第三方/NOTICE 分层；建 `third_party/provenance/` 与 `upstream-lock.json` 模板（见 UPSTREAM-SOURCE-MAP §4）。**注**：改 LICENSE/NOTICE 属于用户可见法律声明，先在 ADR 记录。

## P1 — G5 分批（按 MIGRATION-MAP §2 批次 3–7）

| 批次 | 任务 | 依赖 | 门槛/验收 | 优先级 |
|---|---|---|---|---|
| G1-spike | 规则/JS：冻结夹具（UPSTREAM-SOURCE-MAP §3 清单）对照现 RuleRunner vs LegadoTeam analyzeRule/modules:rhino vs StarGazer core-rhino/analyzeRule；时间盒 3 工作日 | G4 | 语义一致率 + 取消/超时/沙箱安全测试；失败→关闭支线 | 高 |
| G2-spike | 本地书：EPUB/TXT/UMD 样本对照现解析器 vs core-book（53/76 字节同） | G4 | Zip Slip/压缩炸弹/编码/章节数/进度；失败→保留现实现 | 高 |
| G3-data | v7 迁移验收：Backup API 备份 → 副本 v6→v7 → 行数/回读/冲突中止；data-and-backup 文档 | G4 + 另一会话收尾 | 旧库副本迁移 + 备份回读通过；活库不动 | 最高 |
| G4-compat | 书源快照端到端、备份往返、阅读位置回归、RSS/TTS | G1–G3 | 兼容矩阵每行有测试路径 + 日期 + 状态 | 中 |
| G5-web | 前端测试全量重跑 + 依赖锁版本（npm ci 后 19.3.1/7.0.2/8.4.1 实际生效） | G4 | 结果 XML 落盘 | 中 |

## P2 — G6 整体验收

- 构建/测试/数据迁移恢复/兼容性/新旧对照/技术债清单；Android 扩展评估（暂不做）。

## 已知待解（研究未核验项，用到前必须核实）

- epublib/umdlib 原许可；COUI-Kit 许可；GEd520 标签↔分支；各分支 merge-base；StarGazer 数据层技术；「另一会话」对 BookDao/Reading.kt 的改动是否已包含 v7 收尾（16:34 之后未再查）。
- 门禁：**测试未实际运行不得标记通过**；每条结论带 仓库+SHA+路径；未核验显式标注。
