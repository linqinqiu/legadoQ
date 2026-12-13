# DevHub（独立研发管理工具）

从 legadoQ 迁出的研发管理看板，**不是 legadoQ 的一部分**：独立构建、独立数据、独立端口（1235）。
原 legadoQ 侧的实现已在提交历史中移除（`e7e2232..24f48b6` 区间）。迁出原因：它是研发流程工具，不属于阅读器产品，也不该随 legadoQ 一起打包。

## 结构

```
devhub/
  gradle/ gradlew gradlew.bat build.gradle settings.gradle   # Kotlin/Ktor 服务
  src/main/kotlin/io/legado/devhub/
    Main.kt            入口：home（数据+界面）与 probe（被管理仓库）分离，端口 1235
    DevHubDb.kt        SQLite；home/data/devhub.db；schemaVersion=2
    DevHubRepository.kt 仓储：scan/tasks/子任务/交付物/证据/风险/决策/会话/自动化/导入导出
    GitProbe.kt        git 只读探针（60s 缓存）
    JUnitReportParser.kt JUnit XML 解析（按类去重，只认 test-results）
    http/DevHubRoutes.kt  /api/devhub/* 路由
    model/DevHubModels.kt DTO（含 v1 manifest 导入校验）
  web/                Vite+React 界面（src/DevHubPage.tsx、src/devhub.css、src/devhub.ts）
  start.bat           Windows 一键启动
```

## 运行

前提：JDK 17+、Node 20+。

```bat
devhub\start.bat
```

或手动：

```bash
cd devhub
./gradlew.bat --offline installDist              # 首次或改动后端后（Linux/macOS 用 ./gradlew）
cd web && npm install && npx vite build        # 首次或改动前端后
cd ..
java -cp "build/install/devhub/lib/*" io.legado.devhub.MainKt
```

打开 `http://127.0.0.1:1235/`。

- `home` 默认当前目录（数据 `data/devhub.db`、界面 `web/dist`），可用 `-Ddevhub.home=...` 或 `DEVHUB_HOME` 覆盖。
- `probe`（被管理仓库根）默认 `home` 的上级目录，可用 `-Ddevhub.probe=...` 或 `DEVHUB_PROBE` 指向任意 git 仓库。

## 功能

工作台（状态带/统计/健康/自动化/研发会话）、任务（三段状态+阻塞原因+证据完备判定）、
子任务/交付物/质量/证据门禁、风险/决策、agent 会话登记与状态同步、导出/导入（v1 manifest，只进不退）。

## 设计文档

设计冻结、实施任务书、D0 审计随代码迁出本仓；历史版本见提交 `994d38a`（D3）与 `e7e2232`（D2）中的
`docs/research/研究-DevHub*` 与 `docs/engineering/audit/DEVHUB_D0*`。当前以本目录代码与 README 为准。
