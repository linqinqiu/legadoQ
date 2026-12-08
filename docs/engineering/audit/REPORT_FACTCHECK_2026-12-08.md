# 综合研究总报告 v2.0 事实核查（2026-12-08）

> 核查对象：《Legado 生态与 LegadoQ 重构综合研究总报告》v2.0（用户 2026-12-08 提供，约 1,100 行，自称基于 `e714e474`）。
> 核查基准：`HEAD 7614e31`（2026-12-08）。工作树有 4 份**他人未提交**改动，不在本次核查范围，也未触碰：
> `product/app/src/main/kotlin/io/legado/content/ContentProcessor.kt`、`product/app/src/test/kotlin/io/legado/ReplaceRuleTest.kt`、
> `product/tools/verify/local-image-check.mjs`、`product/tools/verify/reader-flow-check.mjs`。
> 方法：只取本地可复现证据（`wc -l`、`grep`、`git show`、GitHub API、门禁脚本实跑）。拿不到的一律写「未复跑」，不用推测补。
> 结论先行：**结构数字全部成立；3 处口径要改（前端测试数、CI 红灯原因、许可证判断）。相关文档另有 7 处缺陷：3 处本次修正，4 处登记待办。**

## 一、报告逐条判定

| # | 报告断言 | 实测证据 | 判定 |
|---|---|---|---|
| 1 | 最新主线 `e714e474`，父提交 `cfc0c4c` | `git log -1 --format=%H%n%P` | 成立 |
| 2 | `e714e474` 是文档规划提交（新增 B 清单 + 更新总方案） | `git show --stat e714e47`：4 文件、+113/−3，全是 `docs/` | 成立 |
| 3 | 规则层 27 文件 / 9,570 行；`RuleRunner.kt` 1,850 行 | `ls rules/*.kt \| wc -l`=27；`cat rules/*.kt \| wc -l`=9,570；`wc -l RuleRunner.kt`=1,850 | 成立 |
| 4 | 数据层 22 文件 / 5,142 行；`BackupImporter.kt` 822 行 | `io/legado/data/*.kt` 22 / 5,142；`wc -l backup/BackupImporter.kt`=822 | 成立 |
| 5 | `core:data` 4 文件 / 613 行；Schema 21 表；`TARGET=3` | `core/data/.../core/*.kt` 4 / 613；`Schema.kt` 21 个 `create table if not exists`；`SchemaVersion.kt:39 TARGET = IDENTITY_REPAIR`(3) | 成立（21 是 v1 基线；v2 迁移再加 `work/content_item/source_entry/local_asset` 4 表，`TARGET=3` 时共 25 张） |
| 6 | 62 个 `*check*` 门禁脚本 | `ls tools/verify/*.mjs`=88，其中文件名含 check 的 62 个 | 成立 |
| 7 | 前端 1,482 条（基线 `cfc0c4c`） | 在 `cfc0c4c` 与 `7614e31` 各跑一次 `npm test`：**1,498 / 0 失败 / 0 跳过** | **不成立（少 16）**，见 §2 |
| 8 | 后端 1,323 / 176 suites | 未复跑。`facts.md` §34（12-05）为 1,318/176；B 清单记 1,323 | 未复跑（[D]） |
| 9 | `DbSnapshot` 已下沉 `core:data`、单一实现 | `product/core/data/src/main/kotlin/io/legado/data/core/DbSnapshot.kt` 存在 | 成立 |
| 10 | `compatibility.md` §4 仍把 `concurrentRate` 列「零执行」 | 核查时确实如此（原 55 行）；已被 `7614e31` 修正为「两个字段仍零执行」 | 成立（且已修） |
| 11 | `RuleHttp.kt` 有 `concurrentRate` 参数并调 `SourceConcurrentRate.acquire` | `rules/RuleHttp.kt:297` 形参、`:306` 调 `acquire`；源值来自 `rules/RuleRunner.kt:570` | 成立 |
| 12 | 谱系：LegadoTeam/MD3 非 fork；rimvoid→Sigma；refgd→Archive/Sigma/`own`；NG→Sigma | GitHub API `/repos`：`fork`/`parent`/`source`/`default_branch` 逐项与报告一致 | 成立 |
| 13 | `gedoor/legado` 2026-05-27 起只剩公告 | API：`size=52`（KB）、`pushed_at=2026-05-27T08:41:54Z` | 成立 |
| 14 | CI 运行 48079503753：门禁 4 失败，门禁 5/6 与全量 job 跳过 | `actions/runs/48079503753/jobs`：step 13 failure、14/15 skipped、全量 job skipped；`head_sha=e714e474` | 成立 |
| 15 | CI 具体命中「需读日志，不能猜」 | 已定位到唯一一行，见 §3 | 已确定 |
| 16 | 许可证「GPL-3.0 与 GPL-3.0-or-later 文案并存，需统一」 | `NOTICE.md` 明写按路径分许可（根 MIT / `product/` GPL-3.0-or-later），是设计不是事故；`package.json` 两处均 `GPL-3.0-or-later`，hygiene 门禁核过 | **部分失实**；真实细节见 §4 D6 |
| 17 | A4-2 13 pass、A4-3 15 pass / 0 fail | 未复跑（要活实例 + Chrome）。源码侧 `reader-progress-check.mjs` 确有 15 个 `scenario()`，12/13=字号、14/15=窗口宽度，与两份记录对得上 | 未复跑，脚本自洽 |
| 18 | `seriesId/seriesOrder` 是 MD3 12-03 新增 | MD3 提交 `83cd707`（**2026-11-21**「书架同系列多卷折叠收纳」）同时改 `Book.kt`、`Backup.kt`、`Restore.kt`；12-03 的 `936e786` 是 `ruleContent.themeAware` | **不成立**（日期张冠李戴），见 §4 D3 |
| 19 | C1 模块边界门禁已完成并接入 PR/full | `product/scripts/tasks.mjs:54` 在 `qualitySteps` 里；`pr`/`full` 都会跑。**不在** GitHub Actions | 成立（口径是本地 `npm run pr/full`，不是 CI） |
| 20 | 推荐顺序「CI 红灯 → B1 → B2 → B3 → C → D」 | 与 `docs/refactor/B-数据层与规则引擎-施工清单.md` §刀序一致 | 成立 |

## 二、数字勘误

| 项 | 报告 / B 清单 | 实测 | 命令 |
|---|---|---:|---|
| 前端用例（`cfc0c4c`） | 1,482 | **1,498** | `cd product/web && TMP=E:/legado/tmp TEMP=E:/legado/tmp npm test` |
| 前端用例（`7614e31`） | — | **1,498 / 0 失败 / 0 跳过** | 同上 |
| Schema 表数 | 21 | 21（v1 基线）/ **25**（`TARGET=3`） | `grep -c "create table if not exists" Schema.kt`；迁移见 `ContentIdentityMigration.kt` |
| 后端用例 | 1,323 / 176 | 未复跑；`facts.md` §34 为 1,318 / 176 | — |

`1,482` 在 `cfc0c4c` 上复现不出来：该提交本身新增了 15 条阅读器判据（`NoteHighlightStyle` 5 + `ColorTab` 2 + `ReaderAutoTurnWiring` 3 + `AutoPageTurn` 4 + `BehaviorTab` 1），标注为它自己的基线却少了 16 条，说明这行是**改前快照贴了改后 commit**。

## 三、CI 红灯：报告说「不能猜」，其实是一行

运行 `48079503753`（`head_sha=e714e474`，2026-12-08 14:16Z）第 13 步「门禁 4 —— 开源卫生」失败，后续门禁与全量 job 因 `if` 条件跳过。**唯一命中项**：

```
git grep -n -E '[A-Za-z]:[\\/](Users|Backup|Projects|Apps|Downloads)[\\/]' HEAD -- . \
  ':(exclude)docs/sessions/**' ':(exclude)docs/research/**' ':(exclude)docs/engineering/**' …
HEAD:docs/refactor/2026-12-07-大改优化总方案.md:11
  … 用 `E:\Downloads\backup…` 与现网库副本跑真导入 …
```

- 规则在 `product/tools/verify/opensource-hygiene-check.mjs:40`；`ARCHIVE` 白名单（同文件 `:32`）含 `docs/{sessions,research,archive,engineering,acceptance,proposals,decisions}/`，**不含 `docs/refactor/`** —— 施工记录被当可分发面扫。
- 另外三处 `C:\Users\<用户>` 命中：`DesktopLauncher.kt:114`、`runtime.mjs:49`、`start.mjs:349`，都带 `<` 占位符或被 `exempt` 跳过，不算红。
- **为什么本地 `npm run full` 抓不到**：`product/scripts/tasks.mjs` 的 `qualitySteps`/`full` 不含 `opensource-hygiene-check`、`doc-hygiene-check`、`distribution-license-check`、`action-pins-check`。这四类只在 CI 跑：`gates.yml:114,119,123` 跑开源卫生 / 供应链 / 分发合规，`contract.yml:163` 跑文档卫生。本地全绿 ≠ CI 全绿。
- 现状：`7614e31` 已把该行改成「仓库外备份样本」。本地 `node product/tools/verify/opensource-hygiene-check.mjs` = **PASS 11 / FAIL 0 / NOTE 1**。该提交尚未推送（`origin/main` 仍是 `e714e47`）。

## 四、相关文档缺陷

| # | 文档 / 位置 | 问题 | 证据 | 处理 |
|---|---|---|---|---|
| D1 | `docs/ARCHITECTURE.md:530,535` | 开书链路写 `GET /api/progress`、`PUT /api/progress`，**这两个端点不存在** | 真实路由 `http/ReadersRoutes.kt:30,36` 的 `get/put("/reading-progress")`，挂在 `Routes.kt:29` 的 `route("/api")` 下；前端也用 `/api/reading-progress`（`lib/api/domains/reader.ts:153,184`） | 本次修正为 `/api/reading-progress` |
| D2 | `docs/refactor/B-数据层与规则引擎-施工清单.md:23` | 前端基线写 1,482 | 见 §2 | 本次修正为 1,498 |
| D3 | 同上 `:35`；`docs/research/研究-上游生态最新进展-2026-12-08.md:60` | 「`seriesId` 12-03 才进 MD3」 | MD3 `83cd707`（2026-11-21）一次提交改 `Book.kt`/`Backup.kt`/`Restore.kt`；12-03 `936e786` 是 `themeAware` | 本次修正为 2026-11-21 |
| D4 | `product/docs/restructure/facts.md` 头部 | 「最近采集 2026-12-05，见 §34」，但 §35（12-06 供应链）已存在；12-08 的增量没有节 | `grep -n "^## 3[4-9]" facts.md` → §34、§35 | 仅登记：facts.md 是唯一数字真源，补 §36 需要连带改头部指针，留给 B 阶段主线一次改完 |
| D5 | `docs/ARCHITECTURE.md:719` | 「`ReaderScreen.tsx` 仍有 2,346 行」 | 实测 2,330 | 不修：该表口径是 11-24，±16 行属正常漂移 |
| D6 | `product/LICENSE` + `NOTICE.md` + 两个 `package.json` | `product/LICENSE` 是 GPL-3.0 **正文**，而 `NOTICE.md`/两个 `package.json` 写 `GPL-3.0-or-later` | `head -3 product/LICENSE`；`grep '"license"' product/package.json product/web/package.json`；`NOTICE.md:8-9` | 仅登记：法律口径问题，需维护者决定是换 `-or-later` 版正文还是改元数据，不宜由脚本代改 |
| D7 | `product/app/src/main/kotlin/io/legado/http/Guard.kt:41-43` | `READ_ONLY_POSTS` 仍列 `/api/agent/sources/validate`、`/api/agent/comprehend`、`/api/agent/chat` 三条**已不存在的路由** | 全仓无 `route("/api/agent")` 注册；`Application.kt:174` 注明 AI 已挪到 `product/experimental/ai/`；`/healthz` 返回 `"ai":false` | 仅登记：白名单里的死条目功能上无害，属清理项 |
| D8 | `docs/API-REFERENCE.md` | 报告暗示端点文档可能悬空 | `npm --prefix product run docs:api-check` = **157 条端点 / 19 组，文档一致** | 无需处理 |

## 五、核过没问题的

- **`facts.md` §34/§35 内部自洽**：§34 = 后端 1,318/176、前端 1,457；§35 = 前端 1,458、jar 28 包 SBOM；两条都带日期与命令，属历史快照，可照用（引用时必须带节号）。
- **`COMPATIBILITY_MATRIX`**：§9 明写「上文是 2026-11-14 只读快照，以下三条按当前源码修正」，`t2s/s2t`、`concurrentRate`、`refreshTocUrl` 三条与代码一致（`ScriptConvert.kt`、`SourceConcurrentRate.kt`、`SourceCodec.kt:230-236`）。这是本仓处理文档漂移的正确样式。
- **`BACKUP_MATRIX:95`** 的 `seriesId` 日期（2026-11-21）是**对的**，错的只有 D3 那两处。
- **`A4-2` / `A4-3`**：`reader-progress-check.mjs` 实有 15 个 `scenario()`，与「13 pass → 15 pass」的演进一致；未复跑，标 [D]。
- **`STATUS.md`**：头部自述「规模数字采集于 2026-11-13，测试状态见门禁」，`0.5.0 / build 59` 与 `build.gradle`、`VERSION`、`/healthz` 一致；属诚实的快照文档。
- **`README.md`**：hygiene 门禁「README 端点不悬空」= 声明 5 条、悬空 0；版本 0.5.0 与真源一致。
- **供应链**：`action-pins-check` 6/6 PASS；`dependabot.yml` 覆盖 github-actions / npm / gradle 三生态。
- **运行实例**：`/healthz` = `0.5.0 / build 59 / rev-725 / sha 0d6cb3b / ai:false`，落后 HEAD 属预期（未重启，避免带入他人未提交改动）。

## 六、建议

1. **先推 `7614e31`**：CI 红灯的唯一命中已修但没推，`origin/main` 还停在 `e714e47`，不推 CI 就一直红。
2. **B1 之前改两处数字/日期**（D2、D3 本次已改）：基线数错会让「判据只增不减」的对照失效；日期错会让「MD3-only 字段」的论证站不住。
3. **把 hygiene 类门禁接进 `npm run pr`**（至少 `pr`，不必等 `full`）：这次红就是本地全绿、CI 才红。四个脚本都已是独立 `.mjs`，加四行到 `qualitySteps` 即可，代价是每次 `pr` 多几秒。
4. **`facts.md` 补 §36**（D4）：至少记 `7614e31`、前端 1,498/0/0、`docs:api-check` 157/19、hygiene 11 PASS、CI run 48079503753 的失败步骤与命中行；同时把头部「最近采集」指针改到 §36。
5. **D6/D7 单独小刀**：许可证正文与 SPDX 表达式对齐、`Guard` 死白名单清理，都不要混进 B1。

---

**本次核查没有做的事**：没有复跑后端 `:app:test`（9 分钟级，且工作树有他人 Kotlin 改动）；没有复跑真浏览器门禁（需活实例 + Chrome，实例是旧 jar）；没有打开真实手机备份、WebDAV/NAS 供应商验收；没有对 CI 日志做逐行抓取（job 级 steps 已足够定位，命中项由本地同版本门禁复现）。
