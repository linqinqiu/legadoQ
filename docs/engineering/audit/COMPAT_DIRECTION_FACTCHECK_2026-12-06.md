# 外部「兼容基线」方向建议事实核查（2026-12-06）

> 核查对象：一份针对本仓的外部方向建议（主张把 legadoQ 重定位为「Legado 兼容的本地阅读网关」，附 8 个社区仓资源表、5 个改造切点、P0/P1/P2 优先级）。
> 核查基准：`HEAD 6c0151f`（2026-12-06 21:49 +0800）；工作树**不干净**（12 个已改文件 + 2 个未跟踪整仓副本），详见 §4。
> 方法：仓库内证据取 `文件:行`，外部仓库取 GitHub API 实测（`api.github.com/repos/...`），拿不到的一律标「无法证实」。
> 结论先行：**方向没有争议，但它把已经做完的事写成了待办**。P0 四项里三项早已落地并有判据；「兼容矩阵」也已存在 4 份。真正没做的只有一件事：**没有一份真实上游备份做过往返**——而这件事故意钉源码快照解决不了。

## 1. 一句话判断

这份建议的**战略层**（不做 Android 平移、保留 Ktor/SQLite/Web/桌面壳、按实体吸收而非合并分支）与本仓现状完全一致，等于复述现状；
**战术层**（先固定 `da17bb2` 快照、建夹具、跑自动化证据）把瓶颈认错了：夹具缺的是**真实产物样本**，不是**源码快照**。源码快照本仓已有更省的做法（gitignored scratch clone + 文档头钉 sha），而真实备份 zip 至今为零。

## 2. 逐条判定

| # | 建议中的断言 | 实测证据 | 判定 |
|---|---|---|---|
| 1 | 不应继续向 Android 原版平移 | 本仓无 Android 模块：全仓 `AndroidManifest.xml` 零命中；栈是 Ktor + React Web + JDK 桌面壳（`DesktopLauncher.kt`） | **成立，但无信息量**（从未平移过） |
| 2 | 已拆出阅读器、备份、规则模块 | `backup/` 8 文件 2,068 行；`rules/` 26 文件；阅读器已拆出 `ReaderBody/ReaderChrome/ReaderCatalog/content/core/interaction/notes/dict` 等 20+ 文件 | **部分成立**：`ReaderScreen.tsx` 仍 **2,491 行**（壳层），拆分未完成 |
| 3 | CCSSNE/legado 是「原版最后快照 `3.26.04271714 / da17bb2`」 | `da17bb2` 存在（2026-04-27T09:14:03Z），tag `3.26.04271714` 存在（HTTP 200）；但该仓 `master` 最新提交 **2026-08-11**，`da17bb2` 之后仍有 3.5 个月提交 | **部分失实**：「钉这个 commit」可用，「最后快照」不成立 |
| 4 | huajideshutiao/legado 维护到 2026-12-05 | 实测最后提交 2026-12-05T07:53:55Z | **成立** |
| 5 | 其余 6 仓可用 | 8 仓全部 HTTP 200；最后提交：LegadoTeam 11-01、HapeLee 12-05、Luoyacheng 08-01、hadc188 12-06、lukelzlz 12-06、Aminark 12-04 | **成立** |
| 6 | P0：备份原子性、schema 版本、SSRF、兼容夹具 | 原子性 `BackupStore.kt:72-92`（`createTempFile` + `ATOMIC_MOVE`）+ `BackupImportAtomicTest.kt`；schema 版本 `data/SchemaVersion.kt`（`pragma user_version`，每步迁移同事务）；SSRF `http/Guard.kt:177-184`、`MediaRoutes.kt:446`、`SubscriptionsRoutes.kt:71` | **已完成**（三项都有实现 + 判据） |
| 7 | 需建立「可兼容/降级/不支持」矩阵 | 已存在 4 份：`COMPATIBILITY_MATRIX.md`（132 行，981 条真实书源语料）、`ECOSYSTEM_COMPATIBILITY_AUDIT.md`（88 行）、`BACKUP_MATRIX.md`、`UPSTREAM_COMPARISON.md` | **已完成**（2026-11-14 起） |
| 8 | 不重写 Ktor、保留 JDK 桌面壳 | 现状即如此 | **成立，无动作** |
| 9 | 书籍/来源/章节/资产四层身份 | 已落地，判据 `ContentIdentityMigrationTest.kt`（含回滚与往返） | **已完成** |
| 10 | lukelzlz/legado-server 是「Kotlin/Ktor 服务端**竞品**」 | `CHANGELOG`（0.8.6 及以前）明载本仓代码最初 clone 自 `lukelzlz/legado`；该地址现 404，同作者的 `legado-server` 描述为「开源阅读（Legado）Headless 服务端与现代化 Web 客户端」 | **定性错误**：是**祖先仓**，不是第三方竞品。它的后续提交应作为「同源代码的演进对照」，不是竞品情报 |
| 11 | 不在当前工作树直接实验 | 工作树现有 12 个已改文件；另有 `legadoQ/`（30 MB 嵌套 git 仓，clean）与 `copilot-worktrees/legadoQ`（34 MB，另一 agent 的 worktree，15 处未提交）均**未 gitignore** | **这条恰好是当前真实风险**，见 §4 |

## 3. 建议没提、但本仓自己记着没做的三件事

这三条来自本仓既有审计文档，是唯一真正空着的部分：

1. **真实上游备份样本 → 端到端往返**。`ECOSYSTEM_COMPATIBILITY_AUDIT.md` §1 把备份样本标为 **无 / `NEEDS_SAMPLE`**；`BACKUP_MATRIX.md` §2.5 的「缺省值 / 未知字段 / 枚举 / 回滚」四问已经备好，但没有真实 zip 就只能停在字段级推断。这是**唯一**能被「固定快照」直接解决、且当前确实为零的缺口。
2. **`contentBatch` 金样本 + 缓存身份模型**（`研究-上游生态总报告对照-2026-12-02.md` §3 标「需样本」）。
3. **Room 表 → 本仓表逐实体四列对照**（同上，需各分支真实 schema）。

而「规则互操作夹具」并不是零：`src/test/resources/rule-golden/` 已有 6 组（`content-css`、`details-toc-json`、`login-v1-js`、`login-v2-js`、`rss-articles`、`search-css`），语料侧有 981 条真实书源（`liufuyou/read @ b148fe2`）。建议里「建立最小规则夹具」这句，落在了一个已经存在的目录上。

## 4. 建议里唯一值得立刻处理的：工作树已经脏了

- 12 个已修改文件（`AGENTS.md`、`docs/*`、`product/package.json`、`.github/workflows/contract.yml` 等）来自另一轮未收尾的改动。
- `E:\legado\legadoQ\` 是**嵌套 git 仓**（30 MB，工作区 clean），父仓未跟踪、未忽略。
- `E:\legado\copilot-worktrees\legadoQ\` 是**另一个 agent 的 worktree**（34 MB，15 处未提交）。

风险是具体的：一次 `git add -A` 就会把 64 MB 嵌套仓库写进父仓历史（本仓 `.gitignore` 里已有同类教训的注释：`/legado-releases/` 那次 225 MB 误提交）。处理方式只做无争议的一半——把两者加进 `.gitignore`，不动里面的内容；`copilot-worktrees/legadoQ` 的 15 处未提交属于别人正在做的事。

## 5. 修正后的「第一刀」

不建议照原样执行，理由与替代方案：

| 原建议 | 问题 | 替代 |
|---|---|---|
| 把 `da17bb2` 快照存进 `compat-sources/original/` | 该仓约 **41 MB**，vendoring 进 git 是永久膨胀，且与「不合并 Android 代码」自相矛盾 | 沿用本仓既有惯例：`docs/.scratch/` 下 gitignored clone + 在文档头钉 sha（`ECOSYSTEM_COMPATIBILITY_AUDIT.md` §1 已是这么做的） |
| 先建规则夹具再大改 | 规则夹具已有 6 组 + 981 条语料，边际收益低 | 先补**备份**夹具：这是唯一 `NEEDS_SAMPLE` 的硬缺口 |
| 跑出「第一组自动化证据」 | 后端 177 个测试文件、前端 1,458 项已在跑，不缺「第一组」 | 缺的是**跨实现**证据：同一份上游产物，本仓导入后再导出，与上游字段逐一对照 |

真正该做的第一刀，按性价比排序：

1. 拿一份真实 Legado 备份 zip（`Backup.zip` / `legado_backup_*.zip`），放进 `product/app/src/test/resources/backup-real/`（先确认体积，大则走 gitignored + 环境变量路径）。
2. 写 `BackupRealSampleRoundTripTest`：导入 → 导出 → 与上游 `bookSource.json` / `bookshelf.json` 逐字段 diff，差异写成断言而不是注释。
3. 把结果回填 `BACKUP_MATRIX.md` §2.5 的四张表，把 `NEEDS_SAMPLE` 换成实测值。
4. 顺手把 4 个本仓文档从未记录过的仓（CCSSNE、huajideshutiao、hadc188、Aminark）补进 `ECOSYSTEM_COMPATIBILITY_AUDIT.md` §1 基线表——其中 `hadc188/reader`（Rust/Tauri 桌面端，最后提交 2026-12-06）与「桌面产物线」最相关，值得单列。

## 6. 复现

```bash
# 外部仓库存在性与活跃度
for r in CCSSNE/legado huajideshutiao/legado LegadoTeam/legado HapeLee/legado-with-MD3 \
         Luoyacheng/legado-E hadc188/reader lukelzlz/legado-server Aminark/legado-ios; do
  curl -s "https://api.github.com/repos/$r/commits?per_page=1" | grep -m1 '"date"'
done
curl -s -o /dev/null -w "%{http_code}\n" "https://api.github.com/repos/CCSSNE/legado/git/ref/tags/3.26.04271714"

# P0 三项的实现点
grep -n "ATOMIC_MOVE" product/app/src/main/kotlin/io/legado/backup/BackupStore.kt
grep -n "pragma user_version" product/app/src/main/kotlin/io/legado/data/SchemaVersion.kt
grep -n "isPrivateIpLiteral" product/app/src/main/kotlin/io/legado/http/Guard.kt

# 已有夹具与矩阵
ls product/app/src/test/resources/rule-golden/
ls docs/engineering/audit/{COMPATIBILITY_MATRIX,ECOSYSTEM_COMPATIBILITY_AUDIT,BACKUP_MATRIX,UPSTREAM_COMPARISON}.md

# 工作树现状（嵌套仓）
git status --short | head -20
du -sh legadoQ copilot-worktrees
```
