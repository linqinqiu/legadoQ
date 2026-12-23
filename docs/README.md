# 文档总目录

> 这是**唯一入口**。找文档先看这里，不再在根目录或 `product/docs/` 下另建索引。
> 现行说明、产品手册、研究快照、工程日志、归档各归一处；会变的数字不抄进索引。
>
> **草稿隔离**：探索性 / 未定稿的 md 先放 `docs/.scratch/`（已 gitignore），毕业后再迁入
> `docs/research/` 或 `docs/sessions/`。禁止在 `docs/` 根或 `product/docs/` 直接散落新 md ——
> 这是防止「工作产生大量不准确文件」的唯一闸门。

## 先看这几份

| 想知道什么 | 看哪份 |
| --- | --- |
| 当前能做什么、还缺什么 | [STATUS.md](STATUS.md)（带日期的快照，数字口径以 [facts.md](../product/docs/restructure/facts.md) 为准） |
| 长期要做什么、按什么顺序 | [ROADMAP.md](ROADMAP.md)（2026-11-11 至 12 历史决策框架；执行前对照 `STATUS.md` 与当前源码复核） |
| 整体架构与模块边界 | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 接口完整清单（自动生成） | [API-REFERENCE.md](API-REFERENCE.md) |
| 这一版对用户多了什么 | [product/CHANGELOG.md](../product/CHANGELOG.md) |

## 现行说明

| 文档 | 管什么 |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 全景、分层、开书链路、数据布局、启动与安全边界 |
| [API-REFERENCE.md](API-REFERENCE.md) | 端点、同源写门、错误格式（由 `/api/catalog` 生成，不手改） |
| [STATUS.md](STATUS.md) | 当前结构、能力、已知缺口（快照） |
| [STRUCTURE.md](STRUCTURE.md) | 目录职责、文件放置规则、仓库外资产 |
| [BOOK-SOURCE-MEDIA.md](BOOK-SOURCE-MEDIA.md) | 文本 / 图片 / 音频 / 视频 / 文件的解析、代理、HLS 与限制 |
| [PERFORMANCE-MONITORING.md](PERFORMANCE-MONITORING.md) | 前端性能采集与瓶颈报告口径 |
| [DATA_ARCHITECTURE.md](DATA_ARCHITECTURE.md) | 统一内容身份（work/content_item/source_entry/local_asset）的建表、回填与归并设计，schema 真源指向 |
| [PROJECT_BASELINE.md](PROJECT_BASELINE.md) | 2026-11-28 现状基线快照（提交 `948eaf3` 时的能力/缺口/数字，之后的变化看它末尾的追记） |

## AI 研发指令体系（`docs/ai/`）

| 文档 | 管什么 |
| --- | --- |
| [ai/00-全局指令.md](ai/00-全局指令.md) | **现行**：唯一可编辑源（定位、事实来源、研发原则、安全边界、冲突升级）；根目录 `AGENTS.md` 由它生成 |
| [ai/01-权限与角色.md](ai/01-权限与角色.md) | 三个权限包（研究者 / 实施者 / 审查者）、必须人批准的动作、目录所有权、交接格式 |
| [ai/REGISTRY.md](ai/REGISTRY.md) | 指令注册表：每份指令的管辖、禁写、校验规则与复核日期 |
| [ai/spec/reader.md](ai/spec/reader.md) | 阅读器专项：红线、必跑门禁、已知坑、影响面 |
| [ai/plan/README.md](ai/plan/README.md) | **2026-12-15 规划草案，未生效**：旧体系失效分析、五层一门的总体架构、角色权限、工作流程、知识管理与冲突检测、看板协作、目录清单、迁移方案；含 3 个待用户裁决点 |

**架构决策记录**（`docs/decisions/`）：记"当时为什么这么定"，现行规则不在这里。

- [decisions/README.md](decisions/README.md) — ADR 格式与索引

## 产品手册（`product/docs/`）

**部署与兼容**

- [deploy.md](../product/docs/deploy.md) — jar / Docker / Compose / 桌面程序
- [compatibility.md](../product/docs/compatibility.md) — 书源与格式兼容性
- [reverse-proxy-source-guide.md](../product/docs/reverse-proxy-source-guide.md) — 反代书源操作手册

**AI 与扩展**

- [../product/docs/agent-api.md](../product/docs/agent-api.md) — `/api/agent/*` 历史接口说明（**已归档**：2026-11-17 移出编译路径，2026-12-21 从仓库当前树归档到仓外；当前构建不含这些端点，处置记录见 [`archive/experimental-ai-retirement-2026-12-21.md`](archive/experimental-ai-retirement-2026-12-21.md)）
- 插件系统已移除（2026-10-26）：`plugin-framework.md` 与 `plugin-development-guide.md` 已归到 [`archive/plugins/`](archive/plugins/)，两份开头都有逐项核对表，说明文中路径与端点数为什么不能照着用

**开发与验证**

- [frontend-conventions.md](../product/docs/frontend-conventions.md) — 前端命名与文件组织
- [gates-guide.md](../product/docs/gates-guide.md) — 门禁怎么跑、怎么接 CI
- [rule-regression-guide.md](../product/docs/rule-regression-guide.md) — 规则引擎改动怎么验：真实抓取重放 + 新旧 A/B（含临时夹具与口径陷阱）
- [compat-samples.md](../product/docs/compat-samples.md) — 兼容性样本仓登记：真实样本执行 / 往返测试台账（样本本体在仓外 `E:\legado-out\compat-samples\`，本文件只登记）
- [coverage-guide.md](../product/docs/coverage-guide.md) — 覆盖率怎么看、先补哪里
- [changelog-guide.md](../product/docs/changelog-guide.md) — 更新日志细则
- [../docs/development/CHANGE_AND_RELEASE_GOVERNANCE.md](development/CHANGE_AND_RELEASE_GOVERNANCE.md) — 变更识别与发行治理规范：何时发、发哪一档、为什么（怎么发看 RELEASING.md）
- [import-conflict-policy.md](../product/docs/import-conflict-policy.md) — 备份导入冲突策略（与 ImportConflictPolicyTest 同步）
- [restructure/facts.md](../product/docs/restructure/facts.md) — **实测事实源**（带命令与时间戳）
- [facts/repo.md](../product/docs/facts/repo.md) — **现行事实源**（`product/docs/facts/` 下 `repo.md` / `runtime.md` / `hotspots.md` / `gates.md`，每条带采集命令与日期；旧 `restructure/facts.md` 已冻结，只出不进）
- [restructure/backend-layering.md](../product/docs/restructure/backend-layering.md) — 后端分层
- [restructure/frontend-host.md](../product/docs/restructure/frontend-host.md) — 前端宿主拆分
- [restructure/root-split.md](../product/docs/restructure/root-split.md) — 仓库根拆分
- [restructure/r1-reader-position-architecture.md](../product/docs/restructure/r1-reader-position-architecture.md) — 阅读位置体系重构（R1 设计稿：章节级 PositionRegistry，含已核实缺陷清单，本文不改代码）
- [architecture-audit.md](../product/docs/architecture-audit.md) — 架构审计
- [rules-sandbox-audit.md](../product/docs/rules-sandbox-audit.md) — 规则沙箱审计
- [rule-processor-migration-plan.md](../product/docs/rule-processor-migration-plan.md) — 规则处理器迁移计划

**产品说明**

- [功能说明.md](../product/docs/功能说明.md)
- [待定功能.md](../product/docs/待定功能.md)

## 研究与决策（`docs/research/`）

完整索引见 [research/README.md](research/README.md)。最近研究记录与仍在推进的路线见研究索引；
`研究-阅读器拆分续-下一步`、`研究-0.2.37-成果核查与下一步` 等旧文档是历史快照，不代表当前版本状态。

> 研究文档是**当时快照**：数字、路径、结论都按写作时记，不随代码回改；引用现行数字时用 facts.md。

## 界面设计（`docs/design/`）

- [design/UI-V4.md](design/UI-V4.md) — 外壳统一层：设计来源与许可证、尺度令牌、八条规则，以及按 computed style 收口的实测记录

## 工程日志（`docs/sessions/`）

按日期一轮一份，记「为什么这样做、量到了什么、判据是什么」。命名与骨架见
[sessions/README.md](sessions/README.md)。用户可见的变化不写在这里，写 CHANGELOG。

## 工程审计与整改（`docs/engineering/`）

- [engineering/README.md](engineering/README.md) — 子目录职责与放置规则
- [engineering/audit/](engineering/audit/) — 只读审计快照：第一阶段全套 11 份（REPOSITORY_AUDIT、SECURITY_THREAT_MODEL、DATA_MIGRATION_AUDIT、BACKUP_MATRIX、COMPATIBILITY_MATRIX、ECOSYSTEM_COMPATIBILITY_AUDIT 等）+ [directory/](engineering/audit/directory/) 目录与文件资产审计 9 份（2026-11-14）+ [PROJECT_STATUS_AUDIT_2026-12-09.md](engineering/audit/PROJECT_STATUS_AUDIT_2026-12-09.md)（现状与问题审计 V1.0：规模实跑、阅读器/书源链路取证、文档漂移更正）
- **当前执行计划** = [engineering/audit/ROADMAP.md](engineering/audit/ROADMAP.md)（整改阶段 2-6）+ [PHASE2_PREFLIGHT_REPORT.md](engineering/audit/PHASE2_PREFLIGHT_REPORT.md) §10 执行记录；与 [ROADMAP.md](ROADMAP.md)（产品长期框架）是有意分层，互不替代
- 审计报告一律进 `engineering/audit/`，不再放 `product/docs/`；快照不回改，勘误以追加节形式写在原文件末尾

## 归档（`docs/archive/`）

- [archive/README.md](archive/README.md) — 完整清单
- `reader-redesign-history.md` — 阅读器改造史（旧 7 份合并）
- `delivery-2026-10-19.md` — 2026-10-19 交付三件套（旧 3 份合并）
- `研究-书源规则引擎.md` / `研究-界面与AI借鉴.md` — 早期调研（旧 9 份合并为 2 份）
- `CHANGELOG-0.8.6及以前.md` / `RESEARCH-NOTES.md` / `version-log-governance.md` — 旧日志、研究笔记与版本治理史

## 根级元文档

根目录只放仓库级元信息，不放研究与日志：

- [README.md](../README.md) — 项目介绍与上手
- [AGENTS.md](archive/AGENTS-2026-12-14.md) — AI 规则文档（2026-12-14 起全部作废，仅留档；同目录另有 `CLAUDE.md` / `GEMINI.md` / `.cursorrules` / `protocol-template.md` 归档副本）
- [CHANGELOG.md](../CHANGELOG.md) — 指向 `product/CHANGELOG.md`
- [RELEASES.md](../RELEASES.md) / [RELEASING.md](../RELEASING.md) — 发布记录与流程
- [NOTICE.md](../NOTICE.md) — 第三方与参照项目声明
- [product/README.md](../product/README.md) / [product/CONTRIBUTING.md](../product/CONTRIBUTING.md) / [product/SECURITY.md](../product/SECURITY.md)

## 事实口径（防止文档再飘）

| 问题 | 唯一来源 |
| --- | --- |
| 版本号 | `product/app/build.gradle` 的 `version`（`version:check` 校验版本抄本） |
| 端点数量与分组 | `GET /api/catalog`；[API-REFERENCE.md](API-REFERENCE.md) 由它生成 |
| 代码规模、测试数、覆盖率 | [restructure/facts.md](../product/docs/restructure/facts.md)（必须带命令与时间戳） |
| 用户可见变化 | [product/CHANGELOG.md](../product/CHANGELOG.md) |
| 工程决策与量测过程 | `docs/sessions/` |
| 研究结论与方案取舍 | `docs/research/`（快照，不追改） |

文档冲突时的优先级：`product/CHANGELOG.md` > `docs/{ARCHITECTURE,STRUCTURE,API-REFERENCE}.md`
> `product/docs/restructure/facts.md`。

## 放置规则

- 新研究写 `docs/research/研究-<主题>.md`；一轮工程记录写 `docs/sessions/YYYY-MM-DD-<主题>.md`。
- 产品操作手册写 `product/docs/`；根目录只新增仓库级元文档。
- 不在文档里复制会变的测试数、端点数和版本号，改为链接上述事实源。
- 旧快照不回改数字；结论变了就新开一份，并在开头注明承接关系。
