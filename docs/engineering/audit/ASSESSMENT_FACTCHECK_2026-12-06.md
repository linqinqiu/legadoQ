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

## 五、交付清单（本轮实际落地的 9 个提交）与无法本地验证项

基线 `101272d` → `aafa9ef`，全部 ff-only 推到 `origin/main`，工作树干净。

| 提交 | 内容 | 判据 |
|---|---|---|
| `184bab2` | 本文档（事实核查） | 与 facts.md 现行节逐条对账 |
| `15c79c3` | 53 处 `uses:` 钉 40 位 commit SHA（带 `# vX.Y.Z`）、`dependabot.yml`、离线门禁 `action-pins-check` | 门禁 6/6；把一行改回 `@v4` 时该门禁 FAIL（负向验证） |
| `63bbedf` | jar / 桌面 zip / 镜像随附 GPL-3.0 与源码出处；门禁 `distribution-license-check` | 11/11；`legado-0.5.0-all.jar` 13,042 entries 内 `LICENSE`(35,137 B)+`NOTICE.md`(1,075 B)；`legadoq-desktop-0.5.0.zip` 60.2 MB 内 `legadoq/{LICENSE,NOTICE}.txt` |
| `5b8ac79` | 发行链路出 SBOM（syft 1.57.2，版本+sha256 写死）：jar → SPDX-2.3 28 包 / 前端 → CycloneDX 1.5 11 组件，进 Release 与 `SHA256SUMS` | 本机等价演练 + CI `5b8ac79` success |
| `a500e4c` | grype 0.122.1 扫 SBOM：`--fail-on critical --only-fixed` 拦发布 | 报表 3 条、gate 退出码 0 |
| `c8268f2` | netty 4.2.12→4.2.17、json-smart 2.5.0→2.5.2 | 漏洞 35 → 3（Critical 1 → 0）；`:app:test` 4m43s 绿 |
| `29a4734` | CI 失败时把失败用例与日志尾巴打成 `::error::` 注解 | `check-runs/{id}/annotations` 匿名可读；本地 `GITHUB_ACTIONS=true` 自测 176 个 xml |
| `26e9478` | 记下 `c8268f2` 两个 failure 的排除链与复跑全绿结论 | `29a4734` 全 workflow success |
| `aafa9ef` | 6 个发行资产挂 SLSA 来源证明（`actions/attest-build-provenance` v4.2.2） | `aafa9ef` 的 build-jar（含 release job）success |

**无法在本机验证的三类项**（各有归因，不是遗漏）：

1. **镜像内确实带着 LICENSE/NOTICE**：`docker.yml` 在 `c8268f2` 上 success，说明 `COPY LICENSE NOTICE.md /app/`
   没报错，但**没有任何判据去断言镜像里那两个文件存在**（本机无 docker，也没有 `docker run … ls` 的 CI 步）。
   要钉住得加一条「构建后 `docker run --rm <image> ls /app/NOTICE.md`」。
2. **用户侧 `gh attestation verify` 真的能过**：CI 那步 success 只证明证明已写入仓库 attestation 存储；
   本机无 `gh`，无法实跑验证命令（连 `sha256sum -c SHA256SUMS` 的整目录流程也得先下齐 6 个资产）。
   另外未认证 API 配额（60/h）当时已用尽，`/attestations/sha256:<digest>` 也没查成。
3. **分支保护现状**：`GET /repos/{owner}/{repo}/branches/main/protection` 返回 401（需认证/管理员），
   本地只能从「近 300 提交 0 merge commit、标题无 `(#N)`」间接倾向直推 main，不能当结论。

另外两项按证据**主动选择不做**：jsoup 1.18.3 → 1.23.2（`libs.versions.toml` 记着 issue #3811 的
破坏性变更禁令，且它是当前唯一 High 的来源）；gradle `verification-metadata.xml`（每次依赖变化都要重生成，
单人仓库维护成本大于收益）。

## 勘误（追加节，正文未改）

- **jsoup 那条「主动选择不做」已在同一天被反转**：提交 `0eba101` 把 jsoup 1.18.3 → 1.23.2、
  commons-lang3 3.12.0 → 3.18.0 一并升级。理由：周扫点名的 High 只有这两条来源，且实跑 `:app:test` 全绿。
  上文「破坏性变更禁令 vs 唯一 High 来源」的取舍框架仍然成立，只是结论换边（禁令记录在 `libs.versions.toml` 注释，本次人工复核后解除）。
- `gradle verification-metadata.xml` 那项**仍是「不做」**，未受本次变更影响。
