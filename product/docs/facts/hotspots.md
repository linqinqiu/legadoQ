# 热点与规模事实

> 采集口径：在仓库根执行 `node -e` 数行（`split('\n').length`，含末行空串前的最后一行）；日期为采集日。

| 事实 | 值 | 采集命令 | 时间 |
|---|---|---|---|
| 前端样式门禁 G8 当前值 | 当前 7363，上限 6760（超 603） | `node tools/verify/architecture-check.mjs` 的 G8 行 | 2026-12-15 |
| `product/web/src/styles.css` 行数 | 7363（与 G8 同口径） | `node -e "console.log(require('fs').readFileSync('product/web/src/styles.css','utf8').split('\n').length)"` | 2026-12-15 |
| 阅读页组件 `product/web/src/features/reader/ReaderScreen.tsx` | 2687 行 | `node -e "console.log(require('fs').readFileSync('product/web/src/features/reader/ReaderScreen.tsx','utf8').split('\n').length)"` | 2026-12-15 |
| 门禁 G6 基线 | 2 / 当前 2 | `node tools/verify/architecture-check.mjs` | 2026-12-15 |
| 模块边界基线 | 3 处 plugins->features 记在 `tools/verify/feature-boundary-baseline.json` | `node tools/verify/feature-boundary-check.mjs` | 2026-12-15 |
| 前端 CSS 总量 | 8 个文件共 8805 行；`styles.css` 7363 行占 84% | 递归数 `product/web/src/**/*.css` 行数 | 2026-12-15 |
| CSS 的拆法现状 | `main.tsx` 按序 import：styles.css → ui-v4 → redesign → glass → reader-v3 → backup | 读 `product/web/src/main.tsx` import 段 | 2026-12-15 |

估算（非事实）：`styles.css` 407 个注释区块里，按块内主类名前缀判为特性专属的约 3497 行（47%）：书源 922、阅读器 763、朗读 377、书架 372、AI 316、体检 310、书籍 154、发现 104、搜索 95、书库 84。口径偏乐观，搬迁前须逐块确认，不得当验收基线。

坑：`Get-Content | Measure-Object -Line` 在这种文件上会少算三分之二（它统计换行符，不对齐 CRLF/LF）；`(Get-Content).Count` 与 node 的数一致。用 node 那条命令，别用 Measure-Object。
