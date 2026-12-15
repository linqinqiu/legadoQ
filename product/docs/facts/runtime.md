# 运行环境事实

> 采集口径：本机（Windows），在 `product/` 下执行；时间为采集日 2026-12-15。

| 事实 | 值 | 采集命令 | 时间 |
|---|---|---|---|
| Node | v24.18.0 | `node -v` | 2026-12-15 |
| JDK | OpenJDK 17.0.19 | `java -version` | 2026-12-15 |
| npm 脚本工作目录 | 必须在 `product/` 下执行，脚本内部用相对路径找仓库根 | 读 `product/scripts/tasks.mjs` 的 `commandContext` | 2026-12-15 |
| 单测入口 | `npm run pr` 的后半段跑 `typedTestSteps` 列出的分类型单测 | `node -e "const m=await import('./scripts/tasks.mjs');console.log(m.getTaskSteps('pr').map(s=>s.label))"` | 2026-12-15 |

待补：Android/桌面构建与启动命令、Web 开发端口。补之前不要在任何文档里写"应该就是那个端口"。
