# 运行环境事实

> 采集口径：本机（Windows），在 `product/` 下执行；时间为采集日 2026-12-15。

| 事实 | 值 | 采集命令 | 时间 |
|---|---|---|---|
| Node | v24.18.0 | `node -v` | 2026-12-15 |
| JDK | OpenJDK 17.0.19 | `java -version` | 2026-12-15 |
| npm 脚本工作目录 | 必须在 `product/` 下执行，脚本内部用相对路径找仓库根 | 读 `product/scripts/tasks.mjs` 的 `commandContext` | 2026-12-15 |
| 单测入口 | `npm run pr` 的后半段跑 `typedTestSteps` 列出的分类型单测 | `node -e "const m=await import('./scripts/tasks.mjs');console.log(m.getTaskSteps('pr').map(s=>s.label))"` | 2026-12-15 |
| 后端测试临时目录坑 | 系统临时目录里的 sqlite 启动可被安全软件锁住数分钟，`runTest` 1 分钟超时；把 `LEGADO_TEST_TMP` 指到普通目录后 `:app:test` 结果 1415 条 0 失败/0 错误（Gradle 收尾被 900s 超时终止，未打印 BUILD SUCCESSFUL；单类复跑通过） | `$env:LEGADO_TEST_TMP='E:\Apps\Cache\tmp\opencode\legado-test'; .\gradlew.bat :app:test --no-daemon`；说明见 `product/app/build.gradle` 注释 | 2026-12-16 |

待补：Android/桌面构建与启动命令、Web 开发端口。补之前不要在任何文档里写"应该就是那个端口"。
