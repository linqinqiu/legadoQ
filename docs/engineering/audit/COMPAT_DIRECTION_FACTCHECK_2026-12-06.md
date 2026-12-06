# 外部「兼容基线」方向建议事实核查（2026-12-06）

> 核查对象：一份针对本仓的外部方向建议（主张把 legadoQ 重定位为「Legado 兼容的本地阅读网关」，附 8 个社区仓资源表、5 个改造切点、P0/P1/P2 优先级）。
> 核查基准：`HEAD 6c0151f`（2026-12-06 21:49 +0800）；工作树**不干净**（12 个已改文件 + 2 个未跟踪整仓副本），详见 §4。
> 方法：仓库内证据取 `文件:行`，外部仓库取 GitHub API 实测（`api.github.com/repos/...`），拿不到的一律标「无法证实」。
> 结论先行：**方向没有争议，但它把已经做完的事写成了待办**。P0 四项里三项早已落地并有判据；「兼容矩阵」也已存在 4 份。真正没做的只有一件事：**表/列级的实体对照**——而这件事钉源码快照解决不了，得读上游 schema（已补：`UPSTREAM_SCHEMA_MAP.md`）。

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

> **勘误（同日 23:20 复核）**：本节初稿把「真实上游备份样本」写成零缺口，**错了**。
> `product/tools/verify/out/backup-real-sample/result.json` 记录 2026-11-27 23:28 已用一份 7,160,414 字节的
> 真实备份跑完 **81 项**隔离验收（指纹 `4ebe8748…40c8`，原包未变）；`facts.md` §24 与 `docs/STATUS.md:142` 均有记录。
> `ECOSYSTEM_COMPATIBILITY_AUDIT.md` §1 的「备份样本：无」是 2026-11-14 的快照，已过期——按本仓纪律该文只追加勘误，不回改。

真正空着的只剩两条：

1. **`contentBatch` 金样本 + 缓存身份模型**（`研究-上游生态总报告对照-2026-12-02.md` §3 标「需样本」）。
2. **Room 表 → 本仓表逐实体四列对照**。本文初稿判断它「需各分支真实 schema」也不准确：上游每个分支都把
   Room schema 导出成 JSON 提交在仓里（`app/schemas/io.legado.app.data.AppDatabase/<version>.json`），
   拉三个文件就能做，不需要 clone 整仓、也不需要用户样本。**已在同日补出**：`UPSTREAM_SCHEMA_MAP.md`
   （v75 / v113 / v135 三档，21 / 26 / 65 张表）。

而「规则互操作夹具」并不是零：`src/test/resources/rule-golden/` 已有 6 组（`content-css`、`details-toc-json`、`login-v1-js`、`login-v2-js`、`rss-articles`、`search-css`），语料侧有 981 条真实书源（`liufuyou/read @ b148fe2`）。建议里「建立最小规则夹具」这句，落在了一个已经存在的目录上。

## 4. 工作树脏乱（已于同日收尾）

写这份核查时工作树有 12 个已改文件 + 2 个未跟踪整仓副本：

- `E:\legado\legadoQ\` 是**嵌套 git 仓**（30 MB，工作区 clean），父仓未跟踪、未忽略。
- `E:\legado\copilot-worktrees\legadoQ\` 是**另一个 agent 的 worktree**（34 MB，15 处未提交）。

风险是具体的：一次 `git add -A` 就会把 64 MB 嵌套仓库写进父仓历史（本仓 `.gitignore` 里已有同类教训的注释：`/legado-releases/` 那次 225 MB 误提交）。

收尾结果（2026-12-06 23:1x）：两者已进 `.gitignore`（内容未动，`copilot-worktrees/legadoQ` 的 15 处未提交仍属他人工作）；
12 个已改文件属于一份完整的「文档卫生门禁」改动（`396f48c`），连同 26 份索引缺口一并提交；根目录 7 个一次性 log
移入 `product/tmp/root-logs-20261206/`（gitignored）。工作树现已干净。

## 5. 修正后的「第一刀」

不建议照原样执行，理由与替代方案：

| 原建议 | 问题 | 替代 |
|---|---|---|
| 把 `da17bb2` 快照存进 `compat-sources/original/` | 该仓约 **41 MB**，vendoring 进 git 是永久膨胀；更关键的是它是 **Room v75**，比本仓现役语义基线 v113 还老 38 个版本（见 `UPSTREAM_SCHEMA_MAP.md` §1） | 不 vendor；上游每个分支都把 schema 导成 JSON 提交在仓里，按需拉那三个文件即可 |
| 先建规则夹具再大改 | 规则夹具已有 6 组 + 981 条语料，边际收益低 | 已存在的 `verify:backup-real-sample`（81 项，2026-11-27 跑过）覆盖了备份端到端 |
| 跑出「第一组自动化证据」 | 后端 177 个测试文件、前端 1,458 项已在跑，不缺「第一组」 | 缺的是**表/列级**证据：上游 Room 表 → 本仓表，已补 `UPSTREAM_SCHEMA_MAP.md` |

真正该做的第一刀，按性价比排序（已按 2026-12-06 复核结果改写）：

1. ~~拿一份真实备份样本~~ → **已有**（2026-11-27，81 项，指纹 `4ebe8748…40c8`）。这一步不用再做。
2. ~~写 `BackupRealSampleRoundTripTest`~~ → 等价物已存在：`product/tools/verify/backup-real-sample-check.mjs`
   （隔离三库、六域往返、留档逐字节哈希、重复导入复用）。它要的是**样本路径参数**，不是新测试。
3. **把 `bookmarks` → `book_note` 的映射补上**（`UPSTREAM_SCHEMA_MAP.md` §6 第 2 条）：表结构已能承载
   （`bookmark`/`excerpt`/`start_offset` 都在），只差导入器一段映射，是当前成本最低的真缺口。
4. 把 4 个本仓文档从未记录过的仓（CCSSNE、huajideshutiao、hadc188、Aminark）补进
   `ECOSYSTEM_COMPATIBILITY_AUDIT.md` §1 基线表——其中 `hadc188/reader`（Rust/Tauri 桌面端，最后提交
   2026-12-06）与「桌面产物线」最相关，值得单列。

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
