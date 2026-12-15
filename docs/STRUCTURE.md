# 项目目录规划

## 原则

> 仓库可整体移动到任意盘符：代码与脚本只用相对路径；下表中的 `<仓库外>`、`<备份目录>` 只是示例占位。

1. **单一产品**：能跑的产品在 `product/` 子目录（与本仓库同一 git 仓）。
2. **只写现有功能**：文档只描述 1234 当前具备的能力，不写规划中的功能。
3. **根目录只放入口**：README、LICENSE、NOTICE、VERSION、package.json、启动脚本、总览文档。
4. **产物出库**：发布包、上游参照、历史资料放在仓库外（统一在 `<仓库外>/legado-out/`）。
5. **运行数据不入库**：数据库、封面、日志、浏览器配置、构建产物一律忽略。

## 单一仓（2026-10-25 重组后）

整个项目是一个 git 仓：`E:\legado`。`product/` 是**产品本体**（Kotlin/Ktor 后端 + 内置 Web UI + 测试 + 工具），`docs/` 是**文档/编排层**（本 README、API 参考、目录规划、版本治理），`scripts/` 是启停包装，`product/` 与外层共享同一个 git 历史。旧的"外层 + 内层两层嵌套仓库"已归档到 `E:\legado-archive\`（其 `.git` 设为只读），如需旧提交用归档的历史。

## 目录职责

| 路径 | 放什么 | 不放什么 |
|---|---|---|
| `product/` | 后端源码、内置 UI、后端文档、测试、工具 | 旧前端、旧内嵌模式 |
| `product/app/` | Kotlin/Ktor 源码与资源 | 前端代码 |
| `product/core/` | 无业务依赖的基础模块：`model`（纯 DTO）、`ops`（出站网络与指标）、`data`（SQLite 引擎/建表/快照） | 业务 DAO 与版本迁移（留 `app`）、路由 |
| `product/gradle/` | Gradle wrapper 与版本目录（`libs.versions.toml`） | 依赖升级的手工改动（走 dependabot） |
| `product/.githooks/` | 仓库内提交的 git 钩子（`npm --prefix product run hooks:install` 装进 `.git/hooks`） | 任何 CI 才该做的强制校验（钩子可被绕过） |
| `product/web/` | 内置 Web UI 源码与测试 | 独立前端实验 |
| `product/experimental/` | 试验型代码（当前 `ai/`，2026-11-17 从 `app/src/main/kotlin/io/legado/ai/` 与测试目录整体挪入）**不参与编译与打包**；放置与恢复规则见其 README | 任何被构建引用的源码、需要出包的东西 |
| `product/extensions/` | 浏览器扩展（当前 `chrome/`：Cookie 同步），随仓库分发但不参与构建 | 后端/前端源码 |
| `product/examples/` | 已废弃的示例插件（`plugin-hello`，机制 2026-10-26 移除，仅为历史链接保留） | 任何被构建引用的源码 |
| `product/plugins/` | 已废弃的插件投放目录说明（装载机制已整删，目录本身不再被读取） | 新扩展点设计（走 `docs/research/`） |
| `product/data/` · `product/app/data/` | 运行数据库、封面、本地书、浏览器配置 | 任何需要提交的文件 |
| `docs/` | 总览、API 参考、目录规划、研究快照、工程日志、唯一索引 | 产品操作手册（在 `product/docs/`）、构建产物 |
| `docs/ai/` | AI 研发指令体系：全局指令（唯一权威）、权限与角色、专项指令、指令注册表；`ai/plan/` 为 2026-12-15 规划草案（未生效） | 产品代码说明、研究快照、任务状态（走 `docs/STATUS.md` 与看板） |
| `docs/decisions/` | 架构决策记录（ADR）：一条决策一个文件，记"当时为什么这么定"，只追加、被取代时双向链接 | 现行规则（在 `docs/ai/`）、任务状态（走看板） |
| `product/docs/facts/` | 现行事实源（repo / runtime / hotspots / gates）：每条带采集命令与日期，过 30 天视为待复核 | 历史快照（`product/docs/restructure/facts.md` 已冻结）、研究结论 |
| `docs/engineering/` | 工程审计快照（audit/）与整改执行记录（remediation/）；放置规则见其 README | 产品手册、研究快照 |
| `docs/development/` | 工程治理规范（变更识别→影响评估→发行范围→版本号决策） | 发行操作流程（在 `RELEASING.md`）、发布记录（在 `RELEASES.md`） |
| `docs/refactor/` | 2026-12-07 起「大改优化」每一刀的施工记录（红基线 / 根因 / 上游借鉴 / 判据 / 遗留）与总方案；放置规则见其 README | 跨多个刀的轮次记录（走 `docs/sessions/`）、方案取舍（走 `docs/research/`）、用户可见变化（走 `product/CHANGELOG.md`） |
| `docs/design/` | 界面层设计与规则：来源与许可证结论、尺度令牌、可量测的规则与反例 | 具体实现（在 `product/web/src/styles/`）、用户可见变化（走 `product/CHANGELOG.md`） |
| `docs/research/ecosystem/` | 生态研究总档案 V1.0（2026-12-09 起）：跨上游的谱系/项目台账 CSV 与整理盘点；证据等级 E1–E5、30 天过期口径与 R01–R08 覆盖表见其 README | 本仓单子系统专题（仍留 `docs/research/`）、单轮工程记录（走 `docs/sessions/`） |
| `docs/.scratch/` | 未定稿草稿 md 与分析脚本（gitignored，毕业迁 research/sessions） | 上游克隆与大语料（放仓库外 refs）、任何需提交的文件 |
| `scripts/` | `start` / `stop` 包装，委托 `product` | 旧内嵌模式启动脚本 |
| `product/logs/` | 1234 运行日志 | 需要提交的文件 |

> **库内轻量归档例外**：`docs/archive/` 是原则 4「历史资料出库」的例外——体积小（<1MB）、仍按禁读区对待（原 `AGENTS.md` 已作废归档，口径保留），允许留在库内；大体量历史资料仍按原则 4 放仓库外 `legado-out/assets/archive`。

## 仓库外目录（统一在 `<仓库外>/legado-out/` 下）

| 路径 | 内容 |
|---|---|
| `<仓库外>/legado-out/assets/refs` | 上游参照资料（含 gedoor 原版、corpus） |
| `<仓库外>/legado-out/assets/archive` | 历史文档、旧框架资料、旧版本文档 |
| `<仓库外>/legado-out/assets/probe` | 探针数据 |
| `<仓库外>/legado-out/assets/legacy-archive` | 旧前端与内嵌模式 |
| `<仓库外>/legado-out/upstream` | HapeLee/legado-with-MD3 参照浅克隆 |
| `<备份目录>/qingyue-2026-10-19` | v0.1.0 旧包与清理备份 |

> 2026-12-15 起研发看板独立为**仓外仓** `<仓库外>/devhub`（不在 `legado-out` 内）：从本仓 `devhub/` 迁出，独立构建、独立数据、端口 1235；任务/证据/风险/决策只存指针，正文仍以本仓 git 为准。

> 2026-10-25 已清理的旧物（不再存在，勿再引用）：`legado-out` 外的旧发布包 `release-v0.8.1`/`qingyue-dist-v0.8.2`、旧构建 `assets/dist/qingyue-0.8.1`、`refs/md3`（与 `upstream` 重复的副本）。

## 新增文件放哪里

- 后端功能 → `product/app/src/...`
- 内置 UI → `product/web/src/...`
- 产品操作手册（部署 / 兼容 / 门禁等） → `product/docs/`
- 总览/API/目录说明 → `docs/`
- 研究结论与方案取舍 → `docs/research/研究-<主题>.md`
- AI 指令 / 权限 / 专项规范 → `docs/ai/`（规划与迁移见 `docs/ai/plan/`）
- 一轮工程记录 → `docs/sessions/YYYY-MM-DD-<主题>.md`
- 审计报告（只读快照） → `docs/engineering/audit/`；整改执行记录 → `docs/engineering/remediation/` 或对应 preflight 报告的执行记录附录
- 发布包 → 仓库外 `<仓库外>/legado-out/`（或按发布流程另指）
- 临时脚本 → `product/tmp/`（已忽略）或仓库外

## 禁止事项

- 不写、不保留 1234 没有的功能说明。
- 不在根目录新建第二套前端或第二套后端。
- 不把 `release/`、`refs/`、数据库、JRE、node_modules 加回 git。
- 不手工改 `product/app/build/libs/` 里的 jar 而不重新构建。
- 不执行 `git clean -fd` / `git reset --hard`；要清本地可再生产物用 `scripts/clean-local.sh`（Windows 用 `scripts/clean-local.cmd`）——它只删 gitignored 产物、过期 worktree 只删工作目录（保留分支 ref），且**绝不碰 `product/data`（书库）与仓库外的 `E:\legado-out\`（发行产物/备份出库根目录）**。

## 版本与入口

- 版本唯一来源：`product/app/build.gradle` 的 `version`。
- 产品入口：`npm start` 或 `scripts/start.cmd` / `scripts/start.sh`（经 `--prefix product` 转发到 `product/`）。
- 停止：`npm run stop` 或 `scripts/stop.*`。
- CI：门禁在根 `.github/workflows/`（版本治理 `version-gate.yml`、文档契约 `contract.yml` 含 `doc-gate`/`structure-gate`、构建 `ci.yml`/`build-jar.yml` 等）；路径按统一仓标定（`product/app`、`product/web`、`product/scripts`、`product/tools`）。

## 文档权威映射（事实唯一真源）

>  purpose：防止同一事实在多份文档里各写一份、彼此漂移。查数字/口径时按下表取唯一真源，其他文档只引用、不复述。历史快照（带过期横幅的 `docs/archive/`、`docs/engineering/audit/` 快照）中的旧数字不算冲突源，不回改。

| 事实类别 | 唯一真源 | 复现命令 / 入口 | 其他文档的处理 |
| --- | --- | --- | --- |
| 对外版本 | `VERSION` + `product/app/build.gradle` 的 `version` | `cat VERSION`；`grep version product/app/build.gradle` | `README`/`API-REFERENCE` 头部引用，不单独定义 |
| 内部构建号 | `BUILD_NUMBER` | `cat BUILD_NUMBER` | 同上 |
| 运行版本 | `/healthz` 的 `version`/`build`/`sha` | `curl -s http://127.0.0.1:1234/healthz` | 运行态以此为准，与文件版本可能不同步（发布窗口） |
| 端点数与分组 | `product/app/src/main/resources/agent-api.json` 的 `endpoints`/`count`（= `/api/catalog` 吐出的契约） | `npm --prefix product run docs:api-check`；`curl -s http://127.0.0.1:1234/api/catalog` | `API-REFERENCE.md` 由 `product/scripts/gen-api-reference.mjs` 生成，**禁止手改**；`STATUS`§2.2、`README` 引用生成结果 |
| 认证 / 访问口径 | `agent-api.json` 的 `howToConnect.auth` | 见 `API-REFERENCE.md`「连接」段（生成器直读该字段） | 生成器 :73 用 `${doc.howToConnect.auth}`，不再硬编码；`README`「访问令牌」段须与此一致 |
| 兼容性差异口径 | `product/docs/compatibility.md` + 差异台账 | 该文件正文；语料快照见 `docs/engineering/audit/COMPATIBILITY_MATRIX.md` | 正文口径有意固定在核对日（如 0.2.42/2026-11-14），版本号更新不回改口径 |
| 安全边界 | `docs/engineering/audit/SECURITY_THREAT_MODEL.md` | 该文件 | 安全策略以此为准，`ARCHITECTURE`/`README` 引用 |
| 书源规则回归 | `product/docs/rule-regression-guide.md` + `product/tools/verify/` 门禁 | 门禁脚本 | 规则语义差异记录在此，不散落在研究快照 |
| 模块 / 目录职责 | 本文件（`docs/STRUCTURE.md`） | 上文「目录职责」表 | 新增文件位置按「新增文件放哪里」判定 |

维护规则：改动上述任一类事实时，**先改真源，再重生成/同步引用方**；不得反向——在引用方改数字而不动真源。生成器 / 门禁报错时，以真源为准修引用方。
