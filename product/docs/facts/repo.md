# 仓库结构与工程事实

> 采集口径：在 `product/` 或仓库根执行，Windows + PowerShell；表中日期即采集日。

| 事实 | 值 | 采集命令 | 时间 |
|---|---|---|---|
| `product/` 顶层目录 | app assets brand core data docs examples experimental extensions gradle logs plugins scripts tmp tools web | `Get-ChildItem -Directory` | 2026-12-15 |
| 仓库根白名单 | 15 项，含 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.cursorrules` 等入口文件 | 读 `product/tools/verify/doc-hygiene-check.mjs` 的 `ROOT_ALLOW` | 2026-12-15 |
| 文档索引面口径 | 所有 `README.md` + `AGENTS.md` + `docs/STRUCTURE.md` | 同上门禁源码注释 | 2026-12-15 |
| 快照区不扫链接 | `docs/research|sessions|archive|engineering/`、`product/docs/restructure/` | 同上 | 2026-12-15 |
| `npm run pr` 的前半（qualitySteps） | API 文档一致、changelog、版本号、交付契约、工具脚本用例、模块边界（接入后多一项 AI 指令自检） | 读 `product/scripts/tasks.mjs` 的 `qualitySteps` | 2026-12-15 |
| `npm run pr` 的后半 | `typedTestSteps` 产出的分类型单测，自动编号 | 同上 `prSteps` | 2026-12-15 |
| npm 脚本里没有 `quality` | 质量线脚本名是 `pr`（另有 `check`、`full`） | `node -e "console.log(Object.keys(require('./package.json').scripts))"` | 2026-12-15 |
