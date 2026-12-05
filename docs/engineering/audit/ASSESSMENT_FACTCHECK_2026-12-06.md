# 外部评估事实核查（2026-12-06）

> 核查对象：一份针对本仓库的公开评估（P0/P1/P2 建议清单）。
> 核查基准：`HEAD 101272d`（2026-12-06 00:42 +0800），工作树干净。
> 方法：只取本地可复现的证据（文件、命令、git 记录）；拿不到的证据一律标「无法证实」，不靠推测补。
> 结论先行：**方向大体成立，事实层有 2 处明确错误、4 处部分失实，引用数字普遍过期。**

## 一、逐条判定

| # | 评估中的断言 | 实测证据 | 判定 |
|---|---|---|---|
| 1 | 工作流里有 `permissions: write-all` | `.github/workflows/` 7 个文件全部显式最小权限：`ci/contract/coverage/gates/version-gate` 为 `contents: read`；`docker` 为 `contents: read` + `packages: write`；`build-jar` 为 `contents: write`（发 Release 必需）。全仓 grep `write-all` 零命中 | **不成立（误判）** |
| 2 | 发布工作流应固定 Actions 到 commit SHA | 共 53 处 `uses:`：**50 处写版本标签**（`@v3`/`@v4`/`@v6`），仅 3 处写 40 位 SHA（都是 `actions/checkout@692973e…`） | **成立** |
| 3 | 缺依赖漏洞扫描 | 无 `.github/dependabot.yml`、无 CodeQL 工作流；`trivy`/`grype`/`osv-scanner`/`dependency-check`/`snyk` 全仓零命中 | **成立** |
| 4 | 缺 SBOM、签名与校验哈希 | SBOM 与签名确实没有（无 cosign/gpg/syft）；但**校验哈希已有**：`build-jar.yml:346` 生成 `SHA256SUMS` 并在 `build-jar.yml:366` 随 Release 一起发布 | **部分失实（哈希已存在）** |
| 5 | 不清楚哪些工作流发布到 Release/Docker/桌面包 | `build-jar.yml` 三资产（`legado.jar`、`legado-dist.zip`、`legadoq-desktop-*.zip`）发 GitHub Release；`docker.yml` 推镜像到 ghcr（`packages: write`）；其余 5 条只跑门禁/测试/覆盖率，无发布动作 | **不成立（分工清晰）** |
| 6 | `main` 未受保护，且只有一个长期分支 | 分支：`git branch -a` 只有 `main` 与 `origin/main`（远端枚举因网络重置失败，未能确认远端是否还有别的分支）。保护规则：`GET /repos/.../branches/main/protection` 返回 **401 Requires authentication**，本地无 `gh`，**无法证实**。间接证据：近 300 条提交 **0 个 merge commit**、提交标题无 `(#NNN)` PR 后缀 → 与「直推 main」一致，但 squash merge 也会呈现同样形状，不能据此定论 | **无法证实（间接证据倾向直推）** |
| 7 | 覆盖率只看全局百分比 | `scripts/coverage-report.mjs` 已产出「后端按包 / 后端最该补的 15 个类 / 前端按目录」并按覆盖率从低到高排序；`coverage.yml` 把摘要贴进 Job Summary 并上传 HTML。**但**：无「新变更行覆盖率」，且 `testCoverage` 显式 `ignoreFailures`、摘要步骤注明「不阻塞」，没有任何阈值门禁 | **部分失实（缺的是差异覆盖率与阈值，不是模块明细）** |
| 8 | 少数文件过大，需继续拆 | 行数与评估所引**全部不符**，见第二节。拆分纪律与路线图确实存在（`AGENTS.md` §7） | **成立（数字失实）** |
| 9 | 许可证存在三种语境 | 根 `LICENSE` = MIT；`product/LICENSE` = GPL-3.0；另有 `NOTICE.md`。`tools/verify/opensource-hygiene-check.mjs` 已在门禁里校验版权归属与 package.json 许可一致 | **成立** |
| 10 | AI 代码已移出主线 | `product/experimental/ai/` 存在，`product/experimental/README.md` 记录恢复方式；主代码不再引用 | **成立** |
| 11 | 测试数量：前端 1,347 / 后端 1,314 | 本次实跑前端 `npm --prefix product/web test` = **1,458 项 / 0 失败 / 17.5s**；后端真源 `product/docs/restructure/facts.md` §34（2026-12-05）= **1,318 项 / 176 suite**，本次未复跑 | **数字过期**（前端少算 111，后端少算 4） |
| 12 | 社区治理齐全（CONTRIBUTING/CODEOWNERS/模板） | `.github/` 下 `CONTRIBUTING.md`、`CODEOWNERS`、`CODE_OF_CONDUCT.md`、`SECURITY.md`、`SUPPORT.md`、`pull_request_template.md`、`ISSUE_TEMPLATE/`、`DISCUSSION_TEMPLATE/` 均在 | **成立** |
| 13 | 文档与事实源会漂移 | 机制上已有防护：`facts.md` 开头声明自己是唯一数字真源，其余文档按各自 commit 属历史事实。实测 `docs:api-check` = **157 条端点 / 19 组，文档一致**。（`facts.md:126` 的「161 端点」属 §5「2026-11-11 现场状态」历史小节，不是现行值） | **部分失实（已有分节日期机制，缺的是自动巡检）** |
| 14 | 最近提交活跃 | 近 30 天 **569 次提交**；`HEAD` 距核查时刻不足 10 分钟 | **成立** |

## 二、数字勘误（评估 vs 实测 `wc -l`）

| 文件 | 评估值 | 实测值 | 偏差 |
|---|---:|---:|---|
| `product/web/src/features/reader/ReaderScreen.tsx` | 2,319 | **2,491** | +172 |
| `product/app/src/main/kotlin/io/legado/rules/RuleRunner.kt` | 1,842 | **1,850** | +8 |
| `product/app/src/main/kotlin/io/legado/rules/JsSandbox.kt` | 2,066 | **2,177** | +111 |
| `product/app/src/main/kotlin/io/legado/rules/JavaPackages.kt` | 1,361 | **1,417** | +56 |
| `product/web/src/features/bookshelf/ShelfPage.tsx` | 1,240 | **975** | −265（已拆小） |
| `product/web/src/features/source-editor/SourcesPage.tsx` | 933 | **965** | +32 |

评估把 `ShelfPage` 当成「仍超 1000 行」，实际它已降到 975；反过来 `ReaderScreen` 比它说的大 172 行。说明评估用的是旧快照，不能作为拆分工期的依据。

## 三、评估没提、但实测确认存在的缺口

1. **依赖校验缺失**：无 `gradle/verification-metadata.xml`，Gradle 依赖没有哈希校验；npm 侧有 `product/web/package-lock.json` 且 CI 一律 `npm ci`（这一半是好的）。
2. **桌面包不含许可证**：`scripts/package-desktop.mjs` 只拷 jar、图标与运行时，**没有把 `LICENSE`/`NOTICE.md` 打进 zip**；`legado.jar` 内也未验证包含。
3. **发布链路无 provenance**：Docker 构建未开 `provenance`/`sbom` 参数，Release 资产无签名（`SHA256SUMS` 只防篡改传输，不证明来源）。
4. **前端测试偏静态判据**：`web/test/` 大量断言源码文本与 SSR 字符串，真正驱动浏览器交互的判据集中在 `product/tools/verify/*.mjs`（需另起服务），两者未在同一门禁里合并计量。

## 四、结论

- 评估的**三条优先建议**（固定 SHA、补依赖/产物安全扫描、继续拆大文件）方向正确，其中第 1、2 条与本仓库实测缺口吻合。
- 但它对现状的两处判断会误导决策：`write-all` 不存在（权限已最小化），`ShelfPage` 已不再是需拆分对象。
- 所有引用数字均应按 `facts.md` 现行节重取；评估里的 1,347 / 1,314 / 2,319 / 1,240 都不能直接引用。
- 真正值得先做的三件事：**① Actions 全部钉 SHA（50 处）；② 加 dependabot + 依赖校验/SBOM；③ 把 LICENSE/NOTICE 打进桌面包并给 Release 加签名**。分支保护需仓库管理员在 GitHub 网页侧确认，本地无法取证。
