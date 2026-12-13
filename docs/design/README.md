# docs/design —— 设计 / 原型轨

> 本目录放**面向本仓的设计与验收**：架构事实地图、协议草案、可评审原型、像素级审计。
> 与 `docs/research/ecosystem/` 的分工：那边记**外部项目是什么、有什么**（带 `as_of` 的事实库），
> 这里记**我们该长什么样、怎么验**。机制层的「上游怎么跑、能不能搬」在
> [`docs/research/ecosystem/00-master/`](../research/ecosystem/00-master/README.md)。

## 索引（补登，可按各子目录 README 细化）

| 文件 | 内容 | 状态 |
| --- | --- | --- |
| [`g1-reading-state/MORNING-2026-12-11.md`](g1-reading-state/MORNING-2026-12-11.md) | 夜间自主工作报告：A-lite 复跑、G1-02-B 计划与参考实现、G1-03 研究卡、门禁与待拍板事项 | 正式资料，未提交 |
| [`g0-architecture-map/G0-01-architecture-map-2026-12-10.md`](g0-architecture-map/G0-01-architecture-map-2026-12-10.md) | 本仓 `@a043f06` 架构事实地图：4 个 Gradle 模块、入口、数据流（只读取证） | 快照，未提交 |
| [`g1-reading-state/G1-02-reading-state-protocol-2026-12-10.md`](g1-reading-state/G1-02-reading-state-protocol-2026-12-10.md) | 阅读状态协议 v0.1：已有逻辑位置模型 + 5 个协议级缺口 F1–F5 | 草案，未提交 |
| [`g1-reading-state/G1-02-A-a-lite-task-2026-12-10.md`](g1-reading-state/G1-02-A-a-lite-task-2026-12-10.md) | A-lite 任务定义：checksum 不匹配→段落序号夹取→段首；7 条单测 + 1 条浏览器判据 | 任务定义，未提交 |
| [`g1-reading-state/G1-02-A-implementation-2026-12-10.md`](g1-reading-state/G1-02-A-implementation-2026-12-10.md) | A-lite 实施记录：纯函数只出 `anchorIndex`，消费端用当前 `starts` 解析；13 条单测 + 浏览器场景 19 | 实施，未提交 |
| [`g1-reading-state/G1-02-audit-2026-12-11.md`](g1-reading-state/G1-02-audit-2026-12-11.md) | G1-02 只读审计：源码追踪 + 真函数探针 + 测试对账，列出缺口与切片 | 审计，未提交 |
| [`g1-reading-state/G1-02-B-research-task-2026-12-11.md`](g1-reading-state/G1-02-B-research-task-2026-12-11.md) | G1-02-B v1.2：内容/变换/位置三层身份、UTF-16 坐标实测、B-1 编码与 F1–F4 收口 | 研究，未提交 |
| [`g1-reading-state/G1-02-B-ADR-2026-12-11.md`](g1-reading-state/G1-02-B-ADR-2026-12-11.md) | G1-02-B ADR-01–08：B-1 定案、v2 格式/严格解析、legacy 只读、B-T13 降级、G1-03 拆分 | 决策，未提交 |
| [`g1-reading-state/G1-02-B-implementation-plan-2026-12-11.md`](g1-reading-state/G1-02-B-implementation-plan-2026-12-11.md) | G1-02-B 实施计划：同步 SHA-256、P1–P5 任务包、T 矩阵与提级阈值、回滚/验收门禁；P1–P5 已落地（§11–§20） | 计划，P1–P5 已交付，未提交 |
| [`g1-reading-state/G1-03-progress-reliability-2026-12-11.md`](g1-reading-state/G1-03-progress-reliability-2026-12-11.md) | G1-03 研究卡：多端 LWW 覆盖、离线补发、旧客户端混合写、updatedAt 可信度与实验设计 | 研究，未提交 |
| [`g1-reading-state/G1-03-proposal-2026-12-11.md`](g1-reading-state/G1-03-proposal-2026-12-11.md) | G1-03 方案：先 A 观测后 B `position_epoch` 乐观锁；后端 P1+前端 P2 已实现（工作树），含 If-Match 发送与 409 重试；待全量回归与真机观察 | 方案，未提交 |
| [`g1-reading-state/G1-02-audit-2026-12-11.md`](g1-reading-state/G1-02-audit-2026-12-11.md) | G1-02 审计报告：状态所有权/主链路、AUD-01–AUD-12 风险清单、锚点降级链与坐标实测、F01–F21 矩阵、7 个最小切片与决策建议（阻断项：续读按序号而非章节 URL） | 审计，未提交 |
| [`g1-reading-state/附-R14-段落指纹研究卡-2026-12-11.md`](g1-reading-state/附-R14-段落指纹研究卡-2026-12-11.md) | 协议 v2 草案：段落指纹纠 Δ段、备份不携带的取舍、8 条判据；参考实现 `reference/paragraphFingerprint.ts` + 11 条测试（实测把「首尾 12 字」改成整段归一哈希） | 研究卡 + 参考实现 |
| [`g1-reading-state/reference/`](g1-reading-state/reference/contentIdentity.ts) | G1-02-B 参考实现（非产品代码）：同步 `sha256_128`、身份编码/解析/决策矩阵 + 8 条 node:test | 参考，未提交 |
| [`reader-desktop-v0.1/README.md`](reader-desktop-v0.1/README.md) | 桌面端阅读器视觉原型 v0.4.1：16 场景 / 11 皮肤 / 4 材质 / 4 档窗口；可运行 `prototype-v0.4.html`，评审包 `reader-v0.4-review.html` | 原型 |
| [`reader-desktop-v0.1/BASELINE.md`](reader-desktop-v0.1/BASELINE.md) | 桌面端重构现状基线（阶段 0）：`@142598a` 的工作区状态与不可覆盖清单 | 基线 |
| [`reader-desktop-v0.1/IMPLEMENTATION-PLAN-2026-12-12.md`](reader-desktop-v0.1/IMPLEMENTATION-PLAN-2026-12-12.md) | 原型→产品落地计划：令牌 12→12 映射、组件落点、四刀（令牌/外壳/抽屉/面板）、可机判判据与回归红线、回滚开关 `data-reader-ui`；§3 已于 `32f6611` 对账，B1–B5（含密度开关与桌面默认启用）已落地于 `ba82e8e` | 计划 |
| [`reader-desktop-v0.1/AUDIT-R1-reader-desktop-2026-12-10.md`](reader-desktop-v0.1/AUDIT-R1-reader-desktop-2026-12-10.md) | 阅读器桌面化 R1 审计 | 审计 |
| [`reader-desktop-v0.1/RESEARCH-themes-2026-12-10.md`](reader-desktop-v0.1/RESEARCH-themes-2026-12-10.md) | 主题体系外部参考研究（Koodo / Readest 等） | 研究 |
| [`UI-V4.md`](UI-V4.md) | UI v4 规格 | 规格 |
| `reader-desktop-v0.1/shots/` | 原型场景截图（PNG，非文档） | 素材 |

## 纪律

- 本目录**不进构建**，原型是评审材料，不是产品代码。
- 引用的行号与数字以当时基线为准（`BASELINE.md` / 各文档首段），不随 HEAD 更新。
- 新增文档后回来补本索引（文档卫生门禁按文件名匹配索引）。
