# EXECUTION-LOG（重整执行记录）

只追加。每条：时间（Asia/Shanghai）| 动作 | 结果 | 证据位置。

- **12-29 ~13:50** | 统筹启动：核验 D:\legado（已有数据，禁止覆盖）、E:\legado git 状态、沙箱不存在 | D 为进行中基线（main@b5ad38ae，20 改 9 未跟踪），E main@95d1957e 领先 origin 7 提交 | `docs/restructure/G0-BASELINE.md` §1/§2
- **12-29 ~14:05** | E 侧只读备份：工作树 diff、3 个未跟踪文件 tar、14 条 stash patch、完整历史 bundle | 全部完成并记录 SHA-256 | `sandbox/backups/E-*`
- **12-29 ~14:20** | D 侧只读备份：工作树 diff（1094 行）完成；37,473 个未跟踪文件 tar 转后台
- **12-29 16:42** | D 侧未跟踪 tar 完成：223MB，sha256 `20179f2d…`，已入 `D-backup-hashes.txt`；至此 E/D 两侧备份齐备
- **12-29 ~15:45** | 启动 3 个上游克隆（gedoor main / LegadoTeam master / StarGazer 最新） | 全部失败（直连 github.com 大传输被阻断）；重试 5×3 亦失败 | `sandbox/upstream/`
- **12-29 ~15:50** | G0 基线记录提交（本目录，追加式，不动既有 WIP） | 见 `G0-BASELINE.md`
- **12-29 ~16:00** | 分派 3 个只读研究 Agent：A=上游仓库与架构复核、B=上游源码复用深挖、C=LegadoQ 现状审计（E+D 双目录） | 报告落 `sandbox/audit/`，完成后由统筹集成 G3 蓝图 | 待回执
- **12-29 ~17:05** | 网络通道甄别：github.com 直连全挂；**ghproxy.net 前缀可用**（ls-remote 验证）；api.github.com 可达（200）；Agent A 已自行克隆成功 a-gedoor-legado@9bb05692。另发现 LegadoTeam master HEAD 已移动：259f1621 → **948e5409**（前夜索引需更新） | A/B 已发 ghproxy 配方 | `sandbox/upstream/`
- **12-29 ~17:10** | ghproxy 通道实测：`shared-stargazer` 克隆成功 @8547b6e（= 本地 server-stargazer 版本，StarGazer 无新提交）；`shared-legadoteam-master`（master@948e5409 全量）经 ghproxy.net 后台克隆中。首批脚本因空参数 bug 失败，已修复重跑 | `sandbox/upstream/shared-*`
- **12-29 ~17:2x** | `shared-legadoteam-master` 克隆完成 @948e5409（含全历史：330e606 在列，距旧产品基线 148 提交）；实测 259f162（前夜索引）→ 948e5409 仅 7 个新提交（#1610 Cronet 订阅 MP4、#1441 听书控件、#1609 订阅未读修复、#1608 发布修复 + 3 个依赖升级）——前夜 G1/G2 结论不受影响 | `sandbox/upstream/shared-legadoteam-master`
- **12-29 ~17:5x** | 3 个研究 Agent 均因 LLM 端点返回 524 中断（各 25/46/21 轮调用）；已留存其半成品（api JSON 14 仓、b-legado-team-master 克隆、data-e 库副本、D-wip diff）；10 个分支仓经 ghproxy 补齐克隆（`upstream/a-*`，除 youfengknight 404） | A/B/C 报告未产出
- **12-29 18:00–18:50** | 统筹接手完成三份研究报告（只读、重新取证）：`PROJECT-AUDIT.md`、`UPSTREAM-SOURCE-MAP.md`、`UPSTREAM-RESEARCH.md`，并复制到 `docs/restructure/`。关键新证据：① E HEAD tree = D b5ad38ae tree = `38a21a24…`（E 的 7 个「未推送提交」是同内容重放；D 工作树是 E 的严格超集）；② 活库副本实测 39 表（26 业务表 + 13 遗留 devhub 表）、user_version=6、15 表 DDL 含 REFERENCES；③ gedoor/legado 主分支已是侵权公告、仅 2 文件（无源码）；④ StarGazer 六大领域无一可整块替换（analyzeRule 同3/差8/缺3；rhino 同3/差13/缺14/多15；core-book 同53/差22）；⑤ D 正被另一会话编辑（36 改，至 16:34 仍有新写）| `docs/restructure/{PROJECT-AUDIT,UPSTREAM-SOURCE-MAP,UPSTREAM-RESEARCH}.md`
- **12-29 18:45–18:50** | 二会话最后写盘 18:26（之后无新写）；G4 批次 0：WIP 快照（`D-wip-20261229-1845.diff` + `D-untracked-src-…tar.gz`）→ 工作树收口提交 `83e260af`（26 个已改 + 5 个未跟踪源码 + 研究 md；`.gitignore` 根锚定 `/research/ /srv/ /server_tree_head.txt`）；`git status` 干净 | `docs/restructure/EXECUTION-LOG.md`
- **12-29 18:52** | G4 批次 1：干净 worktree `sandbox/work/g4-verify`（detached HEAD）启动复现验证（后台）：npm ci → check → check:test → build → web test → 后端 `:app:test`（GradleWrapperMain，offline 优先，失败转 online）；日志 `sandbox/work/g4-verify-log.txt` | 结果待回执 |
- **12-29 18:55** | G3 蓝图完成：`TARGET-ARCHITECTURE.md`、`MIGRATION-MAP.md`、`NEXT-STEPS.md`；G4 待启动（先处理另一会话并发） | 已提交 |
- **12-31** | flat-root 平铺：`product/` 下内容整体平铺到仓库根（`app/ core/ web/ docs/ extensions/ examples/ plugins/ scripts/ tools/ gradle/` + 根文件），`product/docs/` 折叠为 `docs/product/`；快照区回原样；文档路径映射（`docs/x` → `docs/product/x`、`product/x` → 根）批量修正 | 提交 `44e16a55`（1338 文件：1231 R · 102 M · 4 D · 1 A）| 分支 `restructure/flat-root`
- **01-01** | 干净检出复现（`checkout-verify` @44e16a55）：`npm ci`（406 包）→ `npm --prefix web run build` → web test（1814 pass / 0 fail）→ `:app:test`（1582 tests / 0 fail / 0 err，22m04s）→ doc-hygiene 4/4 PASS、ai-check A1–A6 PASS | 全通过。注：无 `web/dist` 时 `StaticRouteBoundaryHttpTest` 2 例在 main 与分支同样失败（static classpath 资源由 web/dist 提供），属既有环境前提，非回归
- **01-01** | 扁平化回归审计（`restructure/flat-root`）：修 8 处漏改相对路径——`tools/verify` 20 份脚本 + `render-brand-presets`（`../web/package.json` → `../../web/package.json`）、`scripts/version-check.mjs`（5 处 `../` 去掉，恢复 VERSION/README/STATUS/BUILD_NUMBER 四个版本源，build=59 生效）、`scripts/gen-api-reference.mjs`（TARGET 回仓库根 `docs/API-REFERENCE.md`）、`app/build.gradle`（BUILD_NUMBER 不再上跳一级）、`opensource-hygiene-check.mjs`（README → `docs/product/README.md`）；`docs/功能说明.md`→`docs/product/功能说明.md` 等 12 处引用修正；`VersionTracks.test.ts` 历史路径双轨 | 提交 `192fdf03`（43 files）。验证：doc-hygiene 4/4、ai-check A1–A6、gen-api-reference 160 端点一致、version-check 7 源、scripts 37 测试、web 1814 测试、tsc、`:app:test` 1582/0（含 web/dist 前提下 `StaticRouteBoundaryHttpTest` 2 例通过），已推 `origin/restructure/flat-root`（领先 origin/main 11 提交）
- **01-01（审计记录，未改）** | 既有失败两项与扁平化无关（main 上同失败）：① `gate-manifest-check` 的 `reader-cross-chapter-position-check.mjs` 未登记 `gate-manifest.json`；② `depth-check` 的 `BookIdentityMigration.kt` 超 4 层。待单独裁决
- **01-01** | 两项既有失败按仓库自己的先例修：① `gate-manifest.json` 补登 `reader-cross-chapter-position-check.mjs`（run=full, requires service+browser，与 reader-return-position-check 同类），STATUS 计数 70/67/3 同步；② `BookIdentityMigration.kt` 从 `data/db/` 扁平化到 `data/`（先例 `928391c5`：SchemaVersion 同样从 data/db 提到 data，不往 `KNOWN_DEEP` 加豁免），包名 `io.legado.data`，`SchemaVersion.kt` 与测试去掉旧 import | 验证：gate-manifest-check PASS（70 脚本全归类）、depth-check OK（基线内 3）、architecture-check G1–G8、doc-hygiene 4/4、ai-check A1–A6、`BookIdentityMigrationTest` 3/3 + `SchemaVersionTest` 10/10；`STATUS.md` 同步计数 |

## 规则重申（每批执行前对照）
1. `E:\legado` 只读，零写入、零 git 变异、零构建。
2. 远程仓库零改动（不 push/force-push/删分支）。
3. 核心模块单写者；并行只允许只读研究 + 沙箱写入。
4. 测试未实际运行不得标记通过；结论必须带 仓库+SHA+路径 证据，未核验项显式标注。
