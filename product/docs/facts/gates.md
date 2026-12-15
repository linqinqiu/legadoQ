# 门禁现状

> 采集口径：在 `product/` 下执行；时间为采集日 2026-12-15。

| 门禁 | 现状 | 采集命令 |
|---|---|---|
| doc-hygiene | PASS 4/4：索引面 25 份，252 条相对链接可达 | `node tools/verify/doc-hygiene-check.mjs` |
| architecture-check | **FAIL**：仅 G8 未过（样式涨到 7363，上限 6760）；G1–G7 与基线一致 | `node tools/verify/architecture-check.mjs` |
| feature-boundary | PASS：存量 3 处 plugins->features 按基线放行 | `node tools/verify/feature-boundary-check.mjs` |
| ai-check | A1–A6 六条，A1/A2/A3/A4/A6 红即失败，A5 只报 NOTE | `node scripts/ai/ai-check.mjs` |

判读约定：
- architecture-check 不在 `tasks.mjs` 的 `qualitySteps` 里，`npm run pr` 不会跑它；改前端样式或模块边界时要手跑。
- G8 是**已知红**，不是本次改动引入；只认自己新增的红，并写进交接。
- 本机环境变量 `NoDefaultCurrentDirectoryInExePath=1`，`npm run pr` 的最后一步（服务端用例，命令写的是裸 `gradlew.bat`）会报"不是内部或外部命令"；这不是用例失败。手跑用 `.\gradlew.bat :app:test`。
