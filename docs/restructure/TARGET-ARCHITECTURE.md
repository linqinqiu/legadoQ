# TARGET-ARCHITECTURE：新仓库目标结构与模块边界（G3）

**时间：** 2026-12-29
**依据：** 05 路线决策（路线 B）、06 目标工程结构、PROJECT-AUDIT、UPSTREAM-RESEARCH、UPSTREAM-SOURCE-MAP。
**工作目录：** `D:\legado`（任务书改定；原 05 所写 `E:\legadoq-next` 作废）。**形态：** 保留现有 `product/` 四模块 + `web` 的骨架，不重写；**不为未来 Android 预建框架**。

## 1. 实际目录（as-built，2026-12-29 从 D:\legado git 索引核出）

```
D:\legado\                          Git 仓库，main = b5ad38ae 线（+ 统筹 G0/G3 文档提交 + 另一会话 WIP）
  product/                          Kotlin/Ktor 单仓主体（GPL-3.0-or-later；product/LICENSE）
    app/                            Ktor Netty 入口（io.legado.ApplicationKt，127.0.0.1:1234）、HTTP 路由、用例编排、桌面服务进程
    core/
      model/                        领域模型/契约（Book, BookSource, ReadingProgress, BackupModels…，kotlinx.serialization）
      data/                         SQLite schema、连接、事务（唯一数据写入口：Schema.kt / SchemaVersion / Migration）
      ops/                          业务：规则执行、书源抓取、缓存、RSS、备份、TTS 等（RuleRunner/JsSandbox/解析器等）
    web/                            React 19 + TypeScript + Vite（src/features/* 按域、src/lib/api 按域拆分、plugins/reading-log 等）
    tools/                          验证脚本、fixture、审计（111 文件）
    scripts/                        构建/打包脚本（bootstrap、build-web、build-portable、release、doctor…）
    docs/                           模块内说明（23 文件）
    gradle/ gradle.properties settings.gradle（include :app :core:model :core:ops :core:data）
    build.gradle package.json start/stop.* compose.yml Dockerfile
  docs/                             文档（现有 339 tracked，G4 重建最小集，见 08）
    restructure/                    本重整交付物（G0-BASELINE、EXECUTION-LOG、TARGET-ARCHITECTURE、MIGRATION-MAP、NEXT-STEPS、三份研究）
  scripts/                          根级发布/启动脚本（release.mjs、version.mjs、gen-agent-api 等 10 件）
  .github/                          CI（25 文件）
  README.md CHANGELOG.md RELEASING.md RELEASES.md NOTICE.md LICENSE VERSION BUILD_NUMBER package.json
  （不入库）research/ srv/ server_tree_head.txt  ← 研究/临时物，不进基线（见 MIGRATION-MAP）
  （G4 才建）third_party/provenance/              ← 上游锁文件 + NOTICE + 许可文本（G1/G2 通过后启用）
```

## 2. 模块职责与依赖（维持现状边界，不加空壳）

| 模块 | 职责 | 依赖 | 上游关系 | 验证 | 单一负责人 |
|---|---|---|---|---|---|
| `product/app` | Ktor 入口、HTTP 路由（BookshelfRoutes 等）、应用用例、启动 | → core:ops → core:model/data | 保留当前；MD3 的 KtorServer 仅参考，不替换 | 干净构建、启动、API 合同测试、打包冒烟 | 集成负责人 |
| `product/core:model` | 领域实体/JSON 契约；上游语义落点 | 无 | **兼容实现**：按 LegadoTeam 语义（entities 字段、规则 JSON 默认值）校对，不搬 Room 实体 | 字段/JSON 契约测试、备份往返 | 数据协调人 |
| `product/core:data` | SQLite 26 业务表 schema、迁移（v6→v7 在途）、事务 | → core:model | **自行补足**：无 JVM SQLite 上游；上游 Room 仅语义参考 | 旧库副本迁移、行数/哈希、回滚、备份回读 | **数据唯一负责人** |
| `product/core:ops` | 规则执行（RuleRunner/JsSandbox/JavaPackages）、解析器、WebBook 管线、本地书、缓存、RSS、备份导入、TTS | → core:data/model | **保留为基线**；G1/G2 只通过适配层调用候选上游 | 现有测试重建、冻结书源/备份/阅读回归 | ops 负责人（按子目录细分，禁跨写） |
| `product/web` | React UI 与 API 客户端、阅读器页面、插件（reading-log 等） | HTTP → app | **自行补足**（上游无 React） | npm ci + 组件/E2E 回归 | Web 负责人 |
| `product/scripts` + `product/tools` + 根 `scripts` | 构建、打包、验证、fixture runner、许可检查 | — | 保留骨架，清旧路径 | 新 checkout 一键构建/一键 gate 非零退出 | 发布/验证负责人 |
| `docs/` | 最小文档集（08） | — | — | 路径/SHA/命令可复核 | 集成负责人 |
| `third_party/provenance`（条件） | 上游锁文件、NOTICE、许可文本 | — | 录入 LegadoTeam/StarGazer GPL-3.0 文件级来源 | 每文件 SHA/许可 | 合规/集成负责人 |
| `product/core:rules`（**条件模块**，G1 通过才建） | 封装规则解析/JS 宿主以便替换对照 | 依赖 core:model | 候选 = LegadoTeam `analyzeRule`+`modules/rhino` 或 StarGazer `core-rhino`+`analyzeRule`（见 UPSTREAM-SOURCE-MAP：同3/差8/缺3；rhino 同3/差13/缺14/多15） | G1 冻结夹具语义对照 + 取消/超时/沙箱安全 | 规则唯一负责人 |
| `product/core:book`（**条件模块**，G2 通过才建） | 封装 epub/umd 解析 | → core:model | 候选 = StarGazer `core-book`（76 文件中 53 字节同 `modules/book`） | 固定 EPUB/TXT/UMD 样本 + Zip Slip/上限/编码 | 本地书唯一负责人 |

**依赖规则：** `app → core:ops → core:{model,data}`；`core:data` 不依赖规则/web/上游解析器；`web` 只走 HTTP API；数据只有一条写路径（core:data）；**不重复两套解析/规则**（G1/G2 失败则只保留现实现）。

## 3. 前端与后端协作

`product/web`（React）经 HTTP 调用 `product/app`（Ktor，默认 127.0.0.1:1234）；桌面交付 = `scripts/package-desktop.mjs` 打包后端 jar + web 静态资源（非 Electron/Tauri）；`product/web/src/lib/api` 按域封装。与上游无代码共享，仅行为对照。

## 4. 构建/测试/打包（现状声明，G4 必须实测复现）

- 后端：`product/gradlew`（Gradle 8.14.4、Kotlin 2.4.10、JDK 17、Ktor 3.4.5、SQLite JDBC 3.55.0.0、Rhino 1.9.3、JSoup 1.23.2、json-path 2.9.0）。**已知坑**：直接 `./gradlew` 会 ClassNotFoundException，需 `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :app:test`（见 skill legadoq-dev-notes）。
- 前端：`product/web` npm（声明 React 19.3.1 / TS 7.0.2 / Vite 8.4.1；**已装 19.1.0/5.8.3/6.3.5 漂移**→必须 `npm ci`）。
- 打包：`product/scripts/build-portable.mjs`、`build-web.mjs`、`scripts/package-desktop.mjs`；产物 `legadoq.exe` / `legadoq-desktop-<版本>.zip`。
- 数据库：SQLite 26 业务表（+13 遗留 devhub 表），`user_version=6`→v7 在途；无降级；**只对 Backup API 副本迁移**。

## 5. 上游继承边界（与 UPSTREAM-SOURCE-MAP 对齐）

- 规则/JS：**移植适配候选**（G1 对照前不替换；同 3/差 8/缺 3（analyzeRule）、同 3/差 13/缺 14/多 15（rhino）不能证明兼容）。
- 本地书：epub/umd 高同源（core-book 53/76 字节同）可移植适配（G2）。
- 在线书、HTTP、备份：**参考实现/兼容实现**，不整块搬。
- 实体语义：兼容实现（字段/默认值/规则优先级对齐）。
- 暂不实现：NG QuickJS 沙箱、MD3 Ktor 服务端、legadoT MCP、legadoC 眼动（其许可 GPL-PLUS 不合入）。
- 所有合入文件：`upstream-lock.json` + NOTICE + GPL-3.0 义务（见 UPSTREAM-SOURCE-MAP §4）。
