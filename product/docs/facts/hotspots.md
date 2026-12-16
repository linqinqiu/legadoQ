# 热点与规模事实

> 采集口径：在仓库根执行 `node -e` 数行（`split('\n').length`，含末行空串前的最后一行）；日期为采集日。

| 事实 | 值 | 采集命令 | 时间 |
|---|---|---|---|
| 前端样式门禁 G8 当前值 | 当前 5992，上限 6760（余量 768，已回绿） | `node tools/verify/architecture-check.mjs` 的 G8 行 | 2026-12-15 |
| `product/web/src/styles.css` 行数 | 5992（与 G8 同口径；拆出四份特性样式前为 7363） | `node -e "console.log(require('fs').readFileSync('product/web/src/styles.css','utf8').split('\n').length)"` | 2026-12-15 |
| 阅读页组件 `product/web/src/features/reader/ReaderScreen.tsx` | 2687 行 | `node -e "console.log(require('fs').readFileSync('product/web/src/features/reader/ReaderScreen.tsx','utf8').split('\n').length)"` | 2026-12-15 |
| 门禁 G6 基线 | 2 / 当前 2 | `node tools/verify/architecture-check.mjs` | 2026-12-15 |
| 模块边界基线 | 3 处 plugins->features 记在 `tools/verify/feature-boundary-baseline.json` | `node tools/verify/feature-boundary-check.mjs` | 2026-12-15 |
| 前端 CSS 总量 | 12 个文件共 9416 行；`styles.css` 5992 行占 63.6%（拆分前 8 个文件 8805 行、占 84%） | 递归数 `product/web/src/**/*.css` 行数 | 2026-12-15 |
| CSS 的拆法现状 | `main.tsx` 按序 import：styles.css → sources / shelf / reader / ai 四份特性样式 → ui-v4 → redesign → glass → reader-v3 → backup。特性样式紧跟 `styles.css`，是按「原规则在 styles.css 中首次出现的位置」排的，保同级联 | 读 `product/web/src/main.tsx` import 段 | 2026-12-15 |

| 特性样式行级归属（去重，指仍留在 `styles.css` 里的部分） | 622 行 = 10.4%：阅读器 93、书源 91、书架 70、书库 65、发现 61、体检 61、朗读 61、搜索 55、书籍 51、AI 27（跨特性共用与 `@media` 混块按规则留原地，故迁移后仍有残量） | `node scripts/audit/css-ownership.mjs` | 2026-12-15 |
| 书源样式的分布 | 91 行散在 70 段，最长连续仅 6 行；其中 39 行落在 `@media` 块内（337 行版已迁走 246 行） | 同上 | 2026-12-15 |
| `styles.css` 的 `@media` 占比 | 45 块覆盖 663 行（11.1%） | 同上 | 2026-12-15 |
| G8 落绿所需迁移量 | 已绿，0 行；书源+阅读器+书架+AI 四批迁完后由 7363 落到 5992。再降上限前必须先有新的实测余量 | 同上 | 2026-12-15 |

坑（已踩）：**按注释区块归类会严重高估**。同一口径按"块内主类名前缀"算得 3497 行、书源 922 行，比行级实测高约 2.7 倍——因为注释块常是通用壳与某特性混写，整块被记给了一个特性。ADR-0001 就是被这个数带偏的，要用 `scripts/audit/css-ownership.mjs` 的行级口径。

坑：`Get-Content | Measure-Object -Line` 在这种文件上会少算三分之二（它统计换行符，不对齐 CRLF/LF）；`(Get-Content).Count` 与 node 的数一致。用 node 那条命令，别用 Measure-Object。
