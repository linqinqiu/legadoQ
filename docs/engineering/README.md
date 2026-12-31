# docs/engineering/ — 工程审计与整改记录

> 2026-11-14 设立（目录与文件资产审计 D-18/G-5/D-23 收口）。本目录是工程过程记录，不是产品手册；
> 唯一索引入口在 [../README.md](../README.md)，目录职责登记在 [../STRUCTURE.md](../STRUCTURE.md)。

## 子目录职责

| 子目录 | 放什么 | 规则 |
|---|---|---|
| `audit/` | 只读审计快照（代码/安全/数据/兼容性/目录资产） | 每份带「审计日期 + HEAD + 性质」头；**快照不回改**，勘误以追加节写在原文件末尾 |
| `remediation/` | 整改执行记录（按轮/按项） | 也可继续用对应 preflight 报告的「执行记录」附录（如 PHASE2_PREFLIGHT §10），二选一并在报告里写明；只追加不重写 |

## 当前内容

- `audit/` 第一阶段全套 11 份（2026-11-14，HEAD 4291d30 基线）：REPOSITORY_AUDIT、ARCHITECTURE_MAP、SECURITY_THREAT_MODEL、DATA_MIGRATION_AUDIT、BACKUP_MATRIX、COMPATIBILITY_MATRIX、ECOSYSTEM_COMPATIBILITY_AUDIT、UPSTREAM_COMPARISON、TEST_COVERAGE_MAP、ROADMAP（整改阶段 2-6）、PHASE2_PREFLIGHT_REPORT（含 §10 执行记录）。
- `audit/directory/` 目录与文件资产审计 9 份（2026-11-14，HEAD 4cb78b4）：01 根目录～08 建议结构 + FINAL-REPORT。整改计划在 08 分册（阶段 A-D）。

  八份分册的全名：`01-ROOT-INVENTORY`（根目录清点）、`02-DIRECTORY-ANALYSIS`（目录分析）、
  `03-DOCUMENTATION-AUDIT`（文档审计）、`04-AI-INSTRUCTIONS-AUDIT`（AI 指令审计）、
  `05-SCRIPTS-AND-CONFIG-AUDIT`（脚本与配置审计）、`06-GIT-ASSETS-AUDIT`（git 资产审计）、
  `07-DUPLICATES-AND-ORPHANS`（重复与孤儿）、`08-RECOMMENDED-STRUCTURE`（建议结构，含阶段 A-D 整改计划）。
- `audit/ASSESSMENT_FACTCHECK_2026-12-06.md`：对外部公开评估（P0/P1/P2 建议清单）的逐条事实核查（基准 `HEAD 101272d`）：方向大体成立，但 2 处明确错误、4 处部分失实、引用数字普遍过期。
- `audit/COMPAT_DIRECTION_FACTCHECK_2026-12-06.md`：对外部「兼容基线/社区生态」方向建议的核查（基准 `HEAD 6c0151f`）：方向与现状一致，但 P0 四项里三项已完成、兼容矩阵已有 4 份；文末带同日勘误（真实备份样本已于 2026-11-27 跑过 81 项）。
- `audit/REPORT_FACTCHECK_2026-12-08.md`：对《Legado 生态与 LegadoQ 重构综合研究总报告 v2.0》的逐条核查（基准 `HEAD 7614e31`）：结构数字全对，3 处口径要改（前端 1,482→1,498、CI 红灯唯一命中项、许可证「需统一」属误判）；相关文档 6 处缺陷，3 处当批修正。
- `audit/UPSTREAM_SCHEMA_MAP.md`：上游 Room 表 → 本仓表逐表逐列对照（v75/v113/v135 三档，21/26/65 张表）：`da17bb2` 是 v75，当基线会回退 38 个版本；`bookmarks`→`book_note` 是当前成本最低的真缺口。

## 与其它过程记录的关系

- `docs/research/`：核查结论与方案取舍（快照）；`docs/sessions/`：按轮工程日志。审计轮可免 session，但审计报告必须进本目录并被 docs/README 索引。
- 新审计一律进 `audit/`，不再放 `product/docs/`（旧审计文档原地保留，有状态头）。
- 外部建议的逐条核对属研究性质，放 `docs/research/研究-*核对*.md`，不放这里。

## 其他

- `重构规格-数据层命名与结构对齐上游-2026-12-24.md` — 数据层命名与结构对齐上游的重构规格（2026-12-24）。
