# legadoQ 项目现状基线（PROJECT_BASELINE）

> 基线提交：`948eaf3`（2026-11-28，`fix(rules): restore source.ruleContent script compatibility`）
> 核验日期：2026-11-28 ｜ 方法：源码实测 + 运行时契约 + 可复现命令，不采信过期文档数字。
> 边界：`54234ae` 是本基线的祖先（运行状态提交）；工作树另有 PinnedProxy/测试/CHANGELOG 的在途改动，**不纳入本基线**。
> 基线之后的变更（**不回改本快照的数字**）：P1 已把统一内容身份 v2 迁移产品化并注册进 `SchemaVersion`（新增 `work`/`content_item`/`source_entry`/`local_asset` 四表），v3 又把 v2 按书名/作者自动归并的作品拆回独立作品（当前 `TARGET=3`）。因此下文「表数量 21 张」「BASELINE/TARGET=1」「四层身份尚未落地」均为 `948eaf3` 时的历史状态；最新口径见 `docs/DATA_ARCHITECTURE.md`。

## 0. 怎么用这份文档

这是"当前真实状态"的唯一基线，回答"仓库现在到底有什么"。它不描述规划功能（那些在 `docs/research/研究-综合规划验证与收敛方案-2026-11-28.md` 的方向部分）。所有数字附复现命令；口径冲突见 `docs/STRUCTURE.md`「文档权威映射」。

## 1. 后端实际实现

### 1.1 结构与规模

| 项 | 实测值 | 复现命令 |
| --- | --- | --- |
| Gradle 模块 | 4：`:app`、`:core:model`、`:core:ops`、`:core:data` | `cat product/settings.gradle` |
| 后端主源码 | 127 个 `.kt` | `find product/app/src/main/kotlin -name '*.kt' \| wc -l` |
| 后端测试源码 | 167 个 `.kt` | `find product/app/src/test/kotlin -name '*.kt' \| wc -l` |
| 领域包（14 个） | backup · cache · content · data · feedback · http · localbook · ops · port · reading · rules · source · subscription · tts | `find product/app/src/main/kotlin/io/legado -maxdepth 1 -type d` |
| 域路由文件 | 24 个（见 `http/`），装配点 `Routes.kt` + `RouteCatalog.kt` | `ls product/app/src/main/kotlin/io/legado/http/*.kt` |
| 端点 | 154 条 / 19 组 | `npm --prefix product run docs:api-check` |

说明：规划中的 `catalog`/`shelf`/`manga`/`media`/`network`/`tasks` 等领域**当前无独立包**；相关职责散在 `http/`（如 `MediaRoutes.kt`、`ShelfRoutes.kt`）与各领域包内。这是目标态与现状的主要差距。

### 1.2 分层与边界（已建立）

- 组合根：`AppContainer`（领域路由装配）。
- 业务收口：`ReadingRepository`（阅读域）已收口；其他域仍有 Route → DAO 直连（规划 §4.2 的治理方向）。
- 数据访问：`data/*Dao.kt`（表级扩展函数）→ `Database`（单写连接 + 读池）。见 `docs/ARCHITECTURE.md:298-300`。
- 安全闸门：`AccessTokenGate`、`SameOriginWriteGate`、`BodyLimit`、出站 SSRF（阶段 3.5 收口）。见 `docs/ARCHITECTURE.md:290-292`。

### 1.3 规则引擎

- 规则内核：`rules/`（RuleRunner、JsSandbox、Rhino ES6）。
- 兼容能力：CSS/XPath/JSONPath/JS/正则/分页；段评详情层只读（`POST /api/books/reviews`）；`ruleContent` 脚本兼容已于基线提交 `948eaf3` 修复。
- 沙箱：Java 包白名单 + 超时/内存预算；工作树另有沙箱强化在途（不纳入本基线）。

## 2. 前端实际实现

| 项 | 实测值 | 复现命令 |
| --- | --- | --- |
| 技术栈 | React 19 + Vite 8 + TypeScript 7 | `cat product/web/package.json` |
| 顶层目录 | app · components · features · i18n · lib · plugins · ui | `ls product/web/src` |
| features（6 个） | bookshelf · explore · reader · rss · settings · source-editor | `ls product/web/src/features` |
| 源码文件 | 220 个（排除 node_modules） | 见 §2 采集命令 |
| 测试目录 | `product/web/test/`（161 文件，其中 153 个 `*.test.ts`） | `find product/web/test -name '*.test.ts' \| wc -l` |
| 测试规模 | 1,188 项 / 153 文件（2026-11-28 全量，STATUS.md:7） | `docs/STATUS.md:7`、`:130` |

说明：规划目标 12 个 feature，当前 6 个；`home`/`discovery`/`manga`/`media`/`local-files`/`data-center` 尚无独立 feature。测试集中在 `web/test/`（**不在 `src/` 内**），审计时勿以 `src/**/*.test.ts` 计数。

## 3. 数据与兼容性

| 项 | 实测值 | 依据 |
| --- | --- | --- |
| 存储 | SQLite + 文件系统，单进程本地服务 | `docs/ARCHITECTURE.md` |
| 表数量 | 21 张（建表语句分散，非单文件） | `docs/engineering/audit/directory/03-DOCUMENTATION-AUDIT.md:64`；`SchemaVersion.kt:8-9` 注释 |
| 库版本 | `pragma user_version`，BASELINE/TARGET=1，有序迁移注册表 | `product/app/src/main/kotlin/io/legado/data/SchemaVersion.kt:26-40` |
| 迁移 | 需支持可回滚；当前版本体系刚建立（P0-3） | 同上 |
| 备份 | Legado 导入、六域导出、留档迁移包、WebDAV + 恢复预览 | `docs/STATUS.md:50`、README 功能表 |
| 兼容性口径 | 差异台账唯一权威，正文固定 0.2.42/2026-11-14，不随版本回改 | `product/docs/compatibility.md:3` |
| 测试语料 | 书源单元/集成/真实站点/历史回归四层；门禁 `product/tools/verify/` | `product/docs/rule-regression-guide.md` |

说明：规划 §5.1 的 Work/ContentItem/SourceEntry/LocalAsset 四层统一身份**尚未落地**。注意当前身份锚点是 **`(source_id, book_url)` 复合主键**（`Schema.kt:43-47,53-59,73-78` 等），书名/作者只是 `book_shelf` 的普通字段，**不是**标识；`alternate_sources`（JSON）仅用于封面解析（`CoverResolution.kt`），不是真正的多来源内容模型。这是最高风险改造，需先有数据架构与迁移测试。

## 4. 运行与工程治理

| 项 | 实测值 | 复现命令 / 依据 |
| --- | --- | --- |
| 运行方式 | 本地服务 + 内置 Web UI，`127.0.0.1:1234` | `npm start` → `product/start.mjs` |
| 运行态版本 | 0.3.0 / build 56 / sha=948eaf3（基线版本运行时可能仍显示 54234ae，取决于是否重启） | `curl -s http://127.0.0.1:1234/healthz` |
| 数据目录 | `product/data/legado.sqlite`（默认），支持自定义 | README、STRUCTURE.md |
| CI | `.github/workflows/`：version-gate / contract（doc-gate/structure-gate）/ ci / build-jar | `docs/STRUCTURE.md:72` |
| verify 门禁 | `product/tools/verify/`（47 个 check，见 gates-guide） | `docs/engineering/audit/directory/03-DOCUMENTATION-AUDIT.md:91` |
| 版本真源 | VERSION + build.gradle（0.3.0）+ BUILD_NUMBER（56）+ /healthz | `docs/STRUCTURE.md`「文档权威映射」 |
| 许可证 | 根 MIT / product GPL-3.0 | `LICENSE`、`README.md:96-99` |
| AI 状态 | `product/experimental/ai/`（30+ 文件），不参与编译，`/healthz ai=false` | `build.gradle:45`、`/healthz` |

## 5. 基线确认的四项核查状态

| 核查项 | 状态 | 证据 |
| --- | --- | --- |
| 后端实际实现 | 已确认 | §1，源码实测 |
| 前端实际实现 | 已确认 | §2，源码实测 |
| 数据与兼容性 | 已确认 | §3，源码 + 契约实测 |
| 运行与工程治理 | 已确认 | §4，运行时 + 文件实测 |

## 6. 已知缺口（供目标架构参考，非当前缺陷）

1. 后端 6 个规划领域无独立包（catalog/shelf/manga/media/network/tasks）。
2. 前端 6 个规划 feature 未建（home/discovery/manga/media/local-files/data-center）。
3. 统一内容身份（Work 四层）未落地。
4. Route → DAO 直连未全面收口（ReadingRepository 是先例）。
5. AI 已实现但不在编译路径，无 UI 入口。
6. 工作树有在途修复（沙箱/代理/兼容测试），未纳入基线。

## 7. 复现命令汇总

```bash
cd E:/legado
git rev-parse --short HEAD                          # 948eaf3
cat VERSION                                          # 0.3.0
cat BUILD_NUMBER                                     # 56
curl -s http://127.0.0.1:1234/healthz                # 运行态版本
curl -s http://127.0.0.1:1234/api/catalog            # 端点契约
npm --prefix product run docs:api-check              # 154 端点/19 组一致
find product/app/src/main/kotlin/io/legado -maxdepth 1 -type d
ls product/web/src/features
find product/web/test -name '*.test.ts' | wc -l      # 153
```
